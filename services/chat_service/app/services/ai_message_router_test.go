package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubPresenceLookup struct {
	gatewayAddr string
	err         error
	gotUserID   string
	gotTTL      int64
}

func (p *stubPresenceLookup) Get(_ context.Context, userID string, ttlSeconds int64) (string, error) {
	p.gotUserID = userID
	p.gotTTL = ttlSeconds
	return p.gatewayAddr, p.err
}

type stubGatewayForwarder struct {
	calls       int
	gatewayAddr string
	userID      string
	message     []byte
	delivered   bool
	err         error
}

func (f *stubGatewayForwarder) PushToUser(_ context.Context, gatewayAddr, userID string, message []byte) (bool, error) {
	f.calls++
	f.gatewayAddr = gatewayAddr
	f.userID = userID
	f.message = message
	return f.delivered, f.err
}

func newRouterTestHub(t *testing.T, userID string) (*WSHub, *WSClient) {
	t.Helper()
	hub := &WSHub{
		register:   make(chan *WSClient),
		unregister: make(chan *WSClient),
		clients:    make(map[string]*WSClient),
	}
	go hub.Run()
	client := &WSClient{
		Hub:      hub,
		Conn:     &WSConnection{},
		Send:     make(chan []byte, 4),
		UserInfo: &UserInfo{UserID: userID},
	}
	hub.Register(client)
	deadline := time.Now().Add(time.Second)
	for !hub.IsUserOnline(userID) && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if !hub.IsUserOnline(userID) {
		t.Fatalf("hub did not register %s", userID)
	}
	return hub, client
}

func TestAIMessageRouterDeliversLocally(t *testing.T) {
	hub, client := newRouterTestHub(t, "user-1")
	presence := &stubPresenceLookup{gatewayAddr: "gw-self"}
	forwarder := &stubGatewayForwarder{}
	router := NewAIMessageRouter(presence, "gw-self", hub, forwarder)

	if err := router.Deliver(context.Background(), "user-1", []byte("step-json")); err != nil {
		t.Fatalf("Deliver err = %v", err)
	}
	if presence.gotUserID != "user-1" || presence.gotTTL != 0 {
		t.Fatalf("presence args = %q ttl=%d, want user-1 ttl=0", presence.gotUserID, presence.gotTTL)
	}
	if forwarder.calls != 0 {
		t.Fatalf("forward calls = %d, want 0 for local delivery", forwarder.calls)
	}
	select {
	case got := <-client.Send:
		if string(got) != "step-json" {
			t.Fatalf("message = %q, want step-json", got)
		}
	default:
		t.Fatal("local WSClient did not receive message")
	}
}

func TestAIMessageRouterForwardsToRemoteGateway(t *testing.T) {
	hub := &WSHub{clients: make(map[string]*WSClient)}
	presence := &stubPresenceLookup{gatewayAddr: "gw-other:50054"}
	forwarder := &stubGatewayForwarder{delivered: true}
	router := NewAIMessageRouter(presence, "gw-self:50054", hub, forwarder)

	if err := router.Deliver(context.Background(), "user-2", []byte("step-json")); err != nil {
		t.Fatalf("Deliver err = %v", err)
	}
	if forwarder.calls != 1 || forwarder.gatewayAddr != "gw-other:50054" || forwarder.userID != "user-2" {
		t.Fatalf("forward = %+v", forwarder)
	}
	if string(forwarder.message) != "step-json" {
		t.Fatalf("forward message = %q", forwarder.message)
	}
}

func TestAIMessageRouterDropsOfflineUser(t *testing.T) {
	hub := &WSHub{clients: make(map[string]*WSClient)}
	presence := &stubPresenceLookup{err: status.Error(codes.NotFound, "not found")}
	forwarder := &stubGatewayForwarder{}
	router := NewAIMessageRouter(presence, "gw-self:50054", hub, forwarder)

	if err := router.Deliver(context.Background(), "user-3", []byte("step-json")); err != nil {
		t.Fatalf("Deliver err = %v, want nil for offline user", err)
	}
	if forwarder.calls != 0 {
		t.Fatalf("forward calls = %d, want 0 for offline user", forwarder.calls)
	}
}

func TestAIMessageRouterLookupError(t *testing.T) {
	hub := &WSHub{clients: make(map[string]*WSClient)}
	presence := &stubPresenceLookup{err: errors.New("redis down")}
	router := NewAIMessageRouter(presence, "gw-self:50054", hub, &stubGatewayForwarder{})

	if err := router.Deliver(context.Background(), "user-4", []byte("step-json")); err == nil {
		t.Fatal("Deliver err = nil, want lookup error")
	}
}

func TestAIMessageRouterForwardError(t *testing.T) {
	hub := &WSHub{clients: make(map[string]*WSClient)}
	presence := &stubPresenceLookup{gatewayAddr: "gw-other:50054"}
	forwarder := &stubGatewayForwarder{err: errors.New("dial failed")}
	router := NewAIMessageRouter(presence, "gw-self:50054", hub, forwarder)

	if err := router.Deliver(context.Background(), "user-5", []byte("step-json")); err == nil {
		t.Fatal("Deliver err = nil, want forward error")
	}
}

func TestAIMessageRouterRemoteNoLocalConnection(t *testing.T) {
	hub := &WSHub{clients: make(map[string]*WSClient)}
	presence := &stubPresenceLookup{gatewayAddr: "gw-other:50054"}
	forwarder := &stubGatewayForwarder{delivered: false}
	router := NewAIMessageRouter(presence, "gw-self:50054", hub, forwarder)

	if err := router.Deliver(context.Background(), "user-6", []byte("step-json")); err != nil {
		t.Fatalf("Deliver err = %v, want nil (just an undelivered route)", err)
	}
	if forwarder.calls != 1 {
		t.Fatalf("forward calls = %d, want 1", forwarder.calls)
	}
}
