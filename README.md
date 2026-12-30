# MimicAI

简体中文 | [English](README.en.md)

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Build Docker Image](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI 是开源的 AI 网关端到端性能测试平台。它同时提供稳定的模拟 AI 上游、主动发压执行器、实时监控和损耗测算报告，用来回答一个具体问题：**目标网关在真实协议链路上增加了多少延迟、完整请求耗时和速度损失。**

测试时，目标网关把上游指向 MimicAI，MimicAI 再主动向目标网关发送正式协议请求。请求经过目标网关到达可校准的模拟上游，并沿原路径返回，因此可以在不依赖真实模型服务的条件下测量网关损耗。

核心结果固定为四项：

- 目标网关延迟损失；
- 目标网关耗时损失；
- 生成速度损失；
- 吞吐速度损失。

延迟损失衡量首个内容到达前的额外成本，耗时损失衡量完整请求从发出到响应读取完成的额外成本。生成速度只按首内容之后的生成阶段耗时计算，吞吐速度按完整请求耗时计算输入与输出总量；非流式请求无法单独拆分生成阶段，因此不计算生成速度。网关发生协议转换并重写用量计数时，速度损失改以模拟计划固化的工作量单位按对应实测阶段折算，避免把 Token 计量口径差异误判为速度损失。MimicAI 自测基准、网关空任务损失和网关实际任务损失是延迟损失的测算拆分，用于解释延迟来自哪里。完整测量模型见 [`docs/positioning.md`](docs/positioning.md)，当前实现见 [`docs/architecture.md`](docs/architecture.md)。

数据库以原始观测和模拟计划为唯一事实源。任务列表、报告列表与实时监控复用带算法版本和分析版本标记的 `TestAnalysisSnapshot`、`MonitorAnalysisSnapshot` 与 `MonitorAnalysisBucketSnapshot`；监控桶只保存可合并聚合，不保存逐请求标识，支持增量复用，精确分位数与仪器归因仍由原始事实计算，快照可随时删除重建，不承担历史版本或任意条件查询。

## 界面预览

| 概览 | 实时监控详情 |
| --- | --- |
| ![MimicAI 概览](docs/screenshots/zh/overview.png) | ![MimicAI 实时监控详情](docs/screenshots/zh/monitor-detail.png) |

| 测试报告详情 | 测试任务 |
| --- | --- |
| ![MimicAI 测试报告详情](docs/screenshots/zh/report-detail.png) | ![MimicAI 测试任务](docs/screenshots/zh/tasks.png) |

![MimicAI 测试数据](docs/screenshots/zh/datasets.png)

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
docker compose up -d postgres
docker compose run --rm --entrypoint sh mimicai -lc \
  'cd /app/packages/server && node ./node_modules/prisma/build/index.js migrate deploy'
docker compose up -d --no-build
docker compose ps
curl -fsS http://localhost:8451/health
```

数据库迁移只在上述手动命令中执行；镜像入口、容器启动和发布工作流均不会自动迁移或升级数据库。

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
docker compose build mimicai
docker compose up -d postgres
docker compose run --rm --entrypoint sh mimicai -lc \
  'cd /app/packages/server && node ./node_modules/prisma/build/index.js migrate deploy'
docker compose up -d
docker compose ps
```

基础镜像不可达时可以在命令前覆盖：

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine \
POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:17-alpine \
docker compose build mimicai
```

### 升级、停止与数据

升级时修改 `.env` 中的 `MIMICAI_IMAGE`，然后执行：

```bash
docker compose pull mimicai
```

镜像拉取和容器启动不会自动执行数据库迁移。升级前必须先完整备份数据库，并按照目标版本提供的迁移 SQL 或命令显式迁移数据库、验证结构与数据正常，再启动新镜像：

```bash
docker compose up -d --no-build
docker compose ps
```

仓库以一份干净的初始化迁移作为正式版谱系的起点，不再保留 beta 阶段之间的迁移。应用代码、镜像入口和发布工作流不自动运行迁移；升级前需要先完整备份数据库，再手动执行并验证目标版本迁移，确认数据可用后再启动新镜像。正式版之间按时间顺序追加迁移，并保留正常升级路径。

```bash
docker compose down
```

上述命令只停止容器并保留数据。PostgreSQL 数据位于 `mimicai-postgres` volume，网关 API Key 加密密钥位于 `mimicai-state` volume；兼容增量升级时必须同时保留两者。只有确认要清空全部数据并重建当前基线结构时才执行 `docker compose down -v`。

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
- 数据库密码在首次安装时自动生成，升级时复用；网关凭据加密密钥在首次运行时写入状态卷；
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

### MimicAI 运行时

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | Compose / Helm 注入 | PostgreSQL 连接串；仅在连接外部数据库时手动配置 |
| `MIMICAI_OFFICIAL_DATASET_URL` | 本仓库 `data/index.json` | 官方数据索引地址；留空可关闭远端刷新 |
| `MIMICAI_PUBLIC_BASE_URL` | 空 | 目标网关访问 MimicAI 的公开根地址；留空时控制台按当前域名自动填充 |

### 网关凭据与访问边界

网关 API Key 使用 AES-256-GCM 加密后保存。管理接口只返回 `apiKeySet`，不会返回明文、密文或可逆内容。服务首次保存凭据时会在状态卷生成仅服务用户可读的 `/var/lib/mimicai/encryption.key`；本地开发使用 `.mimicai/encryption.key`。

MimicAI 不提供登录、多用户、角色或访问令牌体系，默认面向受信网络中的单实例部署。控制台、管理 API 与模拟上游通过同一入口提供访问；需要用网络隔离限制访问时，应由部署边界的外层反向代理或网关控制访问。

## 首次使用

1. 打开 `http://localhost:8451`。
2. 在「概览」确认 MimicAI 自身监控和测试链路状态。
3. 在「测试报告」查看或运行「MimicAI 内置自测」，确认端到端链路可用。
4. 在「测试数据」安装需要的官方数据集。
5. 在「网关」登记目标网关与协议入口。
6. 创建测试任务或实时监控，开始测量目标网关损耗。

控制台支持简体中文与 English，可在导航栏或侧栏的语言入口切换。语言会写入 URL 前缀（`/zh-CN/...` 或 `/en-US/...`），刷新或分享页面后会保持当前语言。

控制台主要页面：

| 页面 | 路由 | 用途 |
| --- | --- | --- |
| 概览 | `/overview` | 实时监控卡片、测试链路、接入状态、最近测试 |
| 实时监控 | `/monitors`、`/monitors/:monitorId` | 持续采样、趋势与最近样本 |
| 测试任务 | `/tasks` | 手动、单次、Cron 与 Turbo 任务 |
| 测试报告 | `/reports`、`/reports/:executionId` | 延迟/耗时/速度损失结论、请求证据与导出 |
| 网关 | `/gateways` | 网关、加密凭据与协议入口 |
| 测试数据 | `/datasets` | 官方数据安装、刷新、上传与版本管理 |
| 时延预设 | `/timing-presets` | 延迟、生成速度与抖动配置 |

## 接入目标网关

### 1. 把网关上游指向 MimicAI

| 目标网关运行位置 | MimicAI 上游地址 |
| --- | --- |
| 与 MimicAI 在同一 Compose 网络 | `http://mimicai:8080` |
| 位于宿主机或其他容器网络 | `http://host.docker.internal:<MIMICAI_PORT>` |

目标网关应尽量原样转发 `mimicai-task-id` 与 `mimicai-plan-id` 请求头。部分网关会重建请求或删除自定义请求头，因此 MimicAI 还会在请求消息列表最前面插入一条独立的用户消息，并只在其中写入同一组任务与计划标识：

- 请求头与用户消息标记是可并列携带的定位通道，任一通道完整保留即可认领计划；
- 多个通道同时出现时必须一致，只保留半个请求头、损坏的保留标记或互相冲突的控制信息都会返回 `INVALID_REQUEST_CONTROL`；
- 控制标记只负责定位任务和本次不可变计划，MimicAI 会在计算默认响应、usage 和报告前移除整条合成消息或其中的标记文本；
- `[[mimicai-control:` 是保留前缀，数据集与普通请求不应手工写入该前缀；
- 数据集、时延、生成速度、请求来源等配置全部保存在服务端；
- 完全不含控制通道和保留标记的普通请求，仍由对应协议适配器返回合法默认响应。

### 2. 登记网关和协议入口

在「网关」中分两步完成：

1. 创建网关：填写名称、可选说明与 API Key；
2. 完成配置：填写 MimicAI 上游地址、默认模型，以及该网关在各协议下的请求入口地址。

协议入口地址是被测网关自己的地址，例如 `http://gateway.example.com`。任务与实时监控只引用已登记入口，不临时接受任意目标地址。

### 3. 创建任务或实时监控

- **实时监控**是日常主入口：按固定间隔持续采样，观察最近一段时间内的延迟损失、耗时损失与速度损失漂移；
- **测试任务**用于固定请求数的验证、回归与 Turbo 阶梯压测；
- **MimicAI 内置自测**用于确认部署、协议、执行、观测、报告与损耗测算链路正常。

当前内置协议：

| 协议 | MimicAI 数据面路径 |
| --- | --- |
| `openai-chat-completions` | `/v1/chat/completions` |
| `openai-responses` | `/v1/responses` |
| `anthropic-messages` | `/v1/messages` |
| `google-gemini` | `/v1beta/models/*` |

未选择测试数据时，任务与监控会按当前协议构造通用 Prompt 请求；既没有控制通道也没有保留标记的接入探活请求，也会由当前协议适配器生成合法默认响应。

## 任务、Turbo 与实时监控

任务和监控共享执行器、协议适配器、模拟计划、批前探测和损耗测算核心，只在调度与统计范围上不同。

| 维度 | 测试任务 | 实时监控 |
| --- | --- | --- |
| 流量形态 | 固定并发或 Turbo 阶梯并发 | 固定间隔单请求 |
| 生命周期 | 每次运行生成一份报告 | 启用后持续采样 |
| 统计范围 | 单次运行 | 最近指定天数滚动窗口 |
| 触发方式 | 手动、单次或 Cron | 自动网格，也支持立即采样 |

任务每次运行、监控首次启用或采样间隔变化时先执行启动预检。启动预检默认 `3` 组、最多 `8` 组并发推进，只验证链路，不进入损耗公式；实时监控只保留当前周期内不超过配置数量的启动预检组，降低配置时会裁剪多余旧组。服务进程重启沿用持久化调度相位和当前启用周期的启动预检结果。每个正式请求批次发送前，MimicAI 先并发执行两条同协议探测：

1. 经目标网关空任务探测；
2. 直连 MimicAI 的自测探测。

两条探测完成后再发送本批正式请求，本批共享这组当下基线，探测不占用正式请求并发额度。至少需要 3 条完整对照的正式请求，才会形成有效损耗结论。

Turbo 模式从起始并发开始逐级翻倍，最大并发 `200`，且不超过每级请求数。每级以吞吐速度 P50 为主判据，缺少吞吐速度时回退到请求吞吐；出现请求失败、连续两级指标下降或达到并发上限时停止。每个 Turbo 批次都有独立批前双探测。

实时监控详情支持当天、7 天、30 天和 90 天窗口，样本固定保留 90 天。样本证据区与测试报告的请求证据共用同一套服务端筛选、排序和分页能力，默认每页 20 条；监控详情接口不再携带固定 20 条预览，历史样本也不会一次性铺开。

目标网关可用性只统计模拟环境健康且请求已经发出的样本。MimicAI 临时不可用、热重启、测量无效、未发出、中断或无法判定的请求会保留证据并标记为「已排除」，不会计入目标网关成功率；每个样本的具体归属可在请求证据中查看。

## 测试数据、响应样本与模拟计划

### 官方数据仓库

默认索引：

```text
https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json
```

当前索引版本为 `2026.12.19`，`schemaVersion` 为 `1`，包含 32 个数据集：

- 4 种协议各 1 个基础样例；
- 4 种协议各 7 个标准负载场景：`tiny`、`prompt-32k`、`output-1k`、`balanced`、`heavy`、`agent-cache`、`agent-heavy`；标准矩阵版本为 `1.1.0`，除 `tiny` 外每项包含 2–3 条变体。

内置时延预设采用贴近本地网关观测的三档基准：

| 预设 | 模拟基准延迟 | 生成速度 |
| --- | --- | --- |
| `fast` | `3 s` | `300 tokens/s` |
| `balanced` | `10 s` | `150 tokens/s` |
| `slow` | `20 s` | `50 tokens/s` |

支持内置安装、官方索引刷新和用户上传。所有导入内容都会形成不可变的 `DatasetRevision`。同一个版本承担两种相互独立的用途：

- **请求数据集**：只控制客户端发往目标网关的请求体，协议必须与所选网关入口协议一致；
- **响应样本**：保存一条具体响应及其声明协议，任务可以显式绑定它来回放固定响应体；样本协议可以与请求协议不同，用于验证目标网关的协议转换。

任务和监控引用确定的不可变版本或响应样本，不引用“最新数据”。

仓库维护命令：

```bash
node scripts/generate-official-datasets.mjs
pnpm run data:build
pnpm run data:check
```

数据格式与校验规则见 [`data/README.md`](data/README.md)。

### 请求、响应与协议转换

任务与监控不会把请求数据集、响应样本、时延、抖动或生成速度塞进请求。执行器会先把本次选择固化进不可变 `SimulationPlan`，再同时通过请求头和用户消息标记定位该计划：

| 通道 | 位置 | 含义 |
| --- | --- | --- |
| 请求头 | `mimicai-task-id`、`mimicai-plan-id` | 首选通道，语义最干净 |
| 独立用户消息 | 请求消息列表最前方的保留标记消息 | 兼容删除自定义请求头或转换协议的网关 |

响应来源有两种：

- **自动生成**：MimicAI 按目标网关实际转发到入站路由的协议生成合法响应，因此网关把 Chat Completions 转成 Responses 或 Messages 后仍可正确执行；
- **指定响应样本**：创建任务时校验样本响应体与样本声明协议一致；请求到达时再校验实际入站协议。二者不一致会返回 `RESPONSE_PROTOCOL_MISMATCH`，计划不消费，样本记为测量异常而不是目标网关不可用。

数据面分别记录请求协议、样本期望响应协议与实际响应协议。自动生成不绑定预期响应协议，目标网关对模型、路径、请求体或协议做合法转换不会阻断执行。事务性关联只校验任务 ID、计划 ID、完整性、有效期和一次性状态；指定样本额外绑定样本协议。损耗报告读取实际执行计划，不接受请求端覆盖。

执行器始终只按任务声明的客户端请求协议解析目标网关返回结果。MimicAI 上游实际观察到的协议只用于生成合法响应和记录执行计划，不会用来猜测或兼容目标网关的错误响应格式。

请求头中的两个 ID 必须成对出现；消息标记必须完整且包含同一组任务与计划 ID。任一完整通道都可以认领计划，残缺、损坏或通道间冲突统一返回 `INVALID_REQUEST_CONTROL`。查询参数和普通请求体字段不能覆盖请求数据集、响应样本、时延、抖动、生成速度或响应来源；合成控制标记也不承担这些配置。每个计划均为一次性凭证，重复使用、伪造、过期或任务不匹配都会失败。

每个协议适配器都提供自己的默认合法响应。完全不携带控制通道、也没有保留前缀的请求会使用服务端固定的快速响应策略生成临时计划并执行，因此目标网关自身的健康检查或无参数测试请求不会报错。该入口不接受请求端覆盖数据集、时延、抖动或生成速度，也不依赖数据库中的监控配置。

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
/dataset/response-sample/list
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
/test/task/execute/:taskId
/test/execution/query
/test/execution/get/:executionId
/test/execution/request/query/:executionId
/test/execution/request/get/:observationId
/test/execution/cancel/:executionId
/test/execution/export/:executionId

# 实时监控
/test/monitor/config/list
/test/monitor/analysis/list
/test/monitor/overview/list
/test/monitor/get/:monitorId
/test/monitor/sample/query/:monitorId
/test/monitor/sample/get/:observationId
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
pnpm --filter mimicai-service test:unit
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

`test:unit` 运行不依赖数据库的协议、执行器、测量、监控统计与架构边界测试；完整 `test` 使用独立的 PostgreSQL `_test` schema，并在开始前重置该测试库。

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

- [`README.en.md`](README.en.md)：English documentation；
- [`docs/positioning.md`](docs/positioning.md)：产品目标、测量模型与边界；
- [`docs/architecture.md`](docs/architecture.md)：当前系统架构、数据模型与控制台规范；
- [`docs/roadmap.md`](docs/roadmap.md)：尚未完成的工作；
- [`data/README.md`](data/README.md)：官方测试数据格式与更新流程。
