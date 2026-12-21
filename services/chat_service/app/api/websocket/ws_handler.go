package websocket

import (
	"context"
	"encoding/json"
	"log"
	"time"

	"chat_service/app/api/models"
	"chat_service/app/infrastructure/kafka"
	"chat_service/app/services"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

const presenceRPCTimeout = 2 * time.Second

// PresenceCache 在线路由表所需的 cache 操作。
type PresenceCache interface {
	Set(ctx context.Context, userID, gatewayAddr, connectionID string, ttlSeconds int64) error
	Delete(ctx context.Context, userID, connectionID string) (bool, error)
}

// HandleWebSocket 处理 WebSocket 连接：鉴权后只负责收发，不落库。
func HandleWebSocket(cache PresenceCache, gatewayAddr string, presenceTTLSeconds int64, idleTimeout time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		handleWebSocket(c, cache, gatewayAddr, presenceTTLSeconds, idleTimeout)
	}
}

func handleWebSocket(c *gin.Context, cache PresenceCache, gatewayAddr string, presenceTTLSeconds int64, idleTimeout time.Duration) {
	userInfo := c.MustGet("userInfo").(*services.UserInfo)

	conn, err := services.WSUpgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("Failed to upgrade websocket: %v", err)
		return
	}
	conn.SetReadLimit(services.WSReadLimit)
	// 每次 WS 连接一个唯一标识：断开时只有它自己写入的路由才会被删除。
	connectionID := uuid.NewString()

	wsConn := services.NewWSConnection(conn)
	hub := services.GetWSHub()
	client := services.NewWSClient(hub, wsConn, userInfo)
	hub.Register(client)

	go client.WritePump(idleTimeout)

	setPresence(cache, userInfo.UserID, gatewayAddr, connectionID, presenceTTLSeconds)
	client.SendMessage([]byte(`{"type":"system","content":{"message":"Connected to chat gateway"}}`))

	wsConn.ReadLoop(func(messageType int, data []byte) error {
		var msg models.IncomingMessage
		if err := json.Unmarshal(data, &msg); err != nil {
			log.Printf("Invalid message format: %v", err)
			return nil
		}

		switch msg.Type {
		case kafka.WSMsgTypeChat:
			client.Touch()
			services.HandleChat(userInfo, msg.Content)
		case kafka.WSMsgTypePing:
			client.Touch()
			log.Printf("Received ping from %s", userInfo.UserID)
		default:
			log.Printf("Unknown message type: %s", msg.Type)
		}
		return nil
	})

	log.Printf("WS connection closed for user %s", userInfo.UserID)
	hub.Unregister(client)
	deletePresence(cache, userInfo.UserID, connectionID)
}

func setPresence(cache PresenceCache, userID, gatewayAddr, connectionID string, ttlSeconds int64) {
	if cache == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), presenceRPCTimeout)
	defer cancel()
	if err := cache.Set(ctx, userID, gatewayAddr, connectionID, ttlSeconds); err != nil {
		log.Printf("设置在线路由失败 user=%s err=%v", userID, err)
	}
}

// deletePresence 断开时清理在线路由；只删当前 connection_id 仍匹配的那条，
// 避免旧连接迟到的清理把重连后的新路由删掉。
func deletePresence(cache PresenceCache, userID, connectionID string) {
	if cache == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), presenceRPCTimeout)
	defer cancel()
	if _, err := cache.Delete(ctx, userID, connectionID); err != nil {
		log.Printf("删除在线路由失败 user=%s err=%v", userID, err)
	}
}
