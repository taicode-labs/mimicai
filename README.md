# MimicAI

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI 是一个 AI 上游回放模拟器和 AI 网关性能测试控制台。它用真实录制的请求、响应与 usage 复现上游服务，并允许用固定的延迟、生成速度和吞吐速度控制返回节奏，从而稳定观测 AI 网关自身的转发、鉴权、排队和流处理性能。

它主要解决两件事：

1. **回放真实 AI 上游**：导入 cassette，按请求内容、指定条目或会话顺序回放 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Google Gemini 等协议。
2. **测量目标网关**：创建手动、一次性或 cron 测试任务，让测试流量经过目标网关再回到 MimicAI；逐请求记录会实时写入数据库，报告中可持续查看基础探测曲线、延迟校正、生成速度、吞吐速度与错误率。

## 工作方式

```text
测试任务 / 真实客户端
        |
        v
目标 AI 网关 ---- 正式协议路径 /v1/* ------------------> MimicAI 回放 cassette
        |
        +---- 同一协议路径 + x-mimicai-baseline: 1 ------> MimicAI 最小合法响应
```

MimicAI 自己不需要调用任何真实 AI 服务。目标网关把上游地址指向 MimicAI 的 `/v1` 后，同一个测试任务就能按可重复的节奏测量网关表现。基础延迟探测也走目标网关原本支持的同协议入口，只通过请求头切换到立即返回的最小合法响应，不依赖额外的空接口。

## 快速开始

### Docker Compose

需要 Docker 和 Docker Compose v2。仓库根目录执行：

```bash
docker compose up -d --build
```

Compose 会启动 PostgreSQL 和 MimicAI 统一镜像。MimicAI 容器内由 Nginx 提供控制台并把 `/api/*` 反代到本地 API，由 API 进程提供管理接口、回放数据面和健康检查。

| 地址 | 用途 |
| --- | --- |
| `http://localhost:8452` | 控制台 |
| `http://localhost:8451` | 管理 API |
| `http://localhost:8451/v1` | 模拟 AI 上游入口 |
| `http://localhost:8451/health` | API 健康检查 |

首次启动时，API 会自动执行 `prisma migrate deploy`，并幂等初始化内置网关「MimicAI 内置」、`openai-chat-tiny` 自测数据和「MimicAI 自测」任务。启动后在「测试任务」直接运行自测任务，即可验证回放数据面、基础延迟探测和实时报告链路。其余仓库测试数据仍需在「测试数据」页安装后才会写入当前数据库。

PostgreSQL 数据保存在 `mimicai-postgres` volume 中；自动生成的网关密钥保存在 `mimicai-state` volume 中，请保留该卷，否则已加密保存的网关 API Key 将无法解密。

常用维护命令：

```bash
docker compose ps
docker compose logs -f mimicai
docker compose down
```

如果 Docker Hub 不可达，可以替换基础镜像：

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine \
POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:17-alpine \
docker compose up -d --build
```

### 使用已发布镜像

每个 GitHub Release 会发布同一镜像的多架构版本到 GHCR：

```text
ghcr.io/taicode-labs/mimicai:<version>
```

例如使用 `0.1.0`：

```bash
export MIMICAI_IMAGE=ghcr.io/taicode-labs/mimicai:0.1.0
docker compose pull mimicai
docker compose up -d --no-build
```

MimicAI 镜像不包含数据库，仍然依赖 PostgreSQL。Compose 是最推荐的运行方式。镜像内部监听：

- `8451`：API 与 `/v1` 回放数据面
- `8080`：Nginx 控制台

## 配置

### Compose 与容器

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MIMICAI_IMAGE` | `mimicai:local` | Compose 使用的 MimicAI 镜像 |
| `API_PORT` | `8451` | API 映射到宿主机的端口 |
| `WEB_PORT` | `8452` | 控制台映射到宿主机的端口 |
| `POSTGRES_PASSWORD` | `password` | PostgreSQL 密码 |
| `POSTGRES_DB` | `mimicai` | PostgreSQL 数据库名 |
| `POSTGRES_IMAGE` | `postgres:17-alpine` | PostgreSQL 镜像 |
| `NODE_IMAGE` | `node:22-alpine` | 本地构建使用的基础镜像 |
| `NPM_REGISTRY` | `https://registry.npmjs.org` | 本地构建使用的 npm registry |
| `RUN_MIGRATIONS` | `true` | 容器启动时是否执行 Prisma migration |

