package main

import (
	"context"
	"crypto/tls"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"chat_service/app/api/gatewaygrpc"
	"chat_service/app/api/routes"
	config "chat_service/app/config"
	chatgrpc "chat_service/app/infrastructure/grpc"
	"chat_service/app/infrastructure/kafka"
	kafkaServices "chat_service/app/infrastructure/kafka/services"
	"chat_service/app/services"

	sdk_kafka "infrastructure_sdk/kafka"

	chatv1 "github.com/chant/chant/gen/go/chant/chat/v1"
	"github.com/gin-gonic/gin"
	"google.golang.org/grpc"
)

// initMessageService 初始化 Kafka Producer。
func initMessageService() *sdk_kafka.KafkaConnection {
	kafkaConfig := config.KafkaConfigInstance
	conn, err := sdk_kafka.NewKafkaConnection(kafkaConfig.Brokers, kafkaConfig.Topic, "producer-connection")
	if err != nil {
		log.Fatalf("创建 Kafka Producer 连接失败: %v", err)
	}
	kafka.NewKafkaProducer(conn, kafkaConfig.Topic)
	log.Println("Kafka Producer 已初始化")
	return conn
}

// createApp 创建 Gin 应用，只保留 gateway 需要的路由。
func createApp(cacheClient *chatgrpc.CacheClient) *gin.Engine {
	engine := gin.Default()

	router := routes.NewRouter()
	router.Engine = engine
	router.PresenceCache = cacheClient
	router.GatewayAddr = config.GatewayAddr
	router.PresenceTTLSeconds = config.PresenceTTLSeconds
	router.WSIdleTimeout = time.Duration(config.WSIdleTimeoutSeconds) * time.Second
	router.SetupRoutes()

	engine.GET("/", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"message": "chat gateway",
			"version": "v2.0.0",
			"health":  "/api/v1/health",
		})
	})

	return engine
}

func startServer(cacheClient *chatgrpc.CacheClient) {
	app := createApp(cacheClient)
	server := &http.Server{
		Addr:         ":" + config.ServerConfig.Port,
		Handler:      app,
		TLSNextProto: make(map[string]func(*http.Server, *tls.Conn, http.Handler)),
	}
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("服务器启动失败: %v", err)
	}
}

// startGatewayGRPC 启动 gateway 实例间的内部转发 gRPC 服务。
func startGatewayGRPC(hub *services.WSHub) *grpc.Server {
	lis, err := net.Listen("tcp", ":"+config.GatewayGRPCPort)
	if err != nil {
		log.Fatalf("监听 gateway gRPC 端口失败: %v", err)
	}
	server := grpc.NewServer()
	chatv1.RegisterGatewayServiceServer(server, gatewaygrpc.NewServer(hub))
	go func() {
		log.Printf("gateway gRPC 已启动，监听 %s", lis.Addr())
		if err := server.Serve(lis); err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			log.Printf("gateway gRPC 服务退出: %v", err)
		}
	}()
	return server
}

func main() {
	gin.ForceConsoleColor()
	config.InitConfig("config.yaml")

	// gateway 只保留 Kafka 生产者：把用户消息投递给 ai_service。
	producerConn := initMessageService()
	defer producerConn.Close()

	cacheClient, err := chatgrpc.NewCacheClient(config.CacheGRPCAddr)
	if err != nil {
		log.Fatalf("创建 Cache gRPC 客户端失败: %v", err)
	}
	defer cacheClient.Close()

	gatewayClient := chatgrpc.NewGatewayClient()
	defer gatewayClient.Close()
	gatewayGRPCServer := startGatewayGRPC(services.GetWSHub())

	sigchan := make(chan os.Signal, 1)
	signal.Notify(sigchan, syscall.SIGINT, syscall.SIGTERM)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// AI 回复只推给目标用户的本地 WS 连接，gateway 不落库。
	messageRouter := services.NewAIMessageRouter(cacheClient, config.GatewayAddr, services.GetWSHub(), gatewayClient)
	kafkaServices.RegisterAiReplyBroadcast(messageRouter.Deliver)

	consumerRunner := kafka.NewConsumerRunner()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			default:
			}
			if err := consumerRunner.Run(ctx); err != nil {
				log.Printf("Kafka consumer error: %v, restarting in 3s...", err)
				select {
				case <-ctx.Done():
					return
				case <-time.After(3 * time.Second):
				}
			}
		}
	}()

	go startServer(cacheClient)

	<-sigchan
	log.Println("接收到关闭信号，服务即将退出")
	cancel()
	gatewayGRPCServer.GracefulStop()
}
