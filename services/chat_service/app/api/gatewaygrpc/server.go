package gatewaygrpc

import (
	"context"

	chatv1 "github.com/chant/chant/gen/go/chant/chat/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// UserBroadcaster 是本机的 WS 用户投递能力（由 *services.WSHub 实现）。
type UserBroadcaster interface {
	BroadcastToUser(userID string, message []byte) bool
}

// Server 实现 GatewayService：把其他 gateway 转来的消息交给本机 WS 客户端。
type Server struct {
	chatv1.UnimplementedGatewayServiceServer
	hub UserBroadcaster
}

var _ chatv1.GatewayServiceServer = (*Server)(nil)

func NewServer(hub UserBroadcaster) *Server {
	return &Server{hub: hub}
}

func (s *Server) PushToUser(_ context.Context, req *chatv1.PushToUserRequest) (*chatv1.PushToUserResponse, error) {
	if req.GetUserId() == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if len(req.GetMessage()) == 0 {
		return nil, status.Error(codes.InvalidArgument, "message is required")
	}
	return &chatv1.PushToUserResponse{
		Delivered: s.hub.BroadcastToUser(req.GetUserId(), req.GetMessage()),
	}, nil
}