### MimicAI 运行时

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | Compose 自动注入 | PostgreSQL 连接串 |
| `LOG_LEVEL` | `info` | Fastify 日志级别 |
| `MIMICAI_ADMIN_TOKEN` | 空 | 管理 API 的可选 Bearer token；留空表示不校验 |
| `MIMICAI_DEFAULT_LATENCY_MS` | `800` | 未指定时延预设时的默认延迟（毫秒） |
| `MIMICAI_DEFAULT_GENERATION_SPEED` | `40` | 未指定时延预设时的默认生成速度（tok/s） |
| `MIMICAI_ON_MISS` | `error` | 未命中 cassette 时返回 `404` 或使用最相似条目 `nearest` |
| `MIMICAI_MATCH_THRESHOLD` | `0.35` | 内容匹配最低相似度 |
| `MIMICAI_REQUEST_RETENTION_HOURS` | `72` | 请求观测数据的保留时长 |
| `MIMICAI_DATA_DIR` | 镜像内 `/app/data` | 内置 `index.json` 与 `protocols/` 目录 |
| `MIMICAI_OFFICIAL_DATASET_URL` | `https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json` | 官方测试数据索引 URL；显式留空可关闭远端刷新 |
| `MIMICAI_STATE_DIR` | 本地 `.mimicai`，镜像内 `/var/lib/mimicai` | 持久化自动生成的加密密钥 |
| `MIMICAI_ENCRYPTION_KEY` | 空 | 可选的 32 字节密钥，支持 64 位十六进制或 base64url；部署多个实例时必须显式配置同一值 |

网关 API Key 使用 AES-256-GCM 加密后写入数据库，接口只返回 `apiKeySet` 状态，不会返回明文或密文。未配置 `MIMICAI_ENCRYPTION_KEY` 时，服务会在 `MIMICAI_STATE_DIR/encryption.key` 自动生成权限为 `0600` 的密钥文件；Compose 已把这个目录挂载到 `mimicai-state` 持久卷。

设置 `MIMICAI_ADMIN_TOKEN` 后，回放数据面 `/v1/*`、`/v1beta/*` 和健康检查仍然公开，其余管理接口需要：

```text
Authorization: Bearer <MIMICAI_ADMIN_TOKEN>
```

当前控制台还没有内置管理 token 输入框。直接使用浏览器控制台时，应让 `MIMICAI_ADMIN_TOKEN` 留空并把端口限制在可信网络；设置 token 后，需要由外层反向代理为控制台的 `/api/*` 请求注入 Authorization，或仅通过带 token 的 API 客户端操作。

## 控制台

控制台包含七个页面：

- **概览** `/overview`：查看最近回放指标、接入流程示意图与资源数量，并按接入说明把目标网关指向 MimicAI。
- **网关管理** `/gateways`：统一维护被测网关名称、加密保存的 API Key，以及各已注册协议对应的请求入口地址。
- **请求观测** `/observations`：查看经过 MimicAI 的回放请求、命中的 cassette、延迟、速度、usage、状态和错误。
- **测试任务** `/tasks`：从已有网关中选择目标网关，再通过分步表单创建手动、一次性或 cron 任务，配置协议、协议参数、模型、测试数据、时延预设、并发、预热、超时和基础延迟探测。任务只保存网关引用，不保存网关地址或 API Key；任一任务都可以一键复制为独立副本，定时任务的副本默认停用。内置自测任务不可编辑或删除，但可以运行和复制。
- **测试报告** `/reports`：查看实时聚合指标；独立详情页 `/reports/:runId` 每 2 秒静默刷新运行状态与逐请求记录，展示基础探测、延迟校正、生成速度与吞吐速度曲线，并支持导出 Markdown 报告和完整 CSV 原始数据。
- **测试数据** `/datasets`：按协议筛选、安装内置数据集、上传自定义 cassette，或刷新并安装官方索引中的数据集。
- **时延预设** `/profiles`：维护可复用的延迟、速度及抖动比例，供回放请求和测试任务引用。

