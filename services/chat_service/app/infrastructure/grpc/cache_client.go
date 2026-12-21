package grpc

import (
	"context"

	cachev1 "github.com/chant/chant/gen/go/chant/storage/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

const defaultCacheServiceAddr = "localhost:50053"

// CacheClient 是 storage_service cache 层 gRPC 接口的客户端。
type CacheClient struct {
	conn   *grpc.ClientConn
	client cachev1.CacheServiceClient
}

func NewCacheClient(addr string) (*CacheClient, error) {
	if addr == "" {
		addr = defaultCacheServiceAddr
	}
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, err
	}
	return &CacheClient{
		conn:   conn,
		client: cachev1.NewCacheServiceClient(conn),
	}, nil
}

func (c *CacheClient) Close() error {
	if c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

func (c *CacheClient) Get(ctx context.Context, userID string, ttlSeconds int64) (string, error) {
	resp, err := c.client.Get(ctx, &cachev1.GetRequest{UserId: userID, TtlSeconds: ttlSeconds})
	if err != nil {
		return "", err
	}
	return resp.GetGatewayAddr(), nil
}

func (c *CacheClient) Set(ctx context.Context, userID, gatewayAddr, connectionID string, ttlSeconds int64) error {
	_, err := c.client.Set(ctx, &cachev1.SetRequest{
		UserId:       userID,
		GatewayAddr:  gatewayAddr,
		TtlSeconds:   ttlSeconds,
		ConnectionId: connectionID,
	})
	return err
}

func (c *CacheClient) Delete(ctx context.Context, userID, connectionID string) (bool, error) {
	resp, err := c.client.Delete(ctx, &cachev1.DeleteRequest{UserId: userID, ConnectionId: connectionID})
	if err != nil {
		return false, err
	}
	return resp.GetSuccess(), nil
}
