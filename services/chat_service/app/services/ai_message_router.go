package services

import (
	"context"
	"fmt"
	"log"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	presenceLookupTimeout = 2 * time.Second
	gatewayForwardTimeout = 2 * time.Second
)

// PresenceLookup 查询用户当前连接所在的 gateway 地址。
type PresenceLookup interface {
	Get(ctx context.Context, userID string, ttlSeconds int64) (gatewayAddr string, err error)
}

// GatewayForwarder 把消息转发给持有用户连接的另一个 gateway 实例。
type GatewayForwarder interface {
	PushToUser(ctx context.Context, gatewayAddr, userID string, message []byte) (delivered bool, err error)
}

// AIMessageRouter 把已转换为 WS JSON 的 AI step 投给目标用户的 WS 连接。
type AIMessageRouter struct {
	presence    PresenceLookup
	gatewayAddr string
	hub         *WSHub
	forwarder   GatewayForwarder
}

func NewAIMessageRouter(presence PresenceLookup, gatewayAddr string, hub *WSHub, forwarder GatewayForwarder) *AIMessageRouter {
	return &AIMessageRouter{
		presence:    presence,
		gatewayAddr: gatewayAddr,
		hub:         hub,
		forwarder:   forwarder,
	}
}

// Deliver 按在线表找到用户所在的 gateway：本机直接推，他机 gRPC 转发。
func (r *AIMessageRouter) Deliver(ctx context.Context, userID string, message []byte) error {
	lookupCtx, cancel := context.WithTimeout(ctx, presenceLookupTimeout)
	gatewayAddr, err := r.presence.Get(lookupCtx, userID, 0)
	cancel()

	if status.Code(err) == codes.NotFound {
		log.Printf("AI step: 用户 %s 不在线，丢弃", userID)
		return nil
	}
	if err != nil {
		return fmt.Errorf("lookup presence for user %s: %w", userID, err)
	}

	if gatewayAddr == r.gatewayAddr {
		if !r.hub.BroadcastToUser(userID, message) {
			log.Printf("AI step: 本地没有用户 %s 的连接，丢弃", userID)
		}
		return nil
	}

	forwardCtx, cancel := context.WithTimeout(ctx, gatewayForwardTimeout)
	defer cancel()
	delivered, err := r.forwarder.PushToUser(forwardCtx, gatewayAddr, userID, message)
	if err != nil {
		return fmt.Errorf("forward ai step to gateway %s: %w", gatewayAddr, err)
	}
	if !delivered {
		log.Printf("AI step: gateway %s 本地没有用户 %s 的连接", gatewayAddr, userID)
	}
	return nil
}
