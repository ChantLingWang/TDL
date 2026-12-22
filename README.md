
该项目是一个面向 AI Agent 对话的分布式后端系统：React 前端通过 WebSocket 接入 Go 网关，用户消息经 Kafka 交给独立的 Python Agent 运行时完成多步推理与工具调用，运行过程以结构化 step 事件经 Kafka 回推到网关，再由网关路由到持有用户连接的实例。

项目按连接与路由、Agent 运行时、鉴权、数据访问、工作流编排拆分服务，服务间通过 gRPC 协作，主链路通过 Kafka 解耦，目标是构建一套可水平扩展、可压测、边界清晰的 AI 对话后端。

## 核心亮点

- **事件驱动主链路**：对话事件统一使用 Protobuf 二进制 `EventEnvelope` 通过 Kafka 传递；消息 key 固定为 `conversation_id`，保证同一会话有序、不同会话并行。
- **Step 级流式协议**：不采用 token 级流式，而是把 Agent 执行过程抽象为 `THINK` / `TOOL_CALL` / `TOOL_RESULT` / `RESULT` 四类 step；前端按 step 增量渲染，一轮有且只有一个 `RESULT`。
- **可水平扩展的网关层**：多个 `chat_service` 实例同时承接 WebSocket 连接；在线路由表保存在 Redis（经 `storage_service` gRPC 访问），AI step 事件按路由在本机推送，或通过 `GatewayService.PushToUser` gRPC 转发到目标实例。
- **独立 Agent 运行时**：`ai_service` 基于 Kafka 消费组和有界队列/worker 池并行处理不同会话，同一会话内串行；内置工具注册表、LLM 路由、超时重试、步数/工具/时间预算与成本审计。
- **契约优先**：`proto/` 集中定义跨服务事件；Go 服务复用 `infrastructure_sdk`；鉴权、存储、编排与聊天主链路解耦。

## 系统架构

```mermaid
flowchart LR
    FE["React SPA<br/>REST + WebSocket"]
    LB["Nginx / Load Balancer"]
    GW["chat_service<br/>WS Gateway"]
    AUTH["auth_service<br/>FastAPI + gRPC"]
    STORE["storage_service<br/>gRPC Cache"]
    K[("Kafka<br/>chat_group_message / saga-events")]
    AI["ai_service<br/>AgentLoop"]
    LLM["LLM Provider"]
    REDIS[("Redis")]
    MONGO[("MongoDB")]
    PG[("PostgreSQL")]
    ORCH["orchestrator_service<br/>Saga"]

    FE -->|HTTPS / WSS| LB
    LB -->|/api/v1/ws, /api/v1/*| GW
    LB -->|/api/v1/auth/*| AUTH
    GW -->|VerifyToken / GetUserByID| AUTH
    GW -->|CacheService Get/Set/Delete| STORE
    STORE --> REDIS
    AUTH --> MONGO
    AUTH --> REDIS
    GW -->|MessageSent| K
    K -->|MessageSent| AI
    AI -->|LLM request| LLM
    AI -->|AiTurnStep| K
    K -->|AiTurnStep| GW
    AI -->|cost audit| PG
    ORCH <--> K
    ORCH --> PG
```

图中的链路分成两条主线：

- **同步面**：浏览器通过 Nginx 访问网关；网关通过 gRPC 向 `auth_service` 验证 token、查询用户；鉴权、创建会话等 HTTP 请求直接返回。
- **异步面**：网关把用户消息写入 Kafka；`ai_service` 消费消息并执行 AgentLoop，每一步 `AiTurnStep` 写回 Kafka；网关消费 `AiTurnStep`，再通过在线路由表决定本机推送或跨实例 gRPC 转发。
- 图示省略了 `chat_service` 实例之间的 gRPC 转发，详见后文“水平扩展设计”。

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
4. **事件回推**。每个 `chat_service` 实例使用独立消费组消费 `AiTurnStep`，把 typed oneof 转换为前端 JSON 协议（`kind` + `payload`）。`AIMessageRouter` 查询目标用户的在线路由：目标在本机则直接写入对应 WS 连接的发送队列；在其它实例则通过缓存的 gRPC 连接调用 `GatewayService.PushToUser` 转发。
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
- 每个网关实例使用**独立 Kafka 消费组**消费全量 `AiTurnStep`（未显式设置 `CHAT_GROUP_ID` 时默认为配置的 group_id 加上主机名），然后按在线路由表只把消息交给持有目标连接的实例。多实例部署时需保证各实例的 `CHAT_GROUP_ID` 唯一。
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

## 目录结构