### 接入自己的网关

1. 在「网关管理」创建目标网关，填写名称、可选 API Key，并为需要测试的协议填写目标网关的请求入口地址。
2. 在「测试数据」安装一组 cassette，或在「时延预设」创建固定延迟与速度。
3. 把目标网关的 AI 上游 base URL 指向 MimicAI：
   - 网关与 MimicAI 在同一 Compose 网络：`http://mimicai:8451`
   - 网关通过宿主机访问容器：`http://host.docker.internal:8451`
4. 让网关保留 `x-mimicai-profile`、`x-mimicai-cassette` 和 `x-mimicai-baseline` 等 MimicAI 请求头。
5. 在「测试任务」选择已有网关与协议，协议入口只能从该网关已配置的协议中选择。任务会直接使用所选的正式协议路径，例如 `/v1/chat/completions`、`/v1/responses`、`/v1/messages` 或 Gemini 的 `/v1beta/models/*`；协议专属参数通过 JSON 对象 `protocolConfig` 合并到请求体。
6. 运行任务后控制台会自动进入对应报告，运行中的状态与已完成的基础探测会自动无感刷新。测试报告同时保存网关名称快照，因此之后修改或删除网关不会改写历史报告。

## 测试数据

测试数据按协议、数据集和版本组织。本仓库同时是官方测试数据仓库，默认地址为：

```text
https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json
```

仓库结构：

```text
data/
  index.json
  protocols/
    openai-chat/
      openai-chat-demo/1.0.0/cassette.json
      openai-chat-tiny/1.0.0/cassette.json
      openai-chat-prompt-32k/1.0.0/cassette.json
      openai-chat-output-1k/1.0.0/cassette.json
      openai-chat-balanced/1.0.0/cassette.json
      openai-chat-heavy/1.0.0/cassette.json
    openai-responses/
      openai-responses-demo/1.0.0/cassette.json
      openai-responses-tiny/1.0.0/cassette.json
      openai-responses-prompt-32k/1.0.0/cassette.json
      openai-responses-output-1k/1.0.0/cassette.json
      openai-responses-balanced/1.0.0/cassette.json
      openai-responses-heavy/1.0.0/cassette.json
    anthropic-messages/
      anthropic-messages-demo/1.0.0/cassette.json
      anthropic-messages-tiny/1.0.0/cassette.json
      anthropic-messages-prompt-32k/1.0.0/cassette.json
      anthropic-messages-output-1k/1.0.0/cassette.json
      anthropic-messages-balanced/1.0.0/cassette.json
      anthropic-messages-heavy/1.0.0/cassette.json
    google-gemini/
      google-gemini-demo/1.0.0/cassette.json
      google-gemini-tiny/1.0.0/cassette.json
      google-gemini-prompt-32k/1.0.0/cassette.json
      google-gemini-output-1k/1.0.0/cassette.json
      google-gemini-balanced/1.0.0/cassette.json
      google-gemini-heavy/1.0.0/cassette.json
```

当前官方仓库共 24 个数据集：4 个基础样例，加上 4 种协议各 5 种负载场景。创建测试任务时可以直接按协议、请求大小和响应大小选择：

| 数据集后缀 | 请求规模 | 响应规模 | 主要观察点 |
| --- | --- | --- | --- |
| `tiny` | 极小 | 极小 | 协议兼容性、鉴权与最低转发开销 |
| `prompt-32k` | 约 32 KB | 极小 | 请求解析、限流与请求体转发 |
| `output-1k` | 小 | 约 1K tokens | SSE 转发、背压与响应处理 |
| `balanced` | 约 8 KB | 约 256 tokens | 常见业务流量下的综合表现 |
| `heavy` | 约 64 KB | 约 2K tokens | 高带宽、长连接与双向压力 |

控制台和 API 支持三种来源：

