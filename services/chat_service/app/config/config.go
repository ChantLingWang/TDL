package config

import (
	"log"
	"os"
	"strconv"
	"strings"

	"infrastructure_sdk/config"
)

// ServerCfg HTTP / WebSocket 服务配置
type ServerCfg struct {
	Port string `yaml:"port"`
}

// KafkaConfig 生产者 / 消费者配置
type KafkaConfig struct {
	Brokers []string `yaml:"brokers"`
	Topic   string   `yaml:"topic"`
	GroupID string   `yaml:"group_id"`
}

// Config gateway 的全局配置；gateway 不持有任何数据库配置。
type Config struct {
	Server ServerCfg   `yaml:"server"`
	Kafka  KafkaConfig `yaml:"kafka"`

	// AI 用户 ID；gateway 把用户消息投递给它
	AIUserID string `yaml:"ai_user_id"`

	// CORS 允许的 Origin（为空则不输出 CORS 头）
	CORSAllowedOrigin string `yaml:"cors_allowed_origin"`
	// WebSocket 允许的 Origin 列表（逗号分隔，为空时仅允许无 Origin 请求）
	WSAllowedOrigins string `yaml:"ws_allowed_origins"`

	// GatewayAddr 本实例内部 gRPC 对外地址（其他 gateway 用它转发），写入在线路由表
	GatewayAddr string `yaml:"gateway_addr"`
	// GatewayGRPCPort 本实例 gateway gRPC 内部转发服务的监听端口
	GatewayGRPCPort string `yaml:"gateway_grpc_port"`
	// CacheGRPCAddr storage_service cache gRPC 地址
	CacheGRPCAddr string `yaml:"cache_grpc_addr"`
	// PresenceTTLSeconds 在线路由表 TTL（秒）
	PresenceTTLSeconds int64 `yaml:"presence_ttl_seconds"`
	// WSIdleTimeoutSeconds WebSocket 空闲超时（秒）
	WSIdleTimeoutSeconds int64 `yaml:"ws_idle_timeout_seconds"`
}

var (
	ServerConfig         ServerCfg
	KafkaConfigInstance  KafkaConfig
	AIUserID             string
	CORSAllowedOrigin    string
	WSAllowedOrigins     string
	GatewayAddr          string
	CacheGRPCAddr        string
	GatewayGRPCPort      string
	PresenceTTLSeconds   int64
	WSIdleTimeoutSeconds int64
)

// InitConfig 初始化全局配置。
func InitConfig(path string) {
	var globalConfig Config
	if err := config.LoadConfig(path, &globalConfig); err != nil {
		log.Fatalf("Failed to load config from %s: %v", path, err)
	}

	ServerConfig = globalConfig.Server
	AIUserID = globalConfig.AIUserID
	if AIUserID == "" {
		AIUserID = "ai-assistant"
	}

	// Kafka brokers 支持逗号分隔的环境变量覆盖
	if brokers := os.Getenv("KAFKA_BROKERS"); brokers != "" {
		globalConfig.Kafka.Brokers = strings.Split(brokers, ",")
	}

	// 所有 gateway 实例共享同一个 consumer group：每条 AiTurnStep 只会被一个实例消费，
	// 再由 AIMessageRouter 按在线路由表本机推送或 gRPC 转发到持有用户连接的实例。
	groupID := os.Getenv("CHAT_GROUP_ID")
	if groupID == "" {
		groupID = globalConfig.Kafka.GroupID
	}
	if groupID == "" {
		groupID = "chat_service_group"
	}
	KafkaConfigInstance = KafkaConfig{
		Brokers: globalConfig.Kafka.Brokers,
		Topic:   globalConfig.Kafka.Topic,
		GroupID: groupID,
	}

	CORSAllowedOrigin = globalConfig.CORSAllowedOrigin
	WSAllowedOrigins = globalConfig.WSAllowedOrigins
	GatewayAddr = globalConfig.GatewayAddr
	if GatewayAddr == "" {
		GatewayAddr = "localhost:50054"
	}
	GatewayGRPCPort = globalConfig.GatewayGRPCPort
	if GatewayGRPCPort == "" {
		GatewayGRPCPort = "50054"
	}
	CacheGRPCAddr = globalConfig.CacheGRPCAddr
	if CacheGRPCAddr == "" {
		CacheGRPCAddr = "localhost:50053"
	}
	PresenceTTLSeconds = globalConfig.PresenceTTLSeconds
	if PresenceTTLSeconds <= 0 {
		PresenceTTLSeconds = 600
	}
	WSIdleTimeoutSeconds = globalConfig.WSIdleTimeoutSeconds
	if WSIdleTimeoutSeconds <= 0 {
		WSIdleTimeoutSeconds = 600
	}

	subEnv(&ServerConfig.Port, "SERVER_PORT")
	subEnv(&AIUserID, "AI_USER_ID")
	subEnv(&CORSAllowedOrigin, "CORS_ALLOWED_ORIGIN")
	subEnv(&WSAllowedOrigins, "WS_ALLOWED_ORIGINS")
	subEnv(&GatewayAddr, "GATEWAY_ADDR")
	subEnv(&GatewayGRPCPort, "GATEWAY_GRPC_PORT")
	subEnv(&CacheGRPCAddr, "CACHE_GRPC_ADDR")
	subEnvInt64(&WSIdleTimeoutSeconds, "WS_IDLE_TIMEOUT_SECONDS")
}

// subEnv 如果环境变量存在则覆盖指针指向的值。
func subEnv(ptr *string, envKey string) {
	if v := os.Getenv(envKey); v != "" {
		*ptr = v
	}
}

func subEnvInt64(ptr *int64, envKey string) {
	if v, err := strconv.ParseInt(os.Getenv(envKey), 10, 64); err == nil && v > 0 {
		*ptr = v
	}
}
