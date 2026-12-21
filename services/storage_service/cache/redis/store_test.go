package redis

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"
)

// TestStoreCompareAndDelete 需要本地 Redis（设置 REDIS_ADDR 才跑）。
func TestStoreCompareAndDelete(t *testing.T) {
	addr := os.Getenv("REDIS_ADDR")
	if addr == "" {
		t.Skip("REDIS_ADDR not set")
	}
	store := NewStore(addr, "", 0)
	defer store.Close()

	ctx := context.Background()
	userID := fmt.Sprintf("compare-delete-test-%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = store.client.Del(ctx, presenceKey(userID)).Err() })

	if err := store.Set(ctx, userID, "gw-1", "conn-1", time.Minute); err != nil {
		t.Fatalf("Set: %v", err)
	}
	addr1, found, err := store.Get(ctx, userID, 0)
	if err != nil || !found || addr1 != "gw-1" {
		t.Fatalf("Get = %q found=%v err=%v, want gw-1", addr1, found, err)
	}

	deleted, err := store.Delete(ctx, userID, "conn-wrong")
	if err != nil || deleted {
		t.Fatalf("Delete wrong connection = %v, err=%v, want false", deleted, err)
	}
	if _, found, _ := store.Get(ctx, userID, 0); !found {
		t.Fatal("route deleted with wrong connection_id")
	}

	deleted, err = store.Delete(ctx, userID, "conn-1")
	if err != nil || !deleted {
		t.Fatalf("Delete matching connection = %v, err=%v, want true", deleted, err)
	}
	if _, found, _ := store.Get(ctx, userID, 0); found {
		t.Fatal("route still exists after matching delete")
	}
	deleted, err = store.Delete(ctx, userID, "conn-1")
	if err != nil || deleted {
		t.Fatalf("repeat Delete = %v, err=%v, want false", deleted, err)
	}
}
