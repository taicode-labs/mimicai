# MimicAI

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Build Docker Image](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI 是开源的 AI 网关端到端性能测试平台。它同时提供稳定的模拟 AI 上游、主动发压执行器、实时监控和损耗测算报告，用来回答一个具体问题：**目标网关在真实协议链路上增加了多少延迟和速度损失。**

测试时，目标网关把上游指向 MimicAI，MimicAI 再主动向目标网关发送正式协议请求。请求经过目标网关到达可校准的模拟上游，并沿原路径返回，因此可以在不依赖真实模型服务的条件下测量网关损耗。

核心结果固定为三项：

- 目标网关延迟损失；
- 生成速度损失；
- 吞吐速度损失。

MimicAI 探测服务损失、网关空任务损失和网关额外载荷损失是延迟损失的测算拆分，用于解释延迟来自哪里。完整测量模型见 [`docs/positioning.md`](docs/positioning.md)，当前实现见 [`docs/architecture.md`](docs/architecture.md)。

## 快速开始

### 环境要求

- Docker Engine 24+ 与 Docker Compose v2；
- 建议至少 2 vCPU、2 GB 可用内存；
- 可访问 GitHub Container Registry、Docker Hub 与 PostgreSQL 镜像仓库；
- 默认只需暴露宿主机 `8451` 一个端口。

生产镜像只暴露 Nginx 的 `8080` 端口，容器内部统一处理控制台、管理 API、模拟上游和健康检查，不需要向外暴露多个端口。

### 使用已发布镜像

在部署目录中准备 Compose 与环境变量：

```bash
mkdir mimicai
cd mimicai
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/.env.example
cp .env.example .env
```

编辑 `.env`，至少修改 PostgreSQL 密码，并把 `MIMICAI_IMAGE` 换成要部署的 GitHub Release 版本：

```dotenv
MIMICAI_IMAGE=ghcr.io/taicode-labs/mimicai:<version>
POSTGRES_PASSWORD=replace-with-a-strong-password
MIMICAI_PORT=8451
```

启动并检查：

```bash
docker compose pull
docker compose up -d --no-build
docker compose ps
curl -fsS http://localhost:8451/health
```

如果 GHCR 提示未授权，先使用有 `read:packages` 权限的 GitHub token 登录：

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
```

### 从源码构建

```bash
git clone git@github.com:taicode-labs/mimicai.git
cd mimicai
cp .env.example .env
```

把 `.env` 中的镜像名改为本地标签：

```dotenv
MIMICAI_IMAGE=mimicai:local
```

然后构建启动：

```bash
docker compose up -d --build
docker compose ps
```

基础镜像不可达时可以在命令前覆盖：

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine \
POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:17-alpine \
docker compose up -d --build
```

### 升级、停止与数据

升级时修改 `.env` 中的 `MIMICAI_IMAGE`，然后执行：

```bash
docker compose pull mimicai
docker compose up -d --no-build
```

`RUN_MIGRATIONS=true` 时，新容器启动会自动执行 Prisma migration。

```bash
docker compose down
```

上述命令只停止容器并保留数据。PostgreSQL 数据位于 `mimicai-postgres` volume，网关 API Key 加密密钥位于 `mimicai-state` volume；升级或迁移时必须同时保留两者。只有确认要清空全部数据时才执行 `docker compose down -v`。

### 使用 Helm 部署到 Kubernetes

仓库提供 [`charts/mimicai`](charts/mimicai) Helm Chart，默认同时部署 MimicAI 和 PostgreSQL，并通过一个 Service/Ingress 暴露统一入口。

```bash
helm upgrade --install mimicai ./charts/mimicai \
  --namespace mimicai \
  --create-namespace \
  --set image.tag=<version> \
  --set ingress.hosts[0].host=mimicai.example.com
```

不启用 Ingress 时可使用端口转发：

```bash
kubectl -n mimicai port-forward svc/mimicai 8451:8080
curl -fsS http://localhost:8451/health
```

Chart 默认行为：

- MimicAI 固定单实例，避免实时监控调度器重复执行；
- PostgreSQL 与应用状态目录均使用持久卷；
- 数据库密码和网关凭据加密密钥在首次安装时自动生成，升级时复用；
- PVC 与自动生成的 Secret 带有保留策略，`helm uninstall` 不会删除数据；
- 不使用内置 PostgreSQL 时，可关闭 `postgresql.enabled` 并配置 `postgresql.external.databaseUrl`。

完整参数见 [`charts/mimicai/README.md`](charts/mimicai/README.md)。

## 统一入口

| 地址 | 用途 |
| --- | --- |
| `http://localhost:8451/` | 控制台 |
| `http://localhost:8451/api/*` | 管理 API；Nginx 转发时去掉 `/api` 前缀 |
| `http://localhost:8451/v1*` | OpenAI、Anthropic 模拟上游入口 |
| `http://localhost:8451/v1beta*` | Google Gemini 模拟上游入口 |
| `http://localhost:8451/health` | 容器与进程健康检查 |

## 运行配置

### Compose 与容器

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MIMICAI_IMAGE` | `mimicai:local` | Compose 使用的 MimicAI 镜像 |
| `MIMICAI_PORT` | `8451` | 宿主机对外端口 |
| `POSTGRES_PASSWORD` | `password` | PostgreSQL 密码 |
| `POSTGRES_DB` | `mimicai` | PostgreSQL 数据库名 |
| `POSTGRES_IMAGE` | `postgres:17-alpine` | PostgreSQL 镜像 |
| `NODE_IMAGE` | `node:22-alpine` | 镜像构建基础镜像 |
| `NPM_REGISTRY` | `https://registry.npmjs.org` | 构建时 npm registry |
| `RUN_MIGRATIONS` | `true` | 启动时是否执行 Prisma migration |

### MimicAI 运行时

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | Compose 注入 | PostgreSQL 连接串 |
| `LOG_LEVEL` | `info` | Fastify 日志级别 |
| `MIMICAI_ADMIN_TOKEN` | 空 | 管理 API 可选 Bearer token；留空表示不校验 |
| `MIMICAI_DEFAULT_LATENCY_MILLISECONDS` | `800` | 未指定时延预设时的默认延迟 |
| `MIMICAI_DEFAULT_GENERATION_SPEED` | `40` | 未指定时延预设时的默认生成速度 |
| `MIMICAI_ON_MISS` | `error` | 数据集未命中时返回 `404` 或最近条目 `nearest` |
| `MIMICAI_MATCH_THRESHOLD` | `0.35` | 数据集内容匹配最低相似度 |
| `MIMICAI_MONITOR_RETENTION_DAYS` | `90` | 实时监控样本保留天数与可查窗口上限 |
| `MIMICAI_DATA_DIR` | 镜像内 `/app/data` | 内置数据仓库目录 |
| `MIMICAI_OFFICIAL_DATASET_URL` | 本仓库 `data/index.json` | 官方数据索引地址；留空可关闭远端刷新 |
| `MIMICAI_STATE_DIR` | 本地 `.mimicai`，镜像内 `/var/lib/mimicai` | 自动生成加密密钥的持久化目录 |
| `MIMICAI_ENCRYPTION_KEY` | 空 | 可选 32 字节密钥，支持 64 位十六进制或 base64url |
| `MIMICAI_OBSERVATION_QUEUE_CAPACITY` | `10000` | 观测事实异步写入队列容量 |
| `MIMICAI_OBSERVATION_BATCH_SIZE` | `100` | 每批写入的最大观测数 |
| `MIMICAI_OBSERVATION_FLUSH_INTERVAL_MILLISECONDS` | `50` | 观测队列定时刷新间隔 |
| `MIMICAI_INSTRUMENT_SAMPLE_INTERVAL_MILLISECONDS` | `1000` | 仪器健康采样间隔 |
| `MIMICAI_INSTRUMENT_ROLE` | `combined` | 当前实例的仪器角色标识 |

### 网关凭据与访问边界

网关 API Key 使用 AES-256-GCM 加密后保存。管理接口只返回 `apiKeySet`，不会返回明文、密文或可逆内容。未设置 `MIMICAI_ENCRYPTION_KEY` 时，服务会在 `MIMICAI_STATE_DIR/encryption.key` 生成仅服务用户可读的密钥文件。

MimicAI 不提供登录、多用户或角色体系，默认面向受信网络中的单实例部署。设置 `MIMICAI_ADMIN_TOKEN` 后，管理 API 需要：

```text
Authorization: Bearer <MIMICAI_ADMIN_TOKEN>
```

模拟上游 `/v1/*`、`/v1beta/*` 与健康检查保持公开，供目标网关访问。控制台不内置 token 输入框；启用 token 后应通过外层反向代理注入请求头，或直接使用 API 客户端。

## 首次使用

1. 打开 `http://localhost:8451`。
2. 在「概览」确认 MimicAI 自身监控和测试链路状态。
3. 在「测试报告」查看或运行「MimicAI 内置自测」，确认端到端链路可用。
4. 在「测试数据」安装需要的官方数据集。
5. 在「网关」登记目标网关与协议入口。
6. 创建测试任务或实时监控，开始测量目标网关损耗。

控制台主要页面：

| 页面 | 路由 | 用途 |
| --- | --- | --- |
| 概览 | `/overview` | 实时监控卡片、测试链路、接入状态、最近测试 |
| 实时监控 | `/monitors`、`/monitors/:monitorId` | 持续采样、趋势与最近样本 |
| 测试任务 | `/tasks` | 手动、单次、Cron 与 Turbo 任务 |
| 测试报告 | `/reports`、`/reports/:runId` | 延迟/速度损失结论、请求证据与导出 |
| 网关 | `/gateways` | 网关、加密凭据与协议入口 |
| 测试数据 | `/datasets` | 官方数据安装、刷新、上传与版本管理 |
| 时延预设 | `/timing-presets` | 延迟、生成速度与抖动配置 |

## 接入目标网关

### 1. 把网关上游指向 MimicAI

| 目标网关运行位置 | MimicAI 上游地址 |
| --- | --- |
| 与 MimicAI 在同一 Compose 网络 | `http://mimicai:8080` |
| 位于宿主机或其他容器网络 | `http://host.docker.internal:<MIMICAI_PORT>` |

目标网关应保留 `x-mimicai-dataset`、`x-mimicai-dataset-revision-id`、`x-mimicai-timing-preset`、`x-mimicai-plan-id`、`x-mimicai-synthetic` 与 `x-mimicai-empty-task` 等 MimicAI 控制头。

### 2. 登记网关和协议入口

在「网关」中分两步完成：

1. 创建网关：填写名称、可选说明与 API Key；
2. 完成配置：填写 MimicAI 上游地址、默认模型，以及该网关在各协议下的请求入口地址。

协议入口地址是被测网关自己的地址，例如 `http://gateway.example.com`。任务与实时监控只引用已登记入口，不临时接受任意目标地址。

### 3. 创建任务或实时监控

- **实时监控**是日常主入口：按固定间隔持续采样，观察最近一段时间内的延迟损失与速度损失漂移；
- **测试任务**用于固定请求数的验证、回归与 Turbo 阶梯压测；
- **MimicAI 内置自测**用于确认部署、协议、执行、观测、报告与损耗测算链路正常。

当前内置协议：

| 协议 | MimicAI 数据面路径 |
| --- | --- |
| `openai-chat-completions` | `/v1/chat/completions` |
| `openai-responses` | `/v1/responses` |
| `anthropic-messages` | `/v1/messages` |
| `google-gemini` | `/v1beta/models/*` |

未选择测试数据时，任务与监控会按当前协议构造通用 Prompt 请求，并携带 `x-mimicai-synthetic: 1` 让 MimicAI 返回协议合法响应。

## 任务、Turbo 与实时监控

任务和监控共享执行器、协议适配器、模拟计划、批前探测和损耗测算核心，只在调度与统计范围上不同。

| 维度 | 测试任务 | 实时监控 |
| --- | --- | --- |
| 流量形态 | 固定并发或 Turbo 阶梯并发 | 固定间隔单请求 |
| 生命周期 | 每次运行生成一份报告 | 启用后持续采样 |
| 统计范围 | 单次运行 | 最近指定天数滚动窗口 |
| 触发方式 | 手动、单次或 Cron | 自动网格，也支持立即采样 |

每次运行或监控启动周期先执行启动预检。启动预检默认 `100` 组、最多 `8` 组并发推进，只验证链路，不进入损耗公式。每个正式请求批次发送前，MimicAI 先并发执行两条同协议探测：

1. 经目标网关空任务探测；
2. 直连 MimicAI 的自测探测。

两条探测完成后再发送本批正式请求，本批共享这组当下基线，探测不占用正式请求并发额度。至少需要 3 条完整对照的正式请求，才会形成有效损耗结论。

Turbo 模式从起始并发开始逐级翻倍，最大并发 `200`，且不超过每级请求数。每级以吞吐速度 P50 为主判据，缺少吞吐速度时回退到请求吞吐；出现请求失败、连续两级指标下降或达到并发上限时停止。每个 Turbo 批次都有独立批前双探测。

实时监控详情支持当天、7 天、30 天和 90 天窗口，可查询上限受 `MIMICAI_MONITOR_RETENTION_DAYS` 限制。最近样本区只展示最近 20 条正式样本，避免把长期历史一次性铺开。

## 测试数据与回放

### 官方数据仓库

默认索引：

```text
https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json
```

当前索引版本为 `2026.12.15`，`schemaVersion` 为 `1`，包含 32 个数据集：

- 4 种协议各 1 个基础样例；
- 4 种协议各 7 个标准负载场景：`tiny`、`prompt-32k`、`output-1k`、`balanced`、`heavy`、`agent-cache`、`agent-heavy`。

支持内置安装、官方索引刷新和用户上传。所有导入内容都会形成不可变的 `DatasetRevision`；任务和监控引用确定版本，不引用“最新数据”。

仓库维护命令：

```bash
node scripts/generate-official-datasets.mjs
pnpm run data:build
pnpm run data:check
```

数据格式与校验规则见 [`data/README.md`](data/README.md)。

### 回放控制

| 含义 | 请求头 | 查询参数 |
| --- | --- | --- |
| 指定数据集 | `x-mimicai-dataset` | `dataset_name` |
| 指定不可变版本 | `x-mimicai-dataset-revision-id` | `dataset_revision_id` |
| 指定条目 | `x-mimicai-entry-id` | `entry_id` |
| 限定协议 | `x-mimicai-protocol` | `protocol` |
| 指定时延预设 | `x-mimicai-timing-preset` | `timing_preset` |
| 本次延迟（毫秒） | `x-mimicai-latency-milliseconds` | `latency_milliseconds` |
| 延迟抖动比例 | `x-mimicai-latency-jitter` | `latency_jitter` |
| 本次生成速度 | `x-mimicai-generation-speed` | `generation_speed` |
| 生成速度抖动比例 | `x-mimicai-generation-speed-jitter` | `generation_speed_jitter` |
| 会话顺序回放 | `x-mimicai-session` | `session_id` |
| 通用 Prompt 合成 | `x-mimicai-synthetic` | - |
| 最小合法空任务响应 | `x-mimicai-empty-task` | - |

任务与监控会把本次选择及抖动采样固化成不可变 `SimulationPlan`，再通过 `x-mimicai-plan-id` 关联到数据面。损耗报告读取实际执行计划，不读取任务配置中的期望值，也不把请求头覆盖值当作测算事实来源。

直接调用模拟上游示例：

```bash
curl -N "http://localhost:8451/v1/chat/completions?dataset_name=openai-chat-completions-demo&latency_milliseconds=500&generation_speed=50" \
  -H 'content-type: application/json' \
  -d '{
    "model": "mimicai-demo",
    "stream": true,
    "messages": [{ "role": "user", "content": "用一句话介绍 MimicAI。" }]
  }'
```

## API

除公开系统接口和模拟数据面外，管理接口均为 `POST`。路径参数使用 `:id` 表示。

```text
# 测试数据与不可变版本
/dataset/list
/dataset/source/get
/dataset/refresh
/dataset/install/:datasetId
/dataset/upload
/dataset/delete/:datasetName
/dataset/revision/list
/dataset/revision/stats/get
/dataset/revision/import
/dataset/revision/get/:datasetRevisionId
/dataset/revision/entry/query/:datasetRevisionId
/dataset/revision/entry/get/:entryId

# 时延预设
/timing/preset/list
/timing/preset/upsert/:timingPresetName
/timing/preset/delete/:timingPresetName

# 网关与协议
/gateway/list
/gateway/create
/gateway/update/:gatewayId
/gateway/delete/:gatewayId
/gateway/test
/protocol/list

# 测试任务与报告
/test/task/list
/test/task/create
/test/task/update/:taskId
/test/task/delete/:taskId
/test/task/run/:taskId
/test/run/query
/test/run/get/:runId
/test/run/request/query/:runId
/test/run/request/get/:observationId
/test/run/cancel/:runId
/test/run/export/:runId

# 实时监控
/test/monitor/list
/test/monitor/get/:monitorId
/test/monitor/create
/test/monitor/update/:monitorId
/test/monitor/delete/:monitorId
/test/monitor/sample/:monitorId
```

公开入口：

```text
GET       /health
GET       /system/openapi
GET       /system/health
GET       /system/info
GET       /v1
GET       /v1beta
GET|POST  /v1/*
GET|POST  /v1beta/*
```

运行时 OpenAPI 可通过 `GET /system/openapi` 获取。

## 本地开发

推荐 Node.js 22、pnpm 12.14 与 PostgreSQL 17。项目直接使用 npm 上发布的 `@taicode/common-server`、`@taicode/common-web` 与 `@taicode/common-base`，不在仓库内保存依赖副本。

```bash
pnpm install
cp packages/server/.env.example packages/server/.env.local
pnpm --filter mimicai-service run deploy
pnpm dev
```

默认本地端口：

- API：`8451`
- 控制台：`8452`

Vite 开发服务器将 `/api/*` 代理到 `VITE_API_BASE_URL` 并去掉 `/api` 前缀。

常用验证：

```bash
pnpm --filter mimicai-service lint
pnpm --filter mimicai-service test
pnpm --filter mimicai-service build
pnpm --filter @taicode/mimicai-console lint
pnpm --filter @taicode/mimicai-console build
pnpm run data:check
pnpm lint
pnpm test
pnpm build
docker compose config --quiet
```

服务端测试使用独立的 PostgreSQL `_test` schema。

## CI 与发布

工作流位于 `.github/workflows`，全部使用 GitHub 官方托管 runner：

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci.yml` | push / PR 到 `main` | 构建、数据索引校验、lint、migration 与服务端测试 |
| `test-build-image.yml` | push / PR 到 `main` | 构建生产镜像并验证 API、控制台与 Nginx 产物 |
| `release-image.yml` | GitHub Release published / 手动触发 | 构建并推送 `linux/amd64`、`linux/arm64` GHCR 镜像 |

发布使用 GitHub Release 标签 `vX.Y.Z` 或手动输入带版本的标签；工作流会校验版本并生成对应镜像标签。发布流程只推送镜像，不自动部署到运行环境。

## 仓库结构

```text
packages/server       Fastify + @taicode/common-server + Prisma
packages/console      Vite + React + @taicode/common-web
docker/               入口脚本、Nginx 与 Supervisord
data/                 官方测试数据仓库与索引
docs/                 产品定位、架构与路线图
scripts/              官方数据生成与索引校验
.github/workflows     CI、镜像校验与发布工作流
charts/mimicai        Kubernetes Helm Chart
Dockerfile            多阶段统一生产镜像
docker-compose.yml    本地与自托管运行编排
```

## 文档

- [`docs/positioning.md`](docs/positioning.md)：产品目标、测量模型与边界；
- [`docs/architecture.md`](docs/architecture.md)：当前系统架构、数据模型与控制台规范；
- [`docs/roadmap.md`](docs/roadmap.md)：尚未完成的工作；
- [`data/README.md`](data/README.md)：官方测试数据格式与更新流程。