1. **内置数据**：从 `MIMICAI_DATA_DIR` 读取随镜像发布的 `index.json` 与 cassette。
2. **官方数据**：刷新 `MIMICAI_OFFICIAL_DATASET_URL` 指向的索引，按索引中的相对 URL 拉取并校验 cassette。远端版本高于内置版本时，控制台会优先展示远端版本并标记可更新。
3. **用户上传**：上传完整的 cassette 对象或 entry 数组，指定协议与版本；缺少协议时会根据请求路径推断。安装后的数据写入 PostgreSQL，并在测试数据列表中按「上传」来源展示。

官方索引示例：

```json
{
  "schemaVersion": 1,
  "version": "2026.12.14",
  "protocols": [
    {
      "id": "openai-chat",
      "title": "OpenAI Chat Completions",
      "requestPaths": ["/v1/chat/completions"]
    }
  ],
  "datasets": [
    {
      "id": "openai-chat-demo",
      "name": "openai-chat-demo",
      "title": "OpenAI Chat 基础样例",
      "protocol": "openai-chat",
      "version": "1.0.0",
      "file": "protocols/openai-chat/openai-chat-demo/1.0.0/cassette.json",
      "sha256": "a3de94b3239455d822ee2d05e61c68a03e330bdb7c41acde9c050b4c0d971021",
      "requestPath": "/v1/chat/completions",
      "requestBytes": 318,
      "responseBytes": 395,
      "models": ["mimicai-demo"],
      "entryCount": 3
    }
  ]
}
```

每个 cassette 文件也携带相同的 `schemaVersion`、`name`、`protocol`、`version`、`title` 和 `tags`。安装时会同时校验索引声明的 SHA-256 以及文件内的协议、名称和版本；任一不一致都会拒绝安装。

### 协议扩展

协议执行能力集中在 [`packages/server/source/protocols/index.ts`](packages/server/source/protocols/index.ts)。每个协议在 `protocols/definitions/` 中实现一个 `ProtocolAdapter`，并登记到 `BUILTIN_ADAPTERS`。适配器同时负责路径归一化、任务请求构造、协议鉴权头、最小合法请求和最小合法响应，因此新增协议不会把条件分支散落到任务执行器或数据面。

官方仓库的 `index.json.protocols` 可以补充协议的展示名称、说明和入口路径，控制台会与内置注册表合并。若新协议需要独立执行任务、基础探测或专用响应格式，必须实现并注册对应的 `ProtocolAdapter`；已录制好的 SSE 会原样回放。

维护官方数据时使用：

```bash
node scripts/generate-official-datasets.mjs  # 重新生成 4 种协议 × 5 种负载场景
pnpm run data:build  # 扫描 protocols/、计算 SHA-256 并更新 index.json
pnpm run data:check  # CI 校验索引、版本和校验和是否一致
```

同一数据集发布新版本时创建新的 `<version>/cassette.json`，索引会自动选择最新 SemVer，旧版本目录可保留用于固定 URL 或审计。详细规范见 [`data/README.md`](data/README.md)。

## 回放

### 导入 cassette

`POST /cassette/import` 支持完整 entry 数组，也支持抓包侧直接产生的连续 `request` / `response` 事件。后者按 `requestId` 自动合并，并按请求首次出现的顺序保存。

完整 entry 示例：

```json
{
  "name": "demo",
  "entries": [
    {
      "sessionId": "demo-session",
      "request": {
        "method": "POST",
        "path": "/v1/chat/completions",
        "body": {
          "model": "demo-model",
          "stream": true,
          "messages": [{ "role": "user", "content": "你好" }]
        }
      },
      "response": {
        "status": 200,
        "body": {
          "id": "chatcmpl-demo",
          "object": "chat.completion",
          "created": 1765660800,
          "model": "demo-model",
          "choices": [
            {
              "index": 0,
              "message": { "role": "assistant", "content": "你好，我是 MimicAI。" },
              "finish_reason": "stop"
            }
          ],
          "usage": {
            "prompt_tokens": 12,
            "completion_tokens": 8,
            "total_tokens": 20
          }
        }
      },
      "timing": { "latencyMs": 420, "totalMs": 620 }
    }
  ]
}
```

