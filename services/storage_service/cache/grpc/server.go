package grpc

import (
	"context"
	"log"
	"time"

	cachev1 "github.com/chant/chant/gen/go/chant/storage/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const defaultPresenceTTL = 600 * time.Second

// PresenceStore 在线路由表的存储接口。
type PresenceStore interface {
	Get(ctx context.Context, userID string, ttl time.Duration) (gatewayAddr string, found bool, err error)
	Set(ctx context.Context, userID, gatewayAddr, connectionID string, ttl time.Duration) error
	Delete(ctx context.Context, userID, connectionID string) (deleted bool, err error)
}

// CacheServer 实现 CacheService，对外暴露在线路由表的 Get/Set/Delete。
type CacheServer struct {
	cachev1.UnimplementedCacheServiceServer
	store PresenceStore
}

var _ cachev1.CacheServiceServer = (*CacheServer)(nil)

func NewCacheServer(store PresenceStore) *CacheServer {
	return &CacheServer{store: store}
}

func (s *CacheServer) Get(ctx context.Context, req *cachev1.GetRequest) (*cachev1.GetResponse, error) {
	userID := req.GetUserId()
	if userID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if req.GetTtlSeconds() < 0 {
		return nil, status.Error(codes.InvalidArgument, "ttl_seconds must be non-negative")
	}

	ttl := time.Duration(req.GetTtlSeconds()) * time.Second
	gatewayAddr, found, err := s.store.Get(ctx, userID, ttl)
	if err != nil {
		log.Printf("cache get failed user=%s err=%v", userID, err)
		return nil, status.Error(codes.Internal, "cache get failed")
	}
	if !found {
		return nil, status.Errorf(codes.NotFound, "presence not found for user %s", userID)
	}
	return &cachev1.GetResponse{GatewayAddr: gatewayAddr}, nil
}

func (s *CacheServer) Set(ctx context.Context, req *cachev1.SetRequest) (*cachev1.SetResponse, error) {
	userID := req.GetUserId()
	gatewayAddr := req.GetGatewayAddr()
	connectionID := req.GetConnectionId()
	if userID == "" || gatewayAddr == "" || connectionID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id, gateway_addr and connection_id are required")
	}
	if req.GetTtlSeconds() < 0 {
		return nil, status.Error(codes.InvalidArgument, "ttl_seconds must be non-negative")
	}

	ttl := time.Duration(req.GetTtlSeconds()) * time.Second
	if ttl == 0 {
		ttl = defaultPresenceTTL
	}
	if err := s.store.Set(ctx, userID, gatewayAddr, connectionID, ttl); err != nil {
		log.Printf("cache set failed user=%s err=%v", userID, err)
		return nil, status.Error(codes.Internal, "cache set failed")
	}
	return &cachev1.SetResponse{}, nil
}

func (s *CacheServer) Delete(ctx context.Context, req *cachev1.DeleteRequest) (*cachev1.DeleteResponse, error) {
	userID := req.GetUserId()
	connectionID := req.GetConnectionId()
	if userID == "" || connectionID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id and connection_id are required")
	}
	deleted, err := s.store.Delete(ctx, userID, connectionID)
	if err != nil {
		log.Printf("cache delete failed user=%s err=%v", userID, err)
		return nil, status.Error(codes.Internal, "cache delete failed")
	}
	return &cachev1.DeleteResponse{Success: deleted}, nil
}
