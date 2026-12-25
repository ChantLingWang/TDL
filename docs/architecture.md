# 架构设计

本文收录 Chant 的系统架构、对话流程、协议、水平扩展与可靠性设计。架构图见 [README](../README.md) 的「架构」一节。

## 服务清单

| 服务 | 技术栈 | 职责 |
| --- | --- | --- |
| `chat_service` | Go / Gin / gorilla WebSocket / Kafka / gRPC | WebSocket 网关：鉴权、消息校验、round 分配、Kafka 事件生产与消费、WS step 推送、在线路由与跨实例转发 |
| `ai_service` | Python / asyncio / aiokafka / httpx | Agent 运行时：消费 MessageSent、组装上下文、AgentLoop、工具执行、LLM 调用、生成 AiTurnStep、成本审计 |
| `auth_service` | Python / FastAPI / MongoDB / Redis / gRPC | 注册、登录、邮箱验证码、JWT 签发与刷新、Token 校验（gRPC） |
| `storage_service` | Go / gRPC / Redis | 数据访问服务；当前提供基于 Redis 的在线路由缓存（CacheService: Get / Set / Delete） |
| `orchestrator_service` | Go / Kafka / PostgreSQL | 基于 Kafka 的事件驱动 Saga 编排：状态持久化、补偿、超时检查 |
| `front_code` | React 19 / TypeScript / Vite | Web 前端：认证、会话列表、WebSocket 重连、step 时间线渲染 |
| `infrastructure_sdk` | Go | 共享基础设施：Kafka 信封与生产消费封装、配置加载 |

## 一轮对话的完整流程

1. **建立连接**。浏览器通过 `/api/v1/ws` 发起 WebSocket 握手；网关从 `Authorization` 头或 `Sec-WebSocket-Protocol: access_token,<token>` 子协议中取出 JWT，经 gRPC 调用 `auth_service.VerifyToken`。验证通过后创建 WSClient、注册到本机 WSHub，并向 `storage_service` 写入在线路由 `{user_id: {gateway_addr, connection_id}}`（带 TTL）。
2. **发送消息**。客户端发送 `{"type":"chat","content":{...}}`；网关校验消息非空与 parts 约束，把请求提交给 `RoundAllocator`。`RoundAllocator` 用单个 goroutine 为该 `conversation_id` 分配递增 `round`，并在同一串行段里把 `MessageSent` 写入 Kafka（key=`conversation_id`），保证同一会话内 round 顺序与 Kafka 写入顺序一致。
3. **Agent 执行**。`ai_service` 以消费组 `ai_service_group` 消费 `MessageSent`，解析 `MessageSent.parts`，按 `conversation_id` 获取会话锁，构造 system prompt、工具目录与上下文后执行 AgentLoop。模型每产生一段思考、一次工具调用、一批工具结果或最终回答，就生成一条 `AiTurnStep` 写回 Kafka（key 仍为 `conversation_id`）。
4. **事件回推**。所有 `chat_service` 实例共享同一个 Kafka 消费组消费 `AiTurnStep`（每条 step 只会被其中一个实例消费），把 typed oneof 转换为前端 JSON 协议（`kind` + `payload`）。`AIMessageRouter` 查询目标用户的在线路由：目标在本机则直接写入对应 WS 连接的发送队列；在其它实例则通过缓存的 gRPC 连接调用 `GatewayService.PushToUser` 转发。
5. **前端渲染**。前端按 `message_id` 对 step 分组并按 `step` 排序，`THINK` 合并为思考块，`TOOL_CALL` / `TOOL_RESULT` 按 tool id 配对展示，`RESULT` 标记该轮结束（成功、取消或失败）。

一轮对话的消息结构可以概括为：**1 条 MessageSent + N 条 AiTurnStep（其中恰好 1 条 RESULT）**。

## 协议与运行时设计

### 事件与字段

- `EventEnvelope`：`event_id`、`event_type`、`source`、`timestamp`、`data`（具体事件的 Protobuf 二进制）。
- `MessageSent`（gateway → ai_service）：`sender_id`、`target_user_id`、`conversation_id`、`message_id`、`round`、`parts`；`parts` 支持 text / image / audio / video，文本最多一个且必须放最后。
- `AiTurnStep`（ai_service → gateway）：`sender_id`、`target_user_id`、`conversation_id`、`reply_to_msg_id`、`message_id`、`round`、`step`、`attempt`、`payload` oneof（`think` / `tool_call` / `tool_result` / `result`）。
- 推给前端的 WS 消息类型为 `ai_step`，`payload` 是 JSON 对象；协议中没有 token 级流式消息。

### Agent 运行时

- **LLM 接入**：`llm_relay` 按配置文件管理 provider、model、任务路由、HTTP 超时、重试与退避、价格；默认 `chat` / `summarize` 各有一个模型路由。
- **工具执行**：工具注册表支持本地工具与 Web 搜索/抓取；同一批工具最多并行 5 个，单个工具超时 30 秒，工具结果超过 8000 字符会截断。
- **Loop 预算**：单轮最多 8 次模型调用、16 次工具调用、120 秒软时间预算；预算耗尽后追加提示并强制模型给出最终回答，仍会产出 RESULT。
- **上下文与记忆**：按 token 预算装配上下文；历史达到阈值的 80% 时对旧段生成摘要，只保留最近约 16% 预算的原文尾巴，并用 `conversation_id` 的检查点 watermark 幂等更新（当前检查点暂存 MongoDB，历史来源尚未接入 storage）。
- **失败语义**：模型或工具异常时输出 `failed` RESULT；消息为空或包含尚不支持的媒体 part 时也返回 failed RESULT；成本审计写入失败不阻塞回复。

### 顺序与一致性

