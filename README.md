# MimicAI

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Build Docker Image](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI 是开源的 AI 网关端到端性能测试平台，同时提供可校准的模拟 AI 上游和完整的测试闭环。

它把目标网关的上游指向 MimicAI，再由 MimicAI 主动向目标网关发送真实协议请求。请求经过目标网关到达模拟 AI 上游，并沿原路径返回，从而在可控的上游基准下测量目标网关自身引入的两类核心损失：延迟损失，以及分为生成速度损失和吞吐速度损失的速度损失。

完整的项目目的、损耗测算模型和端到端测试闭环见 [`docs/positioning.md`](docs/positioning.md)。

## 项目定位

真实 AI 供应商的排队、冷启动、模型负载和网络抖动不可控。直接调用真实模型做端到端测试时，只能看到总延迟，无法判断其中多少来自模型供应商，多少是网关额外引入的。传统的独立空接口探测又会绕过正式协议的鉴权、路由、解析和流式转发，不能代表网关的真实行为。

MimicAI 把原本无法拆分的总耗时问题转化为可重复的差额测量：

```text
每个正式请求批次发送前，都会并发发送两个同协议、同模型、同流式设置的探测请求，本批正式请求共享本次探测基线：

1. 经目标网关空任务探测：经过目标网关，再到达 MimicAI；
2. MimicAI 自测探测：由执行器直连 MimicAI，不经目标网关；
3. 随后按配置并发发送本批正式请求。

mimicaiServiceLatencyMilliseconds =
  directMimicAIProbeDurationMilliseconds
gatewayEmptyLatencyMilliseconds =
  gatewayProbeDurationMilliseconds
  - directMimicAIProbeDurationMilliseconds
gatewayPayloadLatencyMilliseconds =
  observedLatencyMilliseconds
  - plannedLatencyMilliseconds
  - gatewayProbeDurationMilliseconds
gatewayLatencyMilliseconds =
  gatewayEmptyLatencyMilliseconds
  + gatewayPayloadLatencyMilliseconds
generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed
throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed
```

目标网关的对外核心结果分为两大类、三项指标：

1. **延迟损失**：`gatewayLatencyMilliseconds`；
2. **生成速度损失**：`generationSpeedLoss`；
3. **吞吐速度损失**：`throughputSpeedLoss`。

MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失是目标网关延迟损失的测算依据和拆分诊断，不替代上述核心结果。生成速度损失与吞吐速度损失采用不同口径，分别保留，不合并成一个复合速度值。

MimicAI 同时承担三个角色：

- **稳定的模拟 AI 上游**：按照正式协议响应请求，根据测试数据中的 usage 和时延预设控制延迟、生成速度与吞吐速度，不调用真实 AI 服务。
- **端到端测试执行器**：通过测试任务或实时监控向目标网关发起请求，让流量真实经过网关后再回到模拟上游。
- **测量与损耗测算平台**：记录逐请求结果、流式到达和批前探测，实时展示原始数据，并使用实际执行的不可变模拟计划计算带符号的目标网关延迟损失、生成速度损失和吞吐速度损失、95% 置信区间与有效性。

经目标网关空任务探测复用该网关的正式协议接口，MimicAI 自测探测直接访问同协议接口；两者都只通过 `x-mimicai-empty-task: 1` 要求 MimicAI 尽快返回协议合法的最小响应，因此不会引入网关不一定支持的空接口。测试任务负责有限次数的回归和 Turbo 阶梯压测，实时监控按均匀时间网格持续采样，两者共享同一套协议、执行、测量与损耗测算内核。

损耗测算不会用 `max(0, ...)` 截断测量噪声。负延迟或负速度损失会原样保留；样本不足、计划关联失败或实验上下文不匹配时，结果标记为无效，并给出明确原因。

MimicAI 不评价模型回答质量，也不代理真实模型流量。它聚焦于 AI 网关的协议转发，并围绕目标网关的延迟损失、生成速度损失和吞吐速度损失评估稳定性与容量边界，再通过网关、测试数据、时延预设、测试任务、实时报告和持续监控形成完整闭环。

## 核心能力

- **可编排的 AI 上游回放**：支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 与 Google Gemini，按不可变测试数据版本匹配请求并回放响应；不选择测试数据时也可通过通用 Prompt 合成该协议的合法响应。
- **网关性能测试**：通过手动、单次或 Cron 定时任务向已有目标网关发送固定数量的并发请求；支持 Turbo 阶梯并发模式，逐级加压并以吞吐 P50 连续两级下降、失败或并发上限作为停止条件，以定位网关最大稳定负载；逐请求记录并实时生成报告。
- **实时监控**：按均匀时间网格持续发送单请求，滚动统计最近 `n` 天的成功率、带符号目标网关延迟损失、生成速度损失、吞吐速度损失、置信区间与有效性。
- **可扩展的协议架构**：协议行为集中在 `ProtocolAdapter` 代码注册表中，新协议通过代码注册横向扩展，不通过无代码配置新增。
- **官方测试数据仓库**：仓库内置索引、SemVer 版本目录、SHA-256 校验与按协议分类的 32 个测试数据集，支持内置安装、官方刷新和用户上传。
- **Docker 优先交付**：一个统一生产镜像同时提供管理 API、回放数据面与控制台静态文件，配合 PostgreSQL 运行。

技术架构、数据库演进、任务与监控语义以及需求追踪矩阵见 [`docs/architecture.md`](docs/architecture.md)。

## 端到端工作方式

```text
MimicAI 测试执行器
        |
        | 正式协议请求
        v
目标 AI 网关
        |
        | 上游转发
        v
MimicAI 模拟 AI 上游
        |
        | 合法响应与受控节奏
        v
目标 AI 网关
        |
        | 响应返回
        v
MimicAI 测试执行器
        |
        v
逐请求事实 / 批前对照探测 / 实时报告 / 滚动监控
```

目标网关把上游 base URL 指向 MimicAI，测试任务里的「目标网关」填写被测网关自己的入口地址。正式请求支持以下三种路径：

```text
正式协议路径 + x-mimicai-dataset --------> 回放测试数据集
正式协议路径 + x-mimicai-synthetic: 1 ---> 协议合成响应
同协议路径   + x-mimicai-empty-task: 1 --> 最小合法响应
```

探测不增加单独空接口。MimicAI 复用当前协议的标准路径、模型、鉴权方式与流式设置，通过 `x-mimicai-empty-task: 1` 识别探测请求并立即返回最小合法响应。每批正式请求发送前，会先并发执行经目标网关空任务探测与 MimicAI 自测探测，本批正式请求共享这组当下基线。

## 安装与使用

### 环境要求

- Docker Engine 24+ 与 Docker Compose v2；
- 建议至少 2 vCPU、2 GB 可用内存；
- 宿主机可访问 GitHub Container Registry、Docker Hub 与 PostgreSQL 镜像仓库；
- 默认只占用宿主机 `8451` 一个端口；控制台、管理 API、回放数据面与健康检查共用该入口。

生产镜像由 GitHub Release 触发 `Release Image` 工作流构建，同时支持 `linux/amd64` 与 `linux/arm64`。普通用户不需要克隆源码或配置 Node.js。

### 方式一：使用已发布镜像

创建一个部署目录，并下载 Compose 与环境变量模板：

```bash
mkdir mimicai
cd mimicai
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/.env.example
cp .env.example .env
```

编辑 `.env`，至少修改 PostgreSQL 密码，并把 `MIMICAI_IMAGE` 设置为 GitHub Release 中对应的版本：

```dotenv
MIMICAI_IMAGE=ghcr.io/taicode-labs/mimicai:0.0.1-beta.1
POSTGRES_PASSWORD=replace-with-a-strong-password
MIMICAI_PORT=8451
```

拉取镜像并启动：

```bash
docker compose pull
docker compose up -d --no-build
docker compose ps
```

如果 GHCR 返回未授权，可先使用有 `read:packages` 权限的 GitHub token 登录：

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
```

### 方式二：从源码构建

需要 Git、Docker 与 Docker Compose v2：

```bash
git clone git@github.com:taicode-labs/mimicai.git
cd mimicai
cp .env.example .env
```

把 `.env` 中的镜像名改为本地标签，然后构建启动：

```dotenv
MIMICAI_IMAGE=mimicai:local
POSTGRES_PASSWORD=replace-with-a-strong-password
```

```bash
docker compose up -d --build
docker compose ps
```

Docker Hub 不可达时，可以替换基础镜像：

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine \
POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:17-alpine \
docker compose up -d --build
```

### 确认服务状态

```bash
curl -fsS http://localhost:8451/health
docker compose logs -f mimicai
```

| 地址 | 用途 |
| --- | --- |
| `http://localhost:8451` | 控制台与统一入口 |
| `http://localhost:8451/api` | 管理 API |
| `http://localhost:8451/v1` | 模拟 AI 上游入口 |
| `http://localhost:8451/health` | 健康检查 |

生产镜像内部由 Nginx 统一分流：`/api/*` 转发到管理 API，`/v1*` 与 `/v1beta*` 转发到模拟上游，其余请求返回控制台静态资源。容器只暴露一个 HTTP 端口。

容器启动时会先执行 Prisma migration，再幂等初始化内置网关、内置自测数据集、内置自测任务和「MimicAI 自身监控」。

### 首次使用

1. 打开 `http://localhost:8451`；
2. 在「实时监控」查看默认自身监控，确认采样与趋势正常；
3. 在「测试任务」运行「MimicAI 内置自测」，确认延迟损失与速度损失报告可以生成；
4. 在「测试数据」安装需要的官方数据集；
5. 准备测试自己的网关时，按 [接入目标网关](#接入目标网关) 把网关上游指向 MimicAI，再登记网关和协议入口。

### 升级版本

修改 `.env` 中的 `MIMICAI_IMAGE` 为新的 Release 版本，然后执行：

```bash
docker compose pull mimicai
docker compose up -d --no-build
docker compose logs -f mimicai
```

`RUN_MIGRATIONS=true` 时，新容器启动会自动执行数据库迁移。升级不要删除 `mimicai-postgres` 与 `mimicai-state` volume。

### 停止与数据保留

```bash
docker compose down
```

该命令停止容器但保留数据。PostgreSQL 数据位于 `mimicai-postgres` volume，网关 API Key 加密密钥位于 `mimicai-state` volume；必须同时保留两者，否则历史数据和已加密凭据将不可恢复。

只有确认要清空全部数据时才执行：

```bash
docker compose down -v
```

## 配置

### Compose 与容器

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MIMICAI_IMAGE` | `mimicai:local` | Compose 使用的 MimicAI 镜像 |
| `MIMICAI_PORT` | `8451` | 控制台、管理 API 与回放数据面的统一对外端口 |
| `POSTGRES_PASSWORD` | `password` | PostgreSQL 密码 |
| `POSTGRES_DB` | `mimicai` | PostgreSQL 数据库名 |
| `POSTGRES_IMAGE` | `postgres:17-alpine` | PostgreSQL 镜像 |
| `NODE_IMAGE` | `node:22-alpine` | 镜像构建使用的基础镜像 |
| `NPM_REGISTRY` | `https://registry.npmjs.org` | 构建时使用的 npm registry |
| `RUN_MIGRATIONS` | `true` | 容器启动时是否执行 Prisma migration |

### MimicAI 运行时

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | Compose 自动注入 | PostgreSQL 连接串 |
| `LOG_LEVEL` | `info` | Fastify 日志级别 |
| `MIMICAI_ADMIN_TOKEN` | 空 | 管理 API 的可选 Bearer token；留空表示不校验 |
| `MIMICAI_DEFAULT_LATENCY_MILLISECONDS` | `800` | 未指定时延预设时的默认延迟（毫秒） |
| `MIMICAI_DEFAULT_GENERATION_SPEED` | `40` | 未指定时延预设时的默认生成速度 |
| `MIMICAI_ON_MISS` | `error` | 未命中测试数据条目时返回 `404` 或最近条目 `nearest` |
| `MIMICAI_MATCH_THRESHOLD` | `0.35` | 内容匹配最低相似度 |
| `MIMICAI_MONITOR_RETENTION_DAYS` | `90` | 实时监控样本最长保留天数，同时限制监控统计窗口上限 |
| `MIMICAI_DATA_DIR` | 镜像内 `/app/data` | 内置 `index.json` 与 `protocols/` 目录 |
| `MIMICAI_OFFICIAL_DATASET_URL` | `https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json` | 官方测试数据索引地址；显式留空可关闭远端刷新 |
| `MIMICAI_STATE_DIR` | 本地 `.mimicai`，镜像内 `/var/lib/mimicai` | 持久化自动生成的加密密钥 |
| `MIMICAI_ENCRYPTION_KEY` | 空 | 可选的 32 字节密钥，支持 64 位十六进制或 base64url；多实例部署必须共享同一值 |
| `MIMICAI_OBSERVATION_QUEUE_CAPACITY` | `10000` | 观测事实异步写入队列容量 |
| `MIMICAI_OBSERVATION_BATCH_SIZE` | `100` | 每批写入的最大观测数 |
| `MIMICAI_OBSERVATION_FLUSH_INTERVAL_MILLISECONDS` | `50` | 观测队列定时刷新间隔 |
| `MIMICAI_INSTRUMENT_SAMPLE_INTERVAL_MILLISECONDS` | `1000` | 仪器健康采样间隔 |
| `MIMICAI_INSTRUMENT_ROLE` | `combined` | 当前服务实例的仪器角色标识 |

### 网关密钥

网关 API Key 使用 AES-256-GCM 加密后保存。所有管理接口只返回 `apiKeySet` 布尔值，不会返回明文、密文或任何可逆信息。未显式配置 `MIMICAI_ENCRYPTION_KEY` 时，服务在 `MIMICAI_STATE_DIR/encryption.key` 生成仅服务用户可读的密钥文件。

### 访问边界

MimicAI 不提供登录、用户或权限体系，默认按受信网络中的单实例控制台使用。设置 `MIMICAI_ADMIN_TOKEN` 后，管理接口需要：

```text
Authorization: Bearer <MIMICAI_ADMIN_TOKEN>
```

回放数据面 `/v1/*`、`/v1beta/*` 和 `/health` 保持公开，便于目标网关访问。控制台没有内置 token 输入框；启用 token 后应由外层反向代理注入管理请求头，或仅通过 API 客户端操作。

## 控制台

控制台复用 `@taicode/common-web` 的布局、导航、SurfaceCard、DataTable、ReferenceTag、Dialog、表单、状态与操作组件，不另造视觉体系。

- **概览** `/overview`：展示监控与资源指标、MimicAI 测试流程图、目标网关上游地址和完整接入步骤。
- **网关管理** `/gateways`：统一维护网关名称、加密 API Key 与各协议请求入口。
- **测试任务** `/tasks`：从已有网关中选择目标，通过可点击的五步表单配置基础信息、网关、请求、负载和调度；支持手动、单次、Cron 定时、复制与 MimicAI 内置自测。
- **实时监控** `/monitors`、`/monitors/:monitorId`：按固定间隔均匀采样，展示最近 `n` 天概览、延迟与速度趋势、错误分布和最近样本；支持启停、编辑、立即采样与删除。
- **测试报告** `/reports`、`/reports/:runId`：独立报告页在运行中每 2 秒无感刷新，展示延迟与速度损失、逐请求明细，并支持导出 Markdown 摘要与完整 CSV 原始数据。
- **测试数据** `/datasets`：按协议管理、安装内置或官方数据集、刷新官方索引、上传自定义数据版本，并展示版本、条目数、请求/响应大小与校验状态。
- **时延预设** `/timing-presets`：维护可复用的延迟、生成速度与抖动比例。
- 控制台侧栏底部提供 **开源仓库** 入口，直接打开 GitHub 仓库。

请求观测不作为独立页面存在；逐请求情况统一在测试报告与实时监控样本中查看。

## 接入目标网关

### 1. 配置上游

把目标网关自己的 AI 上游 base URL 指向 MimicAI：

| 目标网关运行位置 | MimicAI 上游地址 |
| --- | --- |
| 与 MimicAI 在同一 Compose 网络 | `http://mimicai:8080` |
| 在宿主机或其他容器网络 | `http://host.docker.internal:<MIMICAI_PORT>`，默认端口为 `8451` |

目标网关应保留 `x-mimicai-dataset`、`x-mimicai-timing-preset`、`x-mimicai-empty-task`、`x-mimicai-plan-id` 等 MimicAI 请求头。

### 2. 登记目标网关

在「网关管理」中创建网关：

- 填写可识别的网关名称；
- 填写目标网关可访问的 MimicAI 地址与新建任务时使用的默认模型；
- 可选填写 API Key，由 MimicAI 加密保存；
- 为已注册协议填写目标网关自己的请求入口地址，例如 `http://gateway.example.com`。

任务与实时监控通过协议入口 ID 引用已有网关配置，不能临时填写任意目标地址或读取 API Key。每次执行前都会为请求准备不可变 `SimulationPlan`，并经协议适配器关联后交给模拟数据面执行；损耗测算只读取实际执行计划，不读取任务配置中的期望值。后续修改网关、测试数据或时延预设不会改写历史报告。

### 3. 创建任务或实时监控

测试任务与实时监控使用同一套请求执行器：

- **测试任务**适合固定总数的并发负载、批前对照校正与单次报告；
- **实时监控**适合长期均匀探针与最近 `n` 天滚动统计。

报告和监控会保留原始观测、每条实际模拟计划与批前对照探测。每批探测成功后，本批正式请求共享当次基线；只有探测成功、正式请求状态有效、模拟计划关联有效且上下文一致时才进入损耗统计。对外结论围绕目标网关的延迟损失、生成速度损失与吞吐速度损失展开；MimicAI 探测服务损失、网关空任务损失和网关额外载荷损失保留为延迟损失的测算拆分与诊断明细。

未选择测试数据时，任务和监控会按当前协议构造通用 Prompt 请求，并在正式协议路径发送 `x-mimicai-synthetic: 1`。MimicAI 数据面调用协议适配器返回合法的 JSON/SSE 合成响应；任务或监控中的节奏配置会先固化为每次请求的模拟计划，计划包含抖动采样后的实际延迟、生成时长与输出单位。新建任务或监控时，默认优先选择网关支持的 `openai-chat-completions`，否则选择第一个已配置的协议入口。

## 测试数据

MimicAI 同时是官方测试数据仓库。默认官方索引地址：

```text
https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json
```

目录结构：

```text
data/
  index.json
  protocols/
    <protocol-id>/
      <dataset-name>/
        <semver>/
          dataset.json
```

仓库索引当前版本为 `2026.12.15`，`schemaVersion` 为 `1`，共 32 个数据集：

- 4 种协议各 1 个基础样例；
- 4 种协议各 7 个负载场景。

负载矩阵：

| 数据集后缀 | 请求规模 | 响应规模 | 主要观察点 |
| --- | --- | --- | --- |
| `tiny` | 极小 | 极小 | 协议兼容、鉴权与最低转发开销 |
| `prompt-32k` | 约 32 KB | 极小 | 请求解析、限流与请求体转发 |
| `output-1k` | 小 | 约 1K tokens | SSE 转发、背压与响应处理 |
| `balanced` | 约 8 KB | 约 256 tokens | 常见业务流量综合表现 |
| `heavy` | 约 64 KB | 约 2K tokens | 高带宽、长连接与双向压力 |
| `agent-cache` | 约 9.3 万输入 tokens | 约 312 tokens | P50 级缓存命中、多轮工具调用与长上下文转发 |
| `agent-heavy` | 约 22.4 万输入 tokens | 约 2.9K tokens | P95 级长上下文尾负载、大请求体与高事件密度流 |

支持三种来源：

1. **内置数据**：读取镜像内 `MIMICAI_DATA_DIR` 的 `index.json` 与 `dataset.json`。
2. **官方数据**：刷新 `MIMICAI_OFFICIAL_DATASET_URL`，按索引相对路径拉取并校验 SHA-256、协议、名称和版本。
3. **用户上传**：上传完整条目集合，由服务端创建不可变 `DatasetRevision`；协议必须是代码注册表中已登记的协议。

同一数据集发布新版本时创建新的 `<semver>/dataset.json`，不覆盖已发布版本。索引使用 SemVer 选择最新版本，并记录文件 SHA-256 与大小；安装时会再次校验。

数据仓库维护命令：

```bash
node scripts/generate-official-datasets.mjs  # 重建 28 个标准负载场景
pnpm run data:build                         # 扫描数据并重建 data/index.json
pnpm run data:check                         # CI 校验索引与 SHA-256
```

更多约定见 [`data/README.md`](data/README.md)。

## 协议扩展

协议扩展只支持代码扩展。唯一实现入口是 [`packages/server/source/protocols/index.ts`](packages/server/source/protocols/index.ts) 中的 `BUILTIN_ADAPTERS`。

每个协议在 `packages/server/source/protocols/definitions/` 中实现一个 `ProtocolAdapter`，覆盖：

- 协议描述与标准请求路径；
- 请求识别与路径变体匹配；
- 正式任务请求体与流式/非流式路径构造；
- 响应 usage 与文本解析；
- SSE 合成、逆向折叠与调度事件权重；
- 协议鉴权请求头；
- 最小合法空任务探测请求；
- 最小合法空任务探测响应；
- 通用 Prompt 的最小合法 JSON/SSE 合成响应。

新增协议步骤：

1. 实现适配器并在 `BUILTIN_ADAPTERS` 中登记。
2. 添加协议行为测试。
3. 添加对应官方测试数据并执行 `pnpm run data:build`。

`data/index.json`、上传数据和网关入口都不能声明新协议。协议列表、任务表单、执行器、空任务探测、监控与数据面统一从代码注册表读取能力。

## 回放数据面

### 导入测试数据版本

`POST /dataset/revision/import` 支持完整 entry 数组，也支持抓包侧产生的连续 `request` / `response` 事件。事件流会按 `requestId` 合并并保持首次请求顺序；导入结果是一个不可变 `DatasetRevision`。

完整 entry 示例：

```json
{
  "datasetName": "demo",
  "protocol": "openai-chat-completions",
  "version": "1.0.0",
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
      "timing": {
        "latencyMilliseconds": 420,
        "totalDurationMilliseconds": 620
      }
    }
  ]
}
```

响应中的 usage 会从 OpenAI、Responses、Anthropic 或 Gemini 格式中提取，也可显式提供 `inputUnits`、`outputUnits`、`totalUnits`。响应正文支持非流式 JSON，也可按协议合成为 SSE。

### 匹配与节奏

回放请求支持请求头和查询参数覆盖：

| 含义 | 请求头 | 查询参数 |
| --- | --- | --- |
| 指定数据集名称 | `x-mimicai-dataset` | `dataset_name` |
| 指定不可变数据版本 | `x-mimicai-dataset-revision-id` | `dataset_revision_id` |
| 指定 entry | `x-mimicai-entry-id` | `entry_id` |
| 限定协议 | `x-mimicai-protocol` | `protocol` |
| 指定时延预设 | `x-mimicai-timing-preset` | `timing_preset` |
| 本次延迟，毫秒 | `x-mimicai-latency-milliseconds` | `latency_milliseconds` |
| 延迟抖动比例 | `x-mimicai-latency-jitter` | `latency_jitter` |
| 本次生成速度，计量单位/s | `x-mimicai-generation-speed` | `generation_speed` |
| 速度抖动比例 | `x-mimicai-generation-speed-jitter` | `generation_speed_jitter` |
| 会话顺序回放 | `x-mimicai-session` | `session_id` |
| 通用 Prompt 合成响应 | `x-mimicai-synthetic` | - |

流式响应的首内容延迟以首个内容单元到达时刻为准，协议元数据帧与首个内容单元同时返回；生成阶段时长按 `outputUnits / generationSpeed` 计算，后续内容帧按权重铺开，结束帧撑满整个生成阶段。缺少 usage 时根据响应内容估算输出计量。非流式响应会把生成阶段时长与配置延迟一起计入返回时刻。

任务与监控执行器会把本次选择与抖动采样固化为不可变 `SimulationPlan`，再通过协议适配器的合法关联载体把 `x-mimicai-plan-id` 传给模拟数据面。模拟数据面按该计划执行，不再重新抽样；未选择测试数据时会同时携带 `x-mimicai-synthetic: 1`。`x-mimicai-latency-milliseconds`、`x-mimicai-generation-speed` 等请求头仍可用于直接调用回放数据面，但不会作为测试报告损耗测算的事实来源。

合成回放仍使用当前协议路径、模型、流式方式与 usage 语义，但不要求测试数据匹配；不带该标记且未匹配的普通请求仍返回未命中错误。

示例：

```bash
curl -N "http://localhost:8451/v1/chat/completions?dataset_name=openai-chat-completions-demo&latency_milliseconds=500&generation_speed=50" \
  -H 'content-type: application/json' \
  -d '{
    "model": "mimicai-demo",
    "stream": true,
    "messages": [{ "role": "user", "content": "用一句话介绍 MimicAI。" }]
  }'
```

当前标准协议入口：

- `/v1/chat/completions`
- `/v1/responses`
- `/v1/messages`
- `/v1beta/models/*`（Gemini `generateContent` / `streamGenerateContent`）

响应头会返回数据来源、协议、请求 ID、延迟、生成速度与输出计量等诊断信息；数据集回放额外返回 `x-mimicai-dataset`、`x-mimicai-dataset-version` 与 `x-mimicai-entry-id`，合成回放则返回 `x-mimicai-source: synthetic`。

## 网关测试与报告

测试任务按以下顺序执行：

1. 运行或监控采样周期开始时，先执行配置数量的启动预检组，只验证链路，不进入损失公式；
2. 每批正式请求发送前先并发执行“经目标网关空任务探测 + MimicAI 自测探测”，两条探测完成后再按配置并发发送本批正式请求；
3. Turbo 的每个并发级别、每个批次都执行相同的批前双探测，并独立记录对照关系；
4. 探测、正式请求与监控样本统一写入 `Observation`，对照关系写入 `ComparisonGroup`，模拟计划、时延、用量、问题和流式时间线分别写入对应事实子表，损耗测算快照写入版本化 `AnalysisResult`。

任务运行前创建引用不可变 `ExperimentSpecification` 的 `ExperimentRun`，并固化实际执行环境与摘要。`ExperimentSpecification` 只保留版本、摘要、网关入口、数据版本等稳定关系字段，请求、执行与测量配置分别存入 `requestConfiguration`、`executionConfiguration`、`measurementConfiguration` 三块 JSON；新增协议参数只需扩展代码侧校验 schema，不需要调整数据库列。API Key 不进入规格或环境快照。后续修改或删除任务及网关不会改写已有报告。

### 批前探测对照

`startupComparisonGroupCount` 表示启动预检组数，默认与推荐值均为 `100`。启动预检组只包含经目标网关空任务探测与 MimicAI 自测探测，用于确认链路和基础网络可达，不参与正式请求的损耗测算。

每批正式请求发送前只执行一组双探测；两条探测完成后再发送本批正式请求，本批共享这组基线，探测不占用正式请求的并发额度。探测与正式请求必须同协议、同模型、同方法、同路径、同流式方式、同阶段上下文、同并发和同连接模式，但不要求拥有相同的 `requestDigest`。只有同一 `ComparisonGroup` 内的两条探测均成功、正式请求状态有效、模拟计划关联有效且实验上下文一致时，才计算对应损耗：

```text
streaming:
  plannedLatencyMilliseconds = plan.timing.latencyMilliseconds

nonStreaming:
  plannedLatencyMilliseconds = plan.timing.totalDurationMilliseconds

mimicaiServiceLatencyMilliseconds =
  directMimicAIProbeDurationMilliseconds

gatewayEmptyLatencyMilliseconds =
  gatewayProbeDurationMilliseconds
  - directMimicAIProbeDurationMilliseconds

gatewayPayloadLatencyMilliseconds =
  observedLatencyMilliseconds
  - plannedLatencyMilliseconds
  - gatewayProbeDurationMilliseconds

gatewayLatencyMilliseconds =
  gatewayEmptyLatencyMilliseconds
  + gatewayPayloadLatencyMilliseconds

generationSpeedLoss =
  1 - observedGenerationSpeed / plannedGenerationSpeed

throughputSpeedLoss =
  1 - observedThroughputSpeed / plannedThroughputSpeed
```

- `SimulationPlan` 记录抖动采样后的实际延迟、生成速度、生成时长、总耗时与计量；损耗测算不使用任务配置中的期望值。
- 目标网关的核心结果是延迟损失、生成速度损失和吞吐速度损失；生成与吞吐分别衡量不同口径，不合成一个复合值。
- MimicAI 探测服务损失描述 MimicAI 自测探测的总耗时，是延迟测算的扣除基线；网关空任务损失描述经目标网关空任务探测相对 MimicAI 自测探测新增的耗时；网关额外载荷损失描述正式负载相对空任务新增的网关处理成本。三者均属于延迟损失的测算依据与拆分诊断。
- 核心结果和延迟拆分项都保留正负号，不截断为零，并同时输出 95% 置信区间、样本量、`methodologyVersion` 与 `validity`。
- 至少需要 3 条具备完整批前对照的正式请求。任一探测缺失或失败、计划关联无效或上下文不匹配时，对应正式请求不参与损失统计；完整样本不足时结果标记为无效并列出原因。
- 完整对照中的网关空任务损失与 MimicAI 探测服务损失基线分布按 `ComparisonGroup` 去重，同一批正式请求不会重复放大基线样本量；目标网关延迟损失、额外载荷损失以及生成/吞吐速度损失仍按每条正式请求统计。
- `latencyMilliseconds` 对 SSE 请求表示首内容延迟，对非流式请求表示完整响应到达耗时；`totalDurationMilliseconds` 表示从发出到完整读取的总耗时。
- 非流式请求没有独立的生成阶段，因此生成速度与吞吐速度为空。
- 吞吐速度使用输入与输出计量总量，并只除以首内容之后的生成阶段耗时。

### Turbo 阶梯压测

在任务「负载」步骤开启 Turbo 后，任务会从起始并发开始，每级将并发翻倍（不超过每级请求数且最高 200），每级执行配置的请求数：

1. 以当前级别正式请求的吞吐速度 P50 作为主判据，缺少吞吐速度时回退到请求吞吐；
2. 若出现失败、连续两级指标下降，或达到并发上限，则停止加压；
3. 报告汇总各级结果，并给出最大稳定并发、峰值吞吐速度与停止原因。

Turbo 仅改变正式批次的并发级数；每一级、每一批都使用相同的批前探测测算，请求明细与报告导出流程保持一致。

启动预检、经目标网关空任务探测与 MimicAI 自测探测保留在逐请求明细中，但不参与正式请求的成功率汇总。

### 实时报告与导出

- 每次请求完成后写入统一 `Observation` 以及需要的 `ObservationEvent`，报告使用同一套 `analyzeObservations` 结果实时进行损耗测算并刷新版本化 `AnalysisResult`，不等待任务结束。
- 运行中详情页每 2 秒静默刷新状态与逐请求数据。
- 从任务列表运行后自动进入对应报告页。
- 报告详情提供「导出报告」下拉菜单：Markdown 摘要或完整 CSV 原始数据。
- 报告详情、汇总、Markdown 与 CSV 使用同一次测算结果；CSV 包含全部阶段、原始指标、实际计划值、同批探测耗时、目标网关延迟损失、生成速度损失、吞吐速度损失，以及延迟拆分诊断、置信区间信息、有效性与原因。

## 实时监控

实时监控和测试任务使用独立领域模型：

| 维度 | 测试任务 | 实时监控 |
| --- | --- | --- |
| 流量形态 | 固定并发或 Turbo 阶梯并发负载 | 固定间隔均匀单请求 |
| 生命周期 | 一次运行生成报告 | 启用后持续采样，可随时停用 |
| 统计范围 | 单个运行 | 最近 `n` 天滚动窗口 |
| 对照策略 | 启动时执行启动预检；每批正式请求发送前执行一组双探测 | 启动或重新启用时执行启动预检；每次采样前执行一组双探测 |

调度规则：

- 使用持久化 `nextSampleTime` 描述均匀时间网格；
- 每个监控同一时刻最多有一个采样任务；
- 请求超时或服务停机后不补发积压槽位，下一次采样对齐未来网格；
- 停用后不再自动采样，历史样本保留至留存期结束；
- 立即采样不改变已启用的自动网格。

目标网关或协议入口解析失败时，只更新监控的最近状态、错误码与最近检查时间并推进下一次调度，不伪造一条请求样本。真正发出请求后得到的错误响应或超时，则作为失败样本保存。

详情页支持当天、7、30、90 天窗口切换，并展示：

- 正式样本成功率与错误分布；
- 图表默认展示目标网关延迟损失、生成速度损失和吞吐速度损失的 P50/P95；MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失默认隐藏，可通过可点击图例开启；
- 生成速度、吞吐速度、速度损失、置信区间、有效性与原因；
- 最近 20 条正式样本与空任务探测样本。

样本保留期由 `MIMICAI_MONITOR_RETENTION_DAYS` 控制，默认 90 天。删除监控定义时会同时删除其拥有的样本，控制台在确认框中明确提示。

## API 清单

除健康检查与回放数据面外，管理接口均为 `POST`：

```text
# 测试数据目录与不可变数据版本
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

# 网关管理
/gateway/list
/gateway/create
/gateway/update/:gatewayId
/gateway/delete/:gatewayId
/gateway/test

# 协议目录
/protocol/list

# 测试任务与报告
/test/task/list
/test/task/create
/test/task/update/:taskId
/test/task/delete/:taskId
/test/task/run/:taskId
/test/run/query
/test/run/get/:runId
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
GET       /v1
GET       /v1beta
GET|POST  /v1/*
GET|POST  /v1beta/*
```

## 本地开发

推荐 Node.js 22、pnpm 12.14 与 PostgreSQL 17。项目直接使用已发布的 `@taicode/common-server`、`@taicode/common-web`、`@taicode/common-base` npm 包，不在仓库内保存依赖副本。

```bash
pnpm install
cp packages/server/.env.example packages/server/.env.local
pnpm --filter mimicai-service run deploy
pnpm build
pnpm dev
```

默认端口：

- API：`8451`
- 控制台：`8452`
- Vite 开发服务器把 `/api/*` 代理到 `VITE_API_BASE_URL` 并去掉 `/api` 前缀。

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

## 架构摘要

MimicAI 的服务端按职责拆分：

- `modules/gateway`：网关名称、协议入口、加密 API Key 与内部连接解析；
- `modules/dataset`、`modules/dataset-revision`：官方数据目录、内置安装与不可变数据集版本；
- `modules/timing-preset`：可复用的延迟、生成速度与抖动预设；
- `modules/replay`：模拟上游数据面与 `x-mimicai-empty-task` 即时响应；
- `modules/execution`：统一 `ExecutionTarget`、不可变模拟计划请求、任务请求执行、空任务探测与原始指标采集；
- `modules/measurement`：单调时钟、样本统计、置信区间与带符号损耗测算核心；
- `modules/observation`：统一观测事实、流式事件、实验单元与分析快照持久化；
- `modules/simulation`：不可变 `SimulationPlan`、完整性校验与一次性计划注册表；
- `modules/experiment`：版本化 `ExperimentSpecification` 与实验规格持久化边界；
- `modules/task`、`modules/runner`：任务定义、Cron 调度、运行快照、并发执行与逐请求落库；
- `modules/monitor`：持续监控定义、固定网格调度、滚动窗口统计与留存清理；
- `modules/report`：实时聚合、报告详情、Markdown 与 CSV 导出；
- `modules/instrumentation`：队列、事件循环、定时漂移与写入延迟采样；
- `protocols`：协议描述与唯一注册表 `BUILTIN_ADAPTERS`；
- `stores`：Prisma 数据库客户端、种子与数据访问边界。

数据库以 `Dataset`、`DatasetRevision`、`DatasetEntry`、`DatasetResponse`、`TimingPreset`、`Gateway`、`GatewayEndpoint` 表示稳定配置与不可变数据版本，以 `ExperimentSpecification` 固化完整实验语义。`ExperimentSpecification` 的稳定列只承担版本、摘要与引用关系，协议相关的请求参数、协议无关的执行策略和测量配置分别以 JSON 保存，并由代码侧 schema 严格校验；后续协议扩展不会迫使数据库增加供应商专用列。`TestTask` 与 `Monitor` 只引用实验规格，`ExperimentRun` 保存单次运行及其环境快照，`ComparisonGroup` 固化启动预检或一批正式请求与其批前探测的对应关系。经目标网关空任务探测、MimicAI 自测探测、正式请求和持续监控统一写入 `Observation`，模拟计划、时延、用量、问题和流式时间线分别拆分到 `ObservationPlan`、`ObservationTiming`、`ObservationUsage`、`ObservationIssue` 与 `ObservationEvent`，测算结果写入带 `methodologyVersion` 与 `inputDigest` 的 `AnalysisResult` 及分类分析子表；列表查询使用 `RunListProjection` 与 `MonitorListProjection` 读模型。原始事实不保存测算派生字段；除稳定技术专有名词外，数据库标识符使用完整英文，时间、体积等单位直接体现在 `Milliseconds`、`Bytes` 等字段名中。每个模型先标量后关系：标量按标识与引用、配置/上下文/状态、事实/指标/结果、时间分组，关系按上游引用与自有关系分组；组间空行分隔，组内短字段在前、长字段在后，同长按字母序。协议由入口 ID 指向代码中登记的 `ProtocolAdapter`，任务与监控不保存协议参数或自由路径；跨协议事实字段统一使用延迟、生成速度与吞吐速度语义。

更完整的领域边界、调度语义、数据库演进规则与逐项需求矩阵见 [`docs/architecture.md`](docs/architecture.md)。

## CI 与发布

工作流位于 `.github/workflows`，全部使用 GitHub 官方托管 runner：

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci.yml` | push / PR 到 `main` | 工作区构建、数据索引校验、lint、PostgreSQL migration 与服务端测试 |
| `test-build-image.yml` | push / PR 到 `main` | 构建统一生产镜像并验证 API、控制台与 Nginx 产物 |
| `release-image.yml` | GitHub Release published / Actions 手动触发 | 构建并推送 `linux/amd64`、`linux/arm64` GHCR 镜像 |

正式 Release 标签使用 `vX.Y.Z`，发布镜像会生成版本、次版本、主版本、`sha-*` 与稳定版 `latest` 标签；预发布不更新 `latest`。发布工作流只发布镜像，不自动部署到环境。

## 仓库结构

```text
packages/server       Fastify + @taicode/common-server + Prisma
packages/console      Vite + React + @taicode/common-web
docker/               入口脚本、Nginx 与 Supervisord 配置
data/                 官方测试数据仓库与索引
docs/                 架构设计与需求追踪
scripts/              官方数据生成与索引校验脚本
.github/workflows     CI、镜像校验与发布工作流
Dockerfile            多阶段统一生产镜像
docker-compose.yml    本地与自托管运行编排
```
