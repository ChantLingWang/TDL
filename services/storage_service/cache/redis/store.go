package redis

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	goredis "github.com/redis/go-redis/v9"
)

const presenceKeyPrefix = "storage:presence:"

// presenceRecord 是 Redis 中在线路由的值。
type presenceRecord struct {
	GatewayAddr  string `json:"gateway_addr"`
	ConnectionID string `json:"connection_id"`
}

// deleteIfMatchScript 是单 key 的 compare-and-delete：
// 只有在线表当前记录的 connection_id 与请求一致时才删除。
var deleteIfMatchScript = goredis.NewScript(`
local raw = redis.call("GET", KEYS[1])
if not raw then
  return 0
end
local ok, record = pcall(cjson.decode, raw)
if not ok then
  return 0
end
if record["connection_id"] ~= ARGV[1] then
  return 0
end
return redis.call("DEL", KEYS[1])
`)

// Store 封装 gateway 在线路由表的 Redis 读写。
type Store struct {
	client *goredis.Client
}

func NewStore(addr, password string, db int) *Store {
	return &Store{
		client: goredis.NewClient(&goredis.Options{
			Addr:     addr,
			Password: password,
			DB:       db,
		}),
	}
}

func (s *Store) Close() error {
	return s.client.Close()
}

func (s *Store) Ping(ctx context.Context) error {
	return s.client.Ping(ctx).Err()
}

// Get 查询用户路由；ttl > 0 时查询成功后刷新过期时间。
func (s *Store) Get(ctx context.Context, userID string, ttl time.Duration) (string, bool, error) {
	key := presenceKey(userID)
	var (
		addr string
		err  error
	)
	if ttl > 0 {
		addr, err = s.client.GetEx(ctx, key, ttl).Result()
	} else {
		addr, err = s.client.Get(ctx, key).Result()
	}
	if errors.Is(err, goredis.Nil) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	var rec presenceRecord
	if err := json.Unmarshal([]byte(addr), &rec); err != nil {
		return "", false, fmt.Errorf("decode presence record: %w", err)
	}
	return rec.GatewayAddr, true, nil
}

func (s *Store) Set(ctx context.Context, userID, gatewayAddr, connectionID string, ttl time.Duration) error {
	value, err := json.Marshal(presenceRecord{GatewayAddr: gatewayAddr, ConnectionID: connectionID})
	if err != nil {
		return err
	}
	return s.client.Set(ctx, presenceKey(userID), value, ttl).Err()
}

// Delete 只有 connectionID 与在线表当前记录一致时才删除；返回是否真正删除。
func (s *Store) Delete(ctx context.Context, userID, connectionID string) (bool, error) {
	deleted, err := deleteIfMatchScript.Run(ctx, s.client, []string{presenceKey(userID)}, connectionID).Int64()
	if err != nil {
		return false, err
	}
	return deleted == 1, nil
}

func presenceKey(userID string) string {
	return presenceKeyPrefix + userID
}
