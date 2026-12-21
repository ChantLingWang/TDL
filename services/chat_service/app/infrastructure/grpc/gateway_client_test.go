package grpc

import (
	"context"
	"net"
	"testing"
	"time"

	"chat_service/app/api/gatewaygrpc"
	chatv1 "github.com/chant/chant/gen/go/chant/chat/v1"
	"google.golang.org/grpc"
)

type recordingBroadcaster struct {
	userID  string
	message []byte
	result  bool
}

func (b *recordingBroadcaster) BroadcastToUser(userID string, message []byte) bool {
	b.userID = userID
	b.message = message
	return b.result
}

func TestGatewayClientPushToUserReusesConnection(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := grpc.NewServer()
	b := &recordingBroadcaster{result: true}
	chatv1.RegisterGatewayServiceServer(srv, gatewaygrpc.NewServer(b))
	go srv.Serve(lis)
	defer srv.Stop()

	client := NewGatewayClient()
	defer client.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	for i := 0; i < 2; i++ {
		ok, err := client.PushToUser(ctx, lis.Addr().String(), "user-1", []byte(`{"type":"ai_step"}`))
		if err != nil || !ok {
			t.Fatalf("PushToUser #%d = %v, err = %v", i+1, ok, err)
		}
	}
	if b.userID != "user-1" || string(b.message) != `{"type":"ai_step"}` {
		t.Fatalf("broadcast args = %q %q", b.userID, b.message)
	}

	client.mu.Lock()
	connCount := len(client.conns)
	client.mu.Unlock()
	if connCount != 1 {
		t.Fatalf("connection count = %d, want 1 (reused per address)", connCount)
	}

	b.result = false
	ok, err := client.PushToUser(ctx, lis.Addr().String(), "user-1", []byte("{}"))
	if err != nil || ok {
		t.Fatalf("PushToUser delivered = %v, err = %v, want false", ok, err)
	}
}
