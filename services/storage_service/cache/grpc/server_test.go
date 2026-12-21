package grpc

import (
	"context"
	"testing"
	"time"

	cachev1 "github.com/chant/chant/gen/go/chant/storage/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type fakePresence struct {
	gatewayAddr  string
	connectionID string
}

type fakeStore struct {
	data      map[string]fakePresence
	setTTL    time.Duration
	refreshed time.Duration
}

func (f *fakeStore) Get(_ context.Context, userID string, ttl time.Duration) (string, bool, error) {
	v, ok := f.data[userID]
	if !ok {
		return "", false, nil
	}
	f.refreshed = ttl
	return v.gatewayAddr, true, nil
}

func (f *fakeStore) Set(_ context.Context, userID, gatewayAddr, connectionID string, ttl time.Duration) error {
	f.data[userID] = fakePresence{gatewayAddr: gatewayAddr, connectionID: connectionID}
	f.setTTL = ttl
	return nil
}

func (f *fakeStore) Delete(_ context.Context, userID, connectionID string) (bool, error) {
	v, ok := f.data[userID]
	if !ok || v.connectionID != connectionID {
		return false, nil
	}
	delete(f.data, userID)
	return true, nil
}

func TestCacheServer(t *testing.T) {
	ctx := context.Background()
	store := &fakeStore{data: map[string]fakePresence{}}
	srv := NewCacheServer(store)

	if _, err := srv.Get(ctx, &cachev1.GetRequest{UserId: "u1"}); status.Code(err) != codes.NotFound {
		t.Fatalf("get missing user: got %v, want NotFound", err)
	}

	if _, err := srv.Set(ctx, &cachev1.SetRequest{UserId: "u1", GatewayAddr: "gw-1", ConnectionId: "conn-1"}); err != nil {
		t.Fatalf("set failed: %v", err)
	}
	if store.setTTL != defaultPresenceTTL {
		t.Fatalf("default ttl = %v, want %v", store.setTTL, defaultPresenceTTL)
	}

	resp, err := srv.Get(ctx, &cachev1.GetRequest{UserId: "u1", TtlSeconds: 30})
	if err != nil || resp.GetGatewayAddr() != "gw-1" {
		t.Fatalf("get = %v, err = %v, want gw-1", resp, err)
	}
	if store.refreshed != 30*time.Second {
		t.Fatalf("get refreshed ttl = %v, want 30s", store.refreshed)
	}

	// 旧连接/错误 connection_id 不能删除当前路由。
	delResp, err := srv.Delete(ctx, &cachev1.DeleteRequest{UserId: "u1", ConnectionId: "conn-wrong"})
	if err != nil || delResp.GetSuccess() {
		t.Fatalf("delete wrong connection = %v, err = %v, want success=false", delResp, err)
	}
	if _, ok := store.data["u1"]; !ok {
		t.Fatal("route was deleted by non-matching connection_id")
	}

	// 匹配的 connection_id 只能删一次。
	delResp, err = srv.Delete(ctx, &cachev1.DeleteRequest{UserId: "u1", ConnectionId: "conn-1"})
	if err != nil || !delResp.GetSuccess() {
		t.Fatalf("delete matching connection = %v, err = %v, want success", delResp, err)
	}
	delResp, err = srv.Delete(ctx, &cachev1.DeleteRequest{UserId: "u1", ConnectionId: "conn-1"})
	if err != nil || delResp.GetSuccess() {
		t.Fatalf("repeat delete = %v, err = %v, want success=false", delResp, err)
	}
}

func TestCacheServerRequiresConnectionID(t *testing.T) {
	ctx := context.Background()
	srv := NewCacheServer(&fakeStore{data: map[string]fakePresence{}})

	if _, err := srv.Set(ctx, &cachev1.SetRequest{UserId: "u1", GatewayAddr: "gw-1"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("set without connection_id: got %v, want InvalidArgument", err)
	}
	if _, err := srv.Delete(ctx, &cachev1.DeleteRequest{UserId: "u1"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("delete without connection_id: got %v, want InvalidArgument", err)
	}
}
