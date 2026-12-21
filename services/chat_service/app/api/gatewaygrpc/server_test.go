package gatewaygrpc

import (
	"context"
	"testing"

	chatv1 "github.com/chant/chant/gen/go/chant/chat/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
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

func TestPushToUser(t *testing.T) {
	b := &recordingBroadcaster{result: true}
	s := NewServer(b)

	resp, err := s.PushToUser(context.Background(), &chatv1.PushToUserRequest{
		UserId:  "user-1",
		Message: []byte(`{"type":"ai_step"}`),
	})
	if err != nil || !resp.GetDelivered() {
		t.Fatalf("PushToUser = %v, err = %v, want delivered", resp, err)
	}
	if b.userID != "user-1" || string(b.message) != `{"type":"ai_step"}` {
		t.Fatalf("broadcast args = %q %q", b.userID, b.message)
	}

	b.result = false
	resp, err = s.PushToUser(context.Background(), &chatv1.PushToUserRequest{
		UserId:  "user-1",
		Message: []byte("{}"),
	})
	if err != nil || resp.GetDelivered() {
		t.Fatalf("PushToUser delivered = %v, err = %v, want false", resp.GetDelivered(), err)
	}
}

func TestPushToUserRequiresArguments(t *testing.T) {
	s := NewServer(&recordingBroadcaster{})

	if _, err := s.PushToUser(context.Background(), &chatv1.PushToUserRequest{Message: []byte("{}")}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty user_id: got %v, want InvalidArgument", err)
	}
	if _, err := s.PushToUser(context.Background(), &chatv1.PushToUserRequest{UserId: "user-1"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty message: got %v, want InvalidArgument", err)
	}
}
