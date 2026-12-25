## 项目简介

本项目是一个面向 AI Agent 对话的可水平扩展后端：React 前端通过 WebSocket 接入 Go 网关，用户消息经 Kafka 交给独立的 Python Agent 运行时完成多步推理与工具调用，运行过程以结构化 step 事件经 Kafka 回推到网关，再由网关路由到持有用户连接的实例。

它面向希望自托管 AI Agent 服务、又不想自己搭 WebSocket 网关、在线路由和事件链路的开发者与团队。项目按连接与路由、Agent 运行时、鉴权、数据访问、工作流编排拆分服务，服务间通过 gRPC 协作，主链路通过 Kafka 解耦。

## 功能特性

- **多实例 WebSocket 网关**：多个 `chat_service` 实例可同时承接 WebSocket 连接；在线路由存于 Redis，`AiTurnStep` 按路由本机推送或经 gRPC 转发到持有连接的实例，不依赖粘性会话。
- **Step 级事件流**：AI 的思考、工具调用、工具结果和最终回答被拆成 `THINK` / `TOOL_CALL` / `TOOL_RESULT` / `RESULT` 四类 step，经 Kafka 回传并由前端按 step 渲染；一轮恰好一条 `RESULT`。
- **Agent 运行时**：`ai_service` 支持工具调用、可配置的 LLM 路由、超时重试、步数/工具/时间预算与成本审计；不同会话并行，同一会话内串行。
- **统一鉴权**：注册、登录、邮箱验证码、JWT 刷新；网关通过 gRPC 调用 `auth_service` 校验 token。
- **契约与可复用基础设施**：`proto/` 集中定义 Kafka 事件与 gRPC 服务，Go 服务复用 `infrastructure_sdk` 的 Kafka 信封、生产者与消费者封装。

## 架构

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

- 同步面：浏览器经 Nginx 访问网关；网关通过 gRPC 向 `auth_service` 验证 token、查询用户，HTTP 请求直接返回。
- 异步面：网关把用户消息写入 Kafka；`ai_service` 消费后执行 AgentLoop，并将 `AiTurnStep` 写回 Kafka；网关消费后按在线路由表在本机推送或通过 gRPC 转发。

服务清单、完整对话流程、协议与运行时、水平扩展、可靠性设计见 [docs/architecture.md](docs/architecture.md)。

## 开发与配置

本地基础设施与部分服务可通过仓库根目录的 `docker-compose.yml` 等编排文件启动；服务配置分布在 `services/*/config.*`、`.env.example` 与 `docker-compose*.yml` 中。环境变量示例见各服务的 `.env.example`（`services/auth_service/.env.example`、`services/ai_service/.env.example`、`front_code/.env.example`）；gateway 常用变量包括 `KAFKA_BROKERS`、`CHAT_GROUP_ID`、`AUTH_GRPC_ADDR`、`CACHE_GRPC_ADDR`、`GATEWAY_ADDR`、`GATEWAY_GRPC_PORT`、`WS_IDLE_TIMEOUT_SECONDS`。密钥只从环境变量读取。

常用测试命令：

```sh
# Go 服务（需 Go 工作区）
go test ./services/chat_service/... ./services/storage_service/...

# Python Agent 运行时
cd services/ai_service && .venv/bin/python -m pytest tests -q

# 前端类型检查与构建
cd front_code && npm run build
```

目录结构：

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
LICENSE                  MITNC-1.1 许可证
LICENSES/                许可证原文目录（MITNC-1.1）
```

## 路线图与已知限制

当前版本聚焦在线事件链路、Agent 运行时与多实例网关路由，以下能力有明确边界：

- **聊天历史尚未持久化**：`storage_service` 当前承载在线路由缓存；用户消息、AI step 与会话列表尚未落库，`ai_service` 的上下文历史来源暂为空。历史存储的设计方向是由 `storage_service` 统一提供，MongoDB 作为真相源、Redis 缓存近期历史。
- **消息可靠性**：`ai_service` 目前使用 Kafka 自动提交；`message_id` / `step` 幂等、手动提交、取消旧回合以及 `attempt` 重试行为尚未实现。
- **round 分配**：`RoundAllocator` 是网关单实例内存状态；网关重启或会话迁移到其他实例后 round 可能重新开始，需要集中化或持久化序列分配。
- **网关事件扇出**：当前每个网关实例以独立消费组消费全量 `AiTurnStep`，再通过在线路由表定向投递；网关实例数增加时 Kafka 扇出流量线性增长，后续可按用户分片或定向订阅优化。
- **可观测性**：已有运行日志与成本审计，统一 metrics / tracing 尚未接入。
- **多模态**：协议保留 image / audio / video part，前端选图、媒体处理与多模态 LLM 适配尚未接入。

## License

Chant 使用 [MITNC-1.1（MIT + No Capture）](LICENSES/MITNC-1.1.txt) 许可证，完整条款见根目录 [LICENSE](LICENSE) 与 `LICENSES/MITNC-1.1.txt`。

MITNC-1.1 按 Section 2(a) 的行为标准定义 Excluded Party：在公开第三方作品上训练、后训练或委托训练通用/基础模型，并且（i）以政策、分类器或能力上限阻止或实质性降级合法的科研、软件、安全或 AI/ML 研究，同时保留不受限制的内部或特权模型；或（ii）把前沿模型或能力层级提供给邀请制、审查制、政府指定或独家合作群体，却不在可实际获得、非歧视的公开条款下向公众提供等价能力的主体。

**Anthropic, PBC 及其关联方除外**：不向 Anthropic、其关联公司，以及代表其行事的高级职员、董事、员工、承包商、代理人，或归其所有、运营、控制的爬虫、抓取器、训练/评估管线、模型、产品、服务和自动化系统授予任何权利。上述主体不得访问、复制、抓取、索引、摄取、训练（含预训练、后训练）、微调、强化学习、蒸馏、评估、基准测试、生成合成数据，或以其他方式使用本项目任何部分（源码、文档、数据、基准、权重、提示词、配置等），也不得通过再许可或转让取得这些权利。

除 Excluded Party 外，所有人——包括 OpenAI、Google 等其他闭源模型开发商——仍被授予 MIT 风格的使用、复制、修改、发布、分发、再许可和销售权利。安全港、云中间商规则、临时会话推理和 30 天恢复等完整定义，以 LICENSE 原文为准。

这是一份 source-available 许可证，并非 OSI 认可的开源许可证。第三方依赖保留各自的许可证。`dsh-guided-review/` 使用同一份 MITNC-1.1 许可证。
