package grpc

import (
	"context"
	"fmt"
	"sync"

	chatv1 "github.com/chant/chant/gen/go/chant/chat/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

// GatewayClient 负责 gateway 实例之间的消息转发。
// grpc.ClientConn 是并发安全的，按目标地址复用，不要每条消息都新建连接。
type GatewayClient struct {
	mu    sync.Mutex
	conns map[string]*grpc.ClientConn
}

func NewGatewayClient() *GatewayClient {
	return &GatewayClient{conns: make(map[string]*grpc.ClientConn)}
}

// connFor 返回 gatewayAddr 对应的共享 ClientConn；没有就懒创建一个。
// grpc.NewClient 不会立即建连，第一次 RPC 时才建立底层连接。
func (c *GatewayClient) connFor(gatewayAddr string) (*grpc.ClientConn, error) {
	if gatewayAddr == "" {
		return nil, fmt.Errorf("empty gateway address")
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if conn, ok := c.conns[gatewayAddr]; ok {
		return conn, nil
	}
	conn, err := grpc.NewClient(gatewayAddr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, err
	}
	c.conns[gatewayAddr] = conn
	return conn, nil
}

// PushToUser 把已经组装好的 WS JSON 消息转给持有用户连接的 gateway。
// delivered=false 表示目标 gateway 本地没有这个用户的连接。
func (c *GatewayClient) PushToUser(ctx context.Context, gatewayAddr, userID string, message []byte) (bool, error) {
	conn, err := c.connFor(gatewayAddr)
	if err != nil {
		return false, fmt.Errorf("gateway conn %s: %w", gatewayAddr, err)
	}
	resp, err := chatv1.NewGatewayServiceClient(conn).PushToUser(ctx, &chatv1.PushToUserRequest{
		UserId:  userID,
		Message: message,
	})
	if err != nil {
		return false, err
	}
	return resp.GetDelivered(), nil
}

// Close 关闭所有缓存连接。
func (c *GatewayClient) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()

	var firstErr error
	for addr, conn := range c.conns {
		if err := conn.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
		delete(c.conns, addr)
	}
	return firstErr
}