- 同一会话的 `MessageSent` 与 `AiTurnStep` 使用相同 Kafka key，进入同一分区；Kafka 保证分区内有序，消费组中同一分区同一时刻只由一个消费者处理。
- `ai_service` 在实例内再以 `conversation_id` 为 key 获取 `asyncio.Lock`，保证 worker 池并发时同一会话不会并行处理；不同会话可并行。
- 网关侧同一个 WS 连接内的发送顺序与 Kafka 写入顺序一致；前端对同一 `message_id + step` 做覆盖去重，并忽略旧 `round` / `attempt` 的迟到事件。

## 水平扩展设计

### 网关层：在线路由 + gRPC 转发

- HTTP 接口无状态，可随意增加实例；WebSocket 连接本身绑定在建立连接的网关实例上，但**跨实例投递不依赖粘性会话**：所有实例通过 Redis 在线路由表和 gRPC 转发协作。
- 每条 WS 连接生成唯一 `connection_id`；连接建立时写入 `{user_id → gateway_addr, connection_id}`（TTL 默认 600 秒）。连接断开时由 Redis Lua 脚本执行 compare-and-delete，只有在线表里的 `connection_id` 仍等于自己的连接标识时才删除，避免旧连接迟到的清理误删重连后的新路由；TTL 用于清理进程异常退出留下的路由。
- 所有网关实例共享同一个 Kafka 消费组（`CHAT_GROUP_ID`；未设置时使用配置中的 `group_id`），每条 `AiTurnStep` 只会被一个网关实例消费一次，再按在线路由表在本机推送或 gRPC 转发给持有目标连接的实例。部署时需保证各实例的 `CHAT_GROUP_ID` 相同。
- 跨实例投递使用 gRPC `GatewayService.PushToUser`；目标实例通过本机 WSHub 的 `BroadcastToUser` 把消息放入对应用户连接的发送队列。`GatewayClient` 按目标地址复用 `ClientConn`，避免每条消息重新建连。
- 负载均衡器只需支持 WebSocket Upgrade 和长连接超时；网关的 gRPC 监听地址（`gateway_addr`）需要其他网关实例可达。
- 慢客户端保护：每个 WSClient 拥有容量 256 的发送缓冲；缓冲区满或连接已关闭时非阻塞返回并触发连接注销，不阻塞 Hub。

### AI 运行时层

- `ai_service` 以 Kafka 消费组 `ai_service_group` 订阅 `chat_group_message`；topic 分区数与实例数共同决定并行度，同一分区同一时刻只被一个实例消费。
- 实例内部用有界队列（默认 100）解耦拉取与处理，按 `ai_worker_count`（默认 8）启动 worker；队列满时暂停拉取，形成背压。
- 相同 `conversation_id` 的消息在实例内通过 keyed lock 串行，不同会话并行；LLM 调用与工具执行是异步 I/O，增加 `ai_service` 实例即可水平扩展吞吐。
- 进程内不保存持久会话状态：折叠检查点在 MongoDB，成本记录在 PostgreSQL；历史存储接入后由 `storage_service` 统一提供。

### 鉴权、存储与编排

- `auth_service` 的 HTTP 与 gRPC 进程无状态，用户与 refresh token 存于 MongoDB，验证码与限流状态存于 Redis，可按副本水平扩展。
- `storage_service` 无状态，在线路由表存于 Redis；可多副本部署，客户端通过 gRPC 访问。演进方向上，聊天历史存储也将经该服务统一暴露（MongoDB 为真相源、Redis 为热缓存），业务服务不直连数据库。
- `orchestrator_service` 以 Kafka 消费组消费事件，Saga 状态保存在 PostgreSQL（乐观锁/租约锁），增加实例时由数据库锁协调状态机推进。
- Kafka 分区数、Redis、MongoDB、PostgreSQL 是整体扩展边界；各服务通过 HTTP/gRPC 通信，可独立扩缩容。配置由 YAML 与环境变量注入，密钥只从环境变量读取。

## 可靠性、可观测性与成本

- **优雅退出**：各服务监听 SIGINT/SIGTERM；网关取消后台消费并 GracefulStop gRPC，`storage_service` 在超时保护下 GracefulStop，`ai_service` 取消消费任务并关闭消费者、生产者与连接池。
- **超时与重试**：网关的在线路由查询与 gRPC 转发使用 2 秒超时；LLM 调用由 `llm_relay` 配置超时、重试次数与指数退避；工具调用超时 30 秒；AgentLoop 达到时间/步数/工具预算后强制收口并返回 RESULT。
- **背压与资源保护**：Kafka 拉取与处理分离并有界队列；WS 发送队列非阻塞丢弃/断开；网关对消息 parts 做数量、单 part 大小、总大小、metadata 大小校验。
- **成本审计**：每次 LLM 调用把 provider、model、token 数、单价与 USD 成本写入 PostgreSQL 分区表 `ai_audit.llm_api_costs`；表按 `created_at` 月度 RANGE 分区，`ai_service` 启动时自动补建当月与下月分区；审计失败不阻塞对话。
- **健康检查与日志**：网关提供 `/api/v1/health`，认证服务提供 `/api/v1/auth/health`；关键链路记录连接、路由转发、模型调用、工具执行与成本日志。

## 相关文档

- [message-chain.md](message-chain.md)：消息链路与字段传递
- [proto-turn-fields.md](proto-turn-fields.md)：round / turn / step / attempt 字段与有序设计
- [storage-architecture.md](storage-architecture.md)：存储现状与聊天历史设计
- `proto/`：事件信封、MessageSent、AiTurnStep、GatewayService、CacheService

> `docs/` 中部分内容记录了阶段设计，当前实现以源码与 `proto/` 定义为准。