原始事件可以写成：

```json
[
  {
    "type": "request",
    "requestId": "req-1",
    "sessionId": "session-1",
    "path": "/v1/chat/completions",
    "body": {
      "model": "demo-model",
      "stream": true,
      "messages": [{ "role": "user", "content": "你好" }]
    }
  },
  {
    "type": "response",
    "requestId": "req-1",
    "status": 200,
    "body": {
      "id": "chatcmpl-demo",
      "object": "chat.completion",
      "choices": [
        {
          "index": 0,
          "message": { "role": "assistant", "content": "你好，我是 MimicAI。" },
          "finish_reason": "stop"
        }
      ]
    },
    "usage": { "inputTokens": 12, "outputTokens": 8, "totalTokens": 20 }
  }
]
```

说明：

- `response.body` 可以直接重放过任意非流式响应；客户端要求流式时，MimicAI 会按协议合成为 SSE。
- `response.stream` 可以保留录制时的 SSE 字符串或 `{ event, id, retry, data }` 事件数组。
- `usage` 可以从 OpenAI、Anthropic、Responses 或 Gemini 风格响应中提取，也可以显式提供 `inputTokens`、`outputTokens`、`totalTokens`。
- 生成阶段时长按 `outputTokens / generationSpeed * 1000` 计算。缺少 usage 时，会根据响应正文估算输出 token 数。
- `timing` 是原始录制的可选项；当请求未指定时延预设或覆盖参数时，会优先使用录制中的延迟。

### 回放请求覆盖

回放接口支持请求头和查询参数两种写法：

| 含义 | 请求头 | 查询参数 |
| --- | --- | --- |
| 指定 cassette | `x-mimicai-cassette` | `cassette` |
| 指定 entry | `x-mimicai-entry` | `entry` |
| 限定协议 | `x-mimicai-protocol` | `protocol` |
| 指定时延 profile | `x-mimicai-profile` | `profile` |
| 本次延迟，毫秒 | `x-mimicai-latency-ms` | `latency_ms` |
| 本次生成速度（tok/s） | `x-mimicai-generation-speed` | `generation_speed` |
| 会话顺序回放 | `x-mimicai-session` | `session` |

会话 ID 也支持 `x-session-id`、`x-conversation-id`，以及请求体中的 `session_id`、`conversation_id`、`metadata.session_id`、`metadata.conversation_id`。

示例：安装内置数据 `openai-chat-demo` 后，按固定 `500ms` 延迟、`50 tok/s` 速度流式回放。

```bash
curl -N "http://localhost:8451/v1/chat/completions?cassette=openai-chat-demo&latency_ms=500&generation_speed=50" \
  -H 'content-type: application/json' \
  -d '{
    "model": "mimicai-demo",
    "stream": true,
    "messages": [{ "role": "user", "content": "用一句话介绍 MimicAI。" }]
  }'
```

当前主要覆盖：

- `/v1/chat/completions`
- `/v1/responses`
- `/v1/messages`
- `/v1beta/models/*`（Gemini `generateContent` / `streamGenerateContent`）

其他 `/v1/*` 路径也可以作为回放数据面接收请求，但流式合成会优先使用上述协议格式。

响应头会带出本次使用的 cassette、entry 和节奏参数：

```text
x-mimicai-cassette
x-mimicai-cassette-version
x-mimicai-protocol
x-mimicai-entry
x-mimicai-request-id
x-mimicai-latency-ms
x-mimicai-generation-speed
x-mimicai-output-tokens
```

## 网关测试

目标网关需要把上游 base URL 指向 MimicAI，例如同一个 Compose 网络中的 `http://mimicai:8451`，或在宿主机上访问 `http://host.docker.internal:8451`。在「网关管理」中填写的是被测目标网关的入口地址，而不是 MimicAI 地址。

测试任务支持：

