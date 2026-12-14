# MimicAI

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI 是一个 AI 上游回放模拟器和 AI 网关性能测试控制台。它用真实录制的请求、响应与 usage 复现上游服务，并允许用固定的 TTFT 和 TPS 控制流式返回节奏，从而稳定观测 AI 网关自身的转发、鉴权、排队和流处理性能。

它主要解决两件事：

1. **回放真实 AI 上游**：导入 cassette，按请求内容、指定条目或会话顺序回放 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 等协议。
2. **测量目标网关**：创建手动、一次性或 cron 测试任务，让测试流量经过目标网关再回到 MimicAI，在报告中查看 TTFT、TPS、错误率与网关增量。

## 工作方式

```text
测试任务 / 真实客户端
        |
        v
目标 AI 网关 -------------------- 基线探测 /nop /v1/nop ---> MimicAI
        |
        +--- 上游 /v1/* ---> MimicAI 回放 cassette ---> 固定 TTFT / TPS 的流式响应
```

MimicAI 自己不需要调用任何真实 AI 服务。目标网关把上游地址指向 MimicAI 的 `/v1` 后，同一个测试任务就能按可重复的节奏测量网关表现。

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

首次启动时，API 会自动执行 `prisma migrate deploy`。PostgreSQL 数据保存在 `mimicai-postgres` volume 中。仓库自带的测试数据是只读素材，需要在控制台「测试数据」页安装后才会写入当前数据库。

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
| `MIMICAI_DEFAULT_TTFT_MS` | `800` | 未指定时延配置时的默认 TTFT |
| `MIMICAI_DEFAULT_TPS` | `40` | 未指定时延配置时的默认 TPS |
| `MIMICAI_ON_MISS` | `error` | 未命中 cassette 时返回 `404` 或使用最相似条目 `nearest` |
| `MIMICAI_MATCH_THRESHOLD` | `0.35` | 内容匹配最低相似度 |
| `MIMICAI_REQUEST_RETENTION_HOURS` | `72` | 请求观测数据的保留时长 |
| `MIMICAI_DATA_DIR` | 镜像内 `/app/data` | 内置 catalog 与 cassette 目录 |
| `MIMICAI_OFFICIAL_DATASET_URL` | 空 | 官方测试数据 catalog URL |

设置 `MIMICAI_ADMIN_TOKEN` 后，回放数据面 `/v1/*`、`/nop*` 和健康检查仍然公开，其余管理接口需要：

```text
Authorization: Bearer <MIMICAI_ADMIN_TOKEN>
```

当前控制台还没有内置管理 token 输入框。直接使用浏览器控制台时，应让 `MIMICAI_ADMIN_TOKEN` 留空并把端口限制在可信网络；设置 token 后，需要由外层反向代理为控制台的 `/api/*` 请求注入 Authorization，或仅通过带 token 的 API 客户端操作。

## 控制台

控制台包含五个页面：

- **请求观测** `/observations`：查看经过 MimicAI 的回放请求、命中的 cassette、TTFT、TPS、usage、状态和错误。
- **测试任务** `/tasks`：创建手动、一次性或 cron 任务，配置目标网关、模型、测试数据、时延 profile、并发、预热、超时和 nop 基线。
- **测试报告** `/reports`：查看 TTFT、总耗时、TPS、错误率和网关增量，并展开单次采样分布。
- **测试数据** `/datasets`：安装内置数据集、上传自定义 cassette，或刷新并安装官方 catalog 中的数据集。
- **时延配置** `/profiles`：维护可复用的 TTFT、TPS 及抖动比例，供回放请求和测试任务引用。

## 测试数据

仓库内置数据位于：

```text
data/catalog.json
data/cassettes/*.json
```

控制台和 API 支持三种来源：

1. **内置数据**：从 `MIMICAI_DATA_DIR` 读取 catalog 和 cassette 文件。
2. **用户上传**：上传完整的 cassette 对象或 entry 数组，安装后的数据写入 PostgreSQL。
3. **官方数据**：设置 `MIMICAI_OFFICIAL_DATASET_URL`，刷新 catalog 后按其中的 `file` 相对 URL 拉取。

例如指向本仓库主分支：

```bash
MIMICAI_OFFICIAL_DATASET_URL=https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/catalog.json
```

catalog 格式与 [`data/catalog.json`](data/catalog.json) 一致。`file` 可以是相对 catalog URL 的路径，也可以是完整 URL。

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
      "timing": { "ttftMs": 420, "totalMs": 620 }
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
- 生成阶段时长按 `outputTokens / tps * 1000` 计算。缺少 usage 时，会根据响应正文估算输出 token 数。
- `timing` 是原始录制的可选项；当请求未指定 profile 或覆盖参数时，会优先使用录制中的 TTFT。

### 回放请求覆盖

回放接口支持请求头和查询参数两种写法：