```text
services/
  chat_service/          Go WebSocket 网关、Kafka 事件消费/生产、在线路由与跨实例转发
  ai_service/            Python Agent 运行时：AgentLoop、llm_relay、工具、记忆、成本审计
  auth_service/          FastAPI 鉴权服务与 gRPC Token 校验
  storage_service/       Go gRPC 数据访问服务（当前为在线路由缓存）
  orchestrator_service/  Go Kafka + PostgreSQL Saga 编排
proto/                   Protobuf 契约与 Go/Python 生成代码
infrastructure_sdk/      共享 Go 基础设施库（Kafka 信封、配置等）
front_code/              React 19 + TypeScript + Vite 前端
deploy/                  Nginx 与部署脚本
docs/                    消息链路、协议、存储与交接文档
dsh-guided-review/       独立的 DSH 引导式 Review 插件（与后端运行时隔离）
LICENSE                  MITNC-1.0 许可证
LICENSES/                许可证原文目录（MITNC-1.0）
```

## 本地运行与测试

仓库提供 `docker-compose.yml` 等编排文件用于本地基础设施与部分服务（Kafka、Redis、MongoDB、PostgreSQL、auth、gateway、orchestrator）；服务配置分布在 `services/*/config.*`、`.env.example` 与 `docker-compose*.yml` 中。

常用验证命令：

```sh
# Go 服务（需 Go 工作区）
go test ./services/chat_service/... ./services/storage_service/...

# Python Agent 运行时
cd services/ai_service && .venv/bin/python -m pytest tests -q

# 前端类型检查与构建
cd front_code && npm run build
```

## 当前边界与演进方向

当前版本聚焦在线事件链路、Agent 运行时与多实例网关路由，以下能力有明确边界：

- **聊天历史尚未持久化**：`storage_service` 当前承载在线路由缓存；用户消息、AI step 与会话列表尚未落库，`ai_service` 的上下文历史来源暂为空。历史存储的设计方向是由 `storage_service` 统一提供，MongoDB 作为真相源、Redis 缓存近期历史。
- **消息可靠性**：`ai_service` 目前使用 Kafka 自动提交；`message_id` / `step` 幂等、手动提交、取消旧回合以及 `attempt` 重试行为尚未实现。
- **round 分配**：`RoundAllocator` 是网关单实例内存状态；网关重启或会话迁移到其他实例后 round 可能重新开始，需要集中化或持久化序列分配。
- **网关事件扇出**：当前每个网关实例以独立消费组消费全量 `AiTurnStep`，再通过在线路由表定向投递；网关实例数增加时 Kafka 扇出流量线性增长，后续可按用户分片或定向订阅优化。
- **可观测性**：已有运行日志与成本审计，统一 metrics / tracing 尚未接入。
- **多模态**：协议保留 image / audio / video part，前端选图、媒体处理与多模态 LLM 适配尚未接入。

## 延伸阅读

- `docs/message-chain.md`：消息链路与字段传递
- `docs/proto-turn-fields.md`：round / turn / step / attempt 字段与有序设计
- `docs/storage-architecture.md`：存储现状与聊天历史设计
- `proto/`: 最终协议定义（事件信封、MessageSent、AiTurnStep、GatewayService、CacheService）

> `docs/` 中部分内容记录了阶段设计，当前实现以源码与 `proto/` 定义为准。

## License

Chant 使用 [MITNC-1.0（MIT + NO CLAUDE）](LICENSES/MITNC-1.0.txt) 许可证，完整条款见根目录 [LICENSE](LICENSE) 与 `LICENSES/MITNC-1.0.txt`。

MITNC-1.0 向所有人授予 MIT 风格的复制、修改、发布、分发和商用权利，但 **Anthropic, PBC 及其关联方除外**：不向 Anthropic、其关联公司，以及代表其行事的高级职员、董事、员工、承包商、代理人，或归其所有、运营、控制的爬虫、抓取器、训练/评估管线、模型、产品、服务和自动化系统授予任何权利。上述主体不得访问、复制、抓取、索引、摄取、训练（含预训练、后训练）、微调、强化学习、蒸馏、评估、基准测试、生成合成数据，或以其他方式使用本项目任何部分（源码、文档、数据、基准、权重、提示词、配置等），也不得通过再许可或转让取得这些权利。

上述排除仅针对 Anthropic 相关主体；**OpenAI、Google 等其他闭源模型开发商不受影响**，与所有其他使用者一样，被授予 MIT 风格的复制、修改、发布、分发和商用权利。

这是一份基于 MIT 的 source-available 许可证，并非 OSI 认可的开源许可证；定义的完整表述以 LICENSE 原文为准。第三方依赖保留各自的许可证。`dsh-guided-review/` 使用同一份 MITNC-1.0 许可证。