- 协议 `protocol`、JSON 对象 `protocolConfig`、请求路径、模型、prompt、可选 cassette 和时延预设
- 并发数、总请求数、预热请求、超时
- 网关引用：任务必须关联已有网关，且所选协议必须在该网关配置了入口地址
- 网关 API Key：在网关管理中加密保存，按所选协议转换为对应鉴权请求头；任务配置与查询接口均不可读取
- 手动、一次性和 cron 调度；cron 由服务端调度器持续检查
- 发压前的同协议基础延迟探测；探测数、预热请求和正式请求都会按请求逐条持久化

为了让 MimicAI 应用任务指定的时延预设，目标网关应保留 `x-mimicai-profile` 请求头。如果网关会删除或改写它，应改用 MimicAI 的默认延迟与生成速度或网关自身配置，并使任务里的 `expectedLatencyMs` / `expectedGenerationSpeed` 与实际值一致。

### 同协议基础延迟探测

任务开始前，压测器会向目标网关连续发送 `baselineRequests` 次基础探测。探测复用正式任务的协议路径、模型、流式设置与鉴权信息，并在请求头带上：

```text
x-mimicai-baseline: 1
```

MimicAI 看到该请求头后，会在原协议入口立即返回合法的最小响应，不匹配 cassette、不写请求观测，也不应用延迟或生成速度节奏：

- OpenAI Chat：`/v1/chat/completions`，最小 `messages` 请求与 JSON/SSE 响应。
- OpenAI Responses：`/v1/responses`，最小 `input` 请求与 JSON/SSE 响应。
- Anthropic Messages：`/v1/messages`，带 `max_tokens` 的最小消息请求与 JSON/SSE 响应。
- Google Gemini：`/v1beta/models/*`，最小 `contents` 请求，并按 `:generateContent` / `:streamGenerateContent` 路径返回合法响应。

这样目标网关不需要支持单独的空接口。网关必须原样转发 `x-mimicai-baseline`；如果该请求头被剥离，MimicAI 会把它当作普通回放请求处理。把任务的探测次数设为 `0` 可以关闭探测，此时不会从正式请求中扣除基础延迟。

报告会同时展示基础延迟曲线、网关真实延迟曲线、原始延迟曲线、生成速度曲线与吞吐速度曲线。基础延迟按探测耗时的 P50 参与逐请求校正：

```text
baselineP50Ms = P50(基础探测耗时)
baselineP95Ms = P95(基础探测耗时)

streaming: simulatedLatencyMs_i = expectedLatencyMs
nonStreaming: simulatedLatencyMs_i = expectedLatencyMs + outputTokens_i / expectedGenerationSpeed * 1000
gatewayLatencyMs_i = max(0, latencyMs_i - simulatedLatencyMs_i - baselineP50Ms)
gatewayLatencyAvgMs = avg(gatewayLatencyMs_i)
gatewayLatencyP50Ms = P50(gatewayLatencyMs_i)
gatewayLatencyP95Ms = P95(gatewayLatencyMs_i)
```

其中 `latencyMs_i` 是正式请求从发出到收到第一段有效响应的耗时；非流式请求在完整响应到达时记录，因此校正时会同时扣除 `expectedLatencyMs` 与按 `outputTokens_i / expectedGenerationSpeed` 计算的 MimicAI 模拟生成耗时。`baselineP50Ms` 是同协议最小请求经过目标网关的固定往返开销，最终结果更接近目标网关自身在真实请求链路上的延迟。

同时记录两个速度指标：`generationSpeed` 按首个响应之后的生成阶段计算，`throughputSpeed` 按完整端到端耗时计算。预热请求和基础探测都保留在逐请求明细中，但只有正式请求参与报告的成功率、延迟与速度汇总。

### 实时报告与导出

每次运行开始时只会创建 `TestRun` 配置快照；基础探测、预热和正式请求完成后分别写入 `TestRunRequest`。报告接口直接对逐请求表求和与计算分位数，因此任务运行中就能看到最新进度，不需要等全部请求结束再生成聚合 JSON。

- `Markdown`：包含运行概览、任务配置、关键指标与延迟校正公式。
- `CSV`：包含全部阶段、逐请求指标、协议与请求路径、期望值、usage、错误码和详情 JSON，可直接做二次分析。