| 含义 | 请求头 | 查询参数 |
| --- | --- | --- |
| 指定 cassette | `x-mimicai-cassette` | `cassette` |
| 指定 entry | `x-mimicai-entry` | `entry` |
| 指定时延 profile | `x-mimicai-profile` | `profile` |
| 本次 TTFT，毫秒 | `x-mimicai-ttft-ms` | `ttft_ms` |
| 本次 TPS | `x-mimicai-tps` | `tps` |
| 会话顺序回放 | `x-mimicai-session` | `session` |

会话 ID 也支持 `x-session-id`、`x-conversation-id`，以及请求体中的 `session_id`、`conversation_id`、`metadata.session_id`、`metadata.conversation_id`。

示例：安装内置数据 `openai-chat-demo` 后，按固定 `500ms` TTFT、`50 TPS` 流式回放。

```bash
curl -N "http://localhost:8451/v1/chat/completions?cassette=openai-chat-demo&ttft_ms=500&tps=50" \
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

其他 `/v1/*` 路径也可以作为回放数据面接收请求，但流式合成会优先使用上述协议格式。

响应头会带出本次使用的 cassette、entry 和节奏参数：

```text
x-mimicai-cassette
x-mimicai-entry
x-mimicai-request-id
x-mimicai-ttft-ms
x-mimicai-tps
x-mimicai-output-tokens
```

## 网关测试

目标网关需要把上游 base URL 指向 MimicAI，例如同一个 Compose 网络中的 `http://mimicai:8451`，或在宿主机上访问 `http://host.docker.internal:8451`。测试任务中的 `targetBaseUrl` 填写目标网关地址，而不是 MimicAI 地址。

测试任务支持：

- 请求路径、模型、prompt、可选 cassette 和 timing profile
- 并发数、总请求数、预热请求、超时
- `apiKey`：发送给目标网关的 Bearer token，不是 MimicAI 的管理 token
- 手动、一次性和 cron 调度；cron 由服务端调度器持续检查
- 发压前的 nop 基线探测

为了让 MimicAI 应用任务指定的时延配置，目标网关应保留 `x-mimicai-profile` 请求头。如果网关会删除或改写它，应改用 MimicAI 的默认时延或网关自身配置，并使任务里的 `expectedTtftMs` / `expectedTps` 与实际值一致。

### nop 延迟基线

MimicAI 提供不写库、不排队的空接口：

```text
GET|POST /nop
GET|POST /v1/nop
GET|POST /nop/ping
```

- `/nop` 与 `/v1/nop` 返回 `204`。
- `/nop/ping` 返回极简 JSON，适合只能消费 JSON 的网关。
- 所有 nop 接口都返回 `x-mimicai-nop: 1`。

任务开始前，压测器会向目标网关的 `nopPath` 连续发起 `baselineRequests` 次 GET 请求。默认 `nopPath` 是 `/nop`；如果目标网关只转发 `/v1/*`，请把任务的 `nopPath` 改为 `/v1/nop`，或让网关将 `/nop` 转发到 MimicAI。

报告中的基线计算为：

```text
baselineP50Ms
baselineP95Ms
baselineErrorRate
overheadP50Ms        = TTFT P50 - expectedTtftMs
overheadP95Ms        = TTFT P95 - expectedTtftMs
gatewayOverheadP50Ms = TTFT P50 - expectedTtftMs - baselineP50Ms
gatewayOverheadP95Ms = TTFT P95 - expectedTtftMs - baselineP95Ms
```

`gatewayOverhead*` 扣除了网关到 MimicAI 的空请求往返开销，更接近网关自身在真实请求链路上的增量延迟。预热请求不进入报告统计。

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

# 时延配置
/timing/profile/list
/timing/profile/upsert
/timing/profile/delete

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
```

其他公开入口：

```text
GET  /health
GET  /v1
GET|POST /v1/*
GET|POST /nop
GET|POST /v1/nop
GET|POST /nop/ping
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

## CI 与发布

工作流位于 `.github/workflows`：

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci.yml` | push / PR 到 `main` | 构建工作区、lint、服务端 PostgreSQL 测试与 migration 校验 |
| `test-build-image.yml` | push / PR 到 `main` | 构建统一生产镜像并校验 API 产物、控制台产物和 Nginx 配置 |
| `release-image.yml` | GitHub Release published | 构建并推送 `linux/amd64`、`linux/arm64` GHCR 镜像和版本标签 |

发布版本 tag 使用 `vX.Y.Z`，例如 `v0.1.0`。正式 Release 会生成 `0.1.0`、`0.1`、`0`、`sha-*` 和稳定版本的 `latest` 标签；预发布版本不会更新 `latest`。

发布工作流只负责构建和发布镜像，不自动部署到任何环境。

## 仓库结构

```text
packages/server    Fastify + @taicode/common-server + Prisma
packages/console   Vite + React + @taicode/common-web
docker/            容器入口、Nginx 与 Supervisord 配置
data/              内置 catalog 与 cassette 测试数据
vendor/            预发布的 Taicode common 包
.github/workflows  CI、镜像校验与发布工作流
```