## API 清单

管理接口均为 `POST`：

```text
# 录制素材
/cassette/list
/cassette/import
/cassette/get
/cassette/entry/list
/cassette/entry/get
/cassette/delete

# 测试数据
/dataset/list
/dataset/refresh
/dataset/install
/dataset/upload
/dataset/delete

# 时延预设
/timing/profile/list
/timing/profile/upsert
/timing/profile/delete

# 网关管理
/gateway/list
/gateway/create
/gateway/update
/gateway/delete

# 请求观测
/replay/request/list
/replay/summary/get
/replay/request/clear

# 测试任务与报告
/test/task/list
/test/task/create
/test/task/update
/test/task/delete
/test/task/run
/test/run/list
/test/run/get
/test/run/cancel
/test/run/export
```

其他公开入口：

```text
GET  /health
GET  /v1
GET  /v1beta
GET|POST /v1/*
GET|POST /v1beta/*
```

## 本地开发

推荐使用 Node.js 22、pnpm 12.14 和 PostgreSQL 17。服务端与管理后台复用 `@taicode/common-server`、`@taicode/common-web`、Fastify、Prisma 和 React 技术栈。

```bash
pnpm install
cp packages/server/.env.example packages/server/.env.local
pnpm --filter mimicai-service run deploy
pnpm --filter mimicai-service run build
pnpm --filter @taicode/mimicai-console run build:api
pnpm dev
```

本地默认端口：

- API：`8451`
- 控制台：`8452`
- Vite 开发服务器把 `/api/*` 代理到 `VITE_API_BASE_URL`，并去掉 `/api` 前缀。

常用验证命令：

```bash
pnpm build
pnpm lint
pnpm --filter mimicai-service run test
```

服务端测试使用带 `_test` 后缀的独立 schema；`packages/server/.env.test` 默认指向 `mimicai_test`。测试全局初始化会同步该 schema。

## 架构说明

服务端按职责拆分为四层：

- `modules/gateway`：统一维护网关名称、协议入口与加密 API Key，并只向执行器提供内部解密连接。
- `modules/task`：任务配置、调度时间计算和协议/测试数据约束。
- `modules/runner`：运行快照、同协议基础探测、预热、正式并发执行与逐请求落库。
- `modules/report`：实时聚合、详情查询、Markdown/CSV 导出。
- `protocols/definitions`：以 `ProtocolAdapter` 统一协议路径、请求体、鉴权头和最小合法响应。

数据库也按这组边界设计：`TestTask` 保存稳定任务配置，`TestRun` 保存一次运行的不可变配置快照，`TestRunRequest` 保存每个阶段、每个请求的原始测量与校正结果。延迟、生成速度和吞吐速度在数据库、API、导出与界面中使用同一组语义字段，不绑定具体模型或供应商的术语。

## CI 与发布

工作流位于 `.github/workflows`：

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci.yml` | push / PR 到 `main` | 构建工作区、校验数据索引、lint、服务端 PostgreSQL 测试与 migration 校验 |
| `test-build-image.yml` | push / PR 到 `main` | 构建统一生产镜像并校验 API 产物、控制台产物和 Nginx 配置 |
| `release-image.yml` | GitHub Release published | 构建并推送 `linux/amd64`、`linux/arm64` GHCR 镜像和版本标签 |

发布版本 tag 使用 `vX.Y.Z`，例如 `v0.1.0`。正式 Release 会生成 `0.1.0`、`0.1`、`0`、`sha-*` 和稳定版本的 `latest` 标签；预发布版本不会更新 `latest`。

发布工作流只负责构建和发布镜像，不自动部署到任何环境。

## 仓库结构

```text
packages/server    Fastify + @taicode/common-server + Prisma
packages/console   Vite + React + @taicode/common-web
docker/            容器入口、Nginx 与 Supervisord 配置
data/              官方测试数据仓库（索引与按协议/版本存放的 cassette）
scripts/           官方数据索引与校验脚本
.github/workflows  CI、镜像校验与发布工作流
```
