# MimicAI 整体架构设计

本文档是 MimicAI 的架构基线，覆盖模拟上游、网关测试任务、实时监控、测试数据、报告、协议扩展、安全与部署。后续迭代应优先扩展本文定义的能力边界，而不是在路由或页面中堆积特例。

## 1. 产品定位

MimicAI 是一个可部署在真实 AI 网关上游位置的录制回放模拟器，也是一个持续观测网关表现的测试控制台。

它解决三类问题：

1. **稳定模拟 AI 上游**：根据录制的请求、响应、usage 与可配置的延迟、生成速度，确定性地返回各 AI 协议的响应。
2. **测量目标网关**：由 MimicAI 主动向目标网关发送请求，目标网关把上游指向 MimicAI，从而隔离真实模型服务，测量网关自身的鉴权、路由、排队、请求转发、流处理与错误行为。
3. **持续观测网关状态**：通过按固定网格持续发送的实时监控请求，统计最近 `n` 天的成功率、延迟、速度与样本走势。

非目标：

- 不代理真实商用模型，不依赖真实 AI 服务完成测试。
- 不提供多租户、登录、用户权限或组织体系；部署边界决定谁能访问管理界面。
- 不通过数据库配置新增协议；协议扩展属于代码扩展。
- 不把持续监控伪装成无限请求数的一次性测试任务。

## 2. 核心概念与指标语义

指标名称在数据库、服务端 API、OpenAPI 客户端、导出与控制台保持一致，不绑定任何特定模型供应商的术语。

| 概念 | 字段 | 定义 |
| --- | --- | --- |
| 延迟 | `latencyMs` | 请求发出到第一个有效响应数据到达的耗时；非流式请求在完整响应到达时记录。 |
| 总耗时 | `totalMs` | 请求发出到响应完全读取的耗时。 |
| 生成速度 | `generationSpeed` | `outputTokens / 生成阶段秒数`；流式响应的生成阶段从首个有效响应开始，不适用于没有生成阶段的协议或模型。 |
| 吞吐速度 | `throughputSpeed` | `outputTokens / 请求总耗时秒数`，用于端到端比较。 |
| 基础延迟 | `baselineLatencyMs` | 同协议最小合法请求经过目标网关的往返耗时；默认取当前基础探测批次的 P50。 |
| 网关真实延迟 | `gatewayLatencyMs` | `max(0, latencyMs - simulatedLatencyMs - baselineLatencyMs)`。 |
| 模拟延迟 | `simulatedLatencyMs` | MimicAI 按任务或监控配置主动注入的延迟，详情写入请求 `details`。 |

流式请求的 `simulatedLatencyMs` 为配置的 `expectedLatencyMs`；非流式请求还需要加上按 output usage 与 `expectedGenerationSpeed` 计算出的生成耗时。报告和监控都必须同时暴露原始延迟与扣除后的网关延迟，避免把 MimicAI 自身节奏误判为网关性能。

## 3. 系统边界与分层

运行时由一个统一镜像提供 API、回放数据面和控制台静态文件，PostgreSQL 是唯一业务状态存储。

```text
控制台（React + @taicode/common-web）
                |
                v
管理 API（Fastify + @taicode/common-server）
   |            |              |
   v            v              v
任务定义      实时监控       网关/数据/预设
   \            |              /
    \           v             /
     统一请求执行器（Executor）
        |             |
        v             v
 ProtocolAdapter   Undici HTTP Client
        |             |
        +------+------+
               v
        被测 AI 网关
               |
               v
       MimicAI 回放数据面
               |
               v
      cassette / 固定节奏响应
```

### 服务端模块

```text
packages/server/source/
  modules/
    gateway/    网关、协议入口、加密 API Key、内部连接解析
    cassette/   录制数据集与条目
    dataset/    官方仓库索引、安装、上传与刷新
    profile/    可复用延迟与生成速度预设
    replay/     模拟上游数据面及内部诊断留存
    task/       一次性/定时任务定义与调度时间计算
    runner/     任务运行、并发控制、报告阶段流水
    monitor/    持续监控定义、网格调度、样本与滚动窗口统计
    report/     测试运行实时聚合、详情与导出
  protocols/    协议注册表与 ProtocolAdapter 实现
  helpers/      指标计算、matcher、SSE、usage 等纯函数
  stores/       Prisma 数据库与种子
```

### 控制台模块

控制台只复用 `@taicode/common-web` 的布局、导航、表单、弹窗、按钮、表格、引用标签、图表容器与状态服务，不自行复制一套风格。

主要页面：

- `/overview`：网关测试链路的健康概览、接入流程与资源入口。
- `/gateways`：统一管理网关名称、加密 API Key 与各协议入口。
- `/tasks`：手动、一次性、Cron 测试任务的分步创建、运行与复制。
- `/reports`、`/reports/:runId`：实时报告列表与运行中可查看的详情。
- `/monitors`、`/monitors/:monitorId`：持续监控列表与最近 `n` 天分析。
- `/datasets`：按协议管理、安装、上传和刷新测试数据。
- `/profiles`：时延预设。
- `/about`：作者、仓库、版本、许可与技术栈。

## 4. 统一请求执行抽象

一次测试任务请求与一次监控样本本质上都是“按协议向一个已配置网关发出一条请求”。两者必须复用同一执行路径，不能各自复制协议判断或 HTTP 逻辑。

### ExecutionTarget

执行器只依赖中性的 `ExecutionTarget` 快照：

```ts
interface ExecutionTarget {
  gatewayId: string
  gatewayName: string
  gatewayBaseUrl: string
  apiKey: string
  protocol: string
  protocolConfig: Record<string, unknown>
  model: string
  path: string
  prompt: string | null
  cassetteName: string | null
  profileName: string | null
  streaming: boolean
  timeoutMs: number
  expectedLatencyMs: number
  expectedGenerationSpeed: number
}
```

任务额外携带并发、总数、预热与阶段信息；监控额外携带固定间隔、窗口天数与基线刷新策略。执行结果统一为 `ExecutedRequest`，包含状态、字节大小、延迟、生成速度、吞吐速度、错误码与详情。

### 基础探测与正式请求

基础探测不增加独立“空接口”，因为真实网关通常不会为 MimicAI 开放额外路径。它复用同一协议入口、路径、模型、流式设置与鉴权信息，并添加：

```text
x-mimicai-baseline: 1
```

回放数据面识别该请求头后，直接从对应 `ProtocolAdapter` 生成最小合法请求/响应，不匹配 cassette、不应用模拟节奏。这样探测走的是目标网关的实际协议处理链路。

### 任务执行生命周期

1. 创建 `TestRun` 时固化网关名称、协议、模型、期望节奏和负载配置快照。
2. 基础阶段执行 `baselineRequests` 次同协议探测，逐条写入 `TestRunRequest(phase=baseline)`。
3. 以本批次基础探测 P50 作为基础延迟，执行 `warmupRequests` 条预热并写入 `phase=warmup`。
4. 按 `concurrency` 并发执行 `totalRequests` 条正式请求并写入 `phase=test`。
5. 报告始终从逐请求表实时聚合，运行中不依赖最终汇总 JSON。
6. 服务重启时把遗留的 `Pending/Running` 运行标记为失败并注明中断，避免幽灵运行占用任务。

任务配置与运行分离：`TestTask` 是可编辑定义，`TestRun` 是不可变执行快照，`TestRunRequest` 是事实明细。之后修改网关不会改写历史报告。

## 5. 协议扩展

协议扩展是代码扩展，不是无代码配置。`packages/server/source/protocols/definitions/` 中的 `ProtocolAdapter` 是协议行为的唯一实现入口。

```ts
interface ProtocolAdapter {
  readonly descriptor: ProtocolDescriptor
  normalizePath(path: string, streaming: boolean): string
  buildTaskRequest(input: TaskRequestInput): TaskRequest
  buildBaselineRequest(input: BaselineRequestInput): BaselineRequest
  buildBaselineResponse(input: BaselineInput): BaselineResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
}
```

新增协议步骤：

1. 在 `protocols/definitions/` 实现适配器。
2. 在 `protocols/index.ts` 的 `BUILTIN_ADAPTERS` 登记。
3. 添加协议行为测试与对应官方测试数据。
4. 执行 `pnpm run data:build` 重建官方数据索引。

协议 ID 只来自代码注册表。`data/index.json`、数据集安装包与用户上传都只能引用已注册协议，不能声明新协议。任务、执行器、监控、报告和控制台通过适配器和协议描述读取能力，不出现按供应商分叉的业务条件。

## 6. 数据库模型

数据库使用 PostgreSQL + Prisma。设计遵循“稳定维度强类型、协议细节 JSON 化、事实明细可回溯”的原则。

### 稳定核心表

| 模型 | 职责 | 关键约束 |
| --- | --- | --- |
| `Cassette` | 一组按协议和版本组织的回放数据 | `name` 唯一，记录 `protocol`、`version`、大小与校验 |
| `CassetteEntry` | 单次请求/响应录制 | `(cassetteId, sequence)` 唯一 |
| `TimingProfile` | 可复用的延迟、生成速度及抖动 | `name` 唯一 |
| `Gateway` | 被测网关 | `name` 唯一，API Key 只保存密文 |
| `GatewayEndpoint` | 网关在某协议下的入口 | `(gatewayId, protocol)` 唯一 |
| `ReplayRequest` | 数据面内部诊断留存 | 不承担产品主指标；按保留时长清理 |
| `TestTask` | 测试任务定义 | 只引用 `gatewayId`，不复制地址与密钥 |
| `TestRun` | 单次运行不可变快照 | 保存 `config` 快照与状态生命周期 |
| `TestRunRequest` | 逐请求事实明细 | 区分 `baseline/warmup/test`，保留校正前后指标 |

### 实时监控表

实时监控使用独立模型，避免把 `TestTask` 扩展成无限循环导致运行、报告与调度语义混乱。

`Monitor` 保存稳定配置：

- 标识：`id`、`name`、`description`、`enabled`
- 目标：`gatewayId`、`protocol`、`protocolConfig`、`model`、`path`
- 请求：`prompt`、`cassetteName`、`profileName`、`streaming`
- 节奏：`intervalMs`、`windowDays`、`timeoutMs`
- 期望指标：`expectedLatencyMs`、`expectedGenerationSpeed`
- 基线：`baselineRequests`、`baselineRefreshSamples`
- 调度状态：`nextSampleTime`、`lastSampleTime`、`lastStatus`、`lastErrorCode`、`samplesSinceBaseline`

`MonitorSample` 保存每次基础探测与正式样本：

- 归属与顺序：`monitorId`、`kind`、`sequence`、`scheduledTime`
- 请求事实：`startedTime`、`finishedTime`、`method`、`path`、`protocol`、`model`、`streaming`
- 结果：`statusCode`、`ok`、`errorCode`、`requestBytes`、`responseBytes`
- 指标：`latencyMs`、`baselineLatencyMs`、`gatewayLatencyMs`、`totalMs`、`outputTokens`、`generationSpeed`、`throughputSpeed`
- 扩展：`details` JSON

索引：

- `Monitor(enabled, nextSampleTime)`：调度查询。
- `Monitor(gatewayId)`：网关引用检查。
- `MonitorSample(monitorId, kind, startedTime)`：滚动窗口与最近样本。
- `MonitorSample(monitorId, sequence)` 唯一：防止同一监控样本重复落库。

演进原则：

- 新增模型类型、业务指标或协议参数优先复用稳定字段和 JSON 扩展，不为每种协议新增表。
- 已发布 migration 不直接改写；结构变化通过新 migration 完成。
- 新调度类型使用独立领域模型或明确的约束，不复用含义冲突的字段。
- 所有时间查询使用带时区语义的 `DateTime`，样本窗口以 `startedTime >= now - windowDays` 计算。

## 7. 实时监控设计

实时监控与测试任务的区别：

| 维度 | 测试任务 | 实时监控 |
| --- | --- | --- |
| 流量形态 | 固定总数的并发负载 | 按固定间隔的均匀单请求 |
| 生命周期 | 一次运行并生成报告 | 启用后持续运行，可随时停用 |
| 统计 | 单次运行的请求集合 | 最近 `n` 天的滚动窗口 |
| 基线 | 每次运行前批量探测 | 启动探测，并按样本数周期刷新 |
| 输出 | 测试报告与导出 | 时间桶趋势、分位数、最近样本 |

### 调度模型

- 使用持久化 `nextSampleTime` 作为均匀时间网格的游标，而不是以“上次请求完成后 sleep”。
- 每个监控同一时刻最多只有一个正在执行的采样循环，避免重叠。
- 请求耗时超过间隔时，跳过错过的槽位并推进到下一个未来网格点，不补发积压请求制造突发。
- 服务停机后恢复时，从当前时间重新对齐网格，不补发停机期间的样本。
- 调度器使用较短轮询周期，队列按 `nextSampleTime` 排序；启停以数据库状态为准。
- 执行前重新读取监控定义与网关连接，配置不可用或停用时不发起请求，并记录诊断状态。

### 基础探测策略

1. 监控启用时先执行 `baselineRequests` 次同协议最小请求。
2. 计算本批成功基础探测的 P50，作为随后正式样本的 `baselineLatencyMs`。
3. 每完成 `baselineRefreshSamples` 个正式样本，刷新一次基础探测批次。
4. 基础探测失败时保留旧基线并记录失败样本，直到下一次刷新得到有效基线；没有有效基线时按 `0` 校正并在详情标明。
5. 基础探测量与正式样本量分开统计，避免探测流量干扰成功率。

### 滚动窗口统计

查询监控详情时指定最近 `windowDays`（1 至 90 天），服务端实时从 `MonitorSample` 聚合：

- 样本数、成功数、失败数、成功率、错误码分布
- 原始延迟、网关延迟、基础延迟的 P50/P95
- 平均生成速度、平均吞吐速度
- 入站/出站流量与输出 token 数
- 按自适应时间粒度聚合的延迟、成功率和速度趋势
- 最近样本列表与基础探测曲线

统计不落冗余汇总表；窗口查询通过 `(monitorId, kind, startedTime)` 索引完成。长期保留策略与窗口上限保持一致，清理任务按运行时保留天数删除过期样本。

## 8. 测试数据仓库

仓库目录结构：

```text
data/
  index.json
  protocols/
    <protocol>/
      <dataset>/
        <version>/
          cassette.json
```

规则：

- `index.json` 是官方目录，声明 `schemaVersion`、仓库版本、每条数据的协议、SemVer、相对文件路径、SHA-256、大小与模型。
- 每个 `cassette.json` 自带名称、标题、协议、版本、标签与条目；安装时校验索引哈希、协议、名称与版本。
- 同一数据集新版本使用新目录，不覆盖已发布版本；索引选择最新版本。
- 默认官方地址为 `https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json`，可通过环境变量替换或关闭。
- 用户可安装内置数据、从官方索引刷新安装，或上传自定义 cassette 到数据库。
- 官方数据矩阵为每种协议提供极小、32K 输入、1K 输出、均衡、重负载等场景，便于按实际网关压力选择。

## 9. 报告与校正

`TestRunRequest` 在请求完成后立即写入，`report` 服务每次按需聚合，因此报告在任务运行中可持续查看。

报告详情包含：

- 运行状态与配置快照
- 基础探测曲线
- 原始延迟、网关真实延迟、基础延迟参考曲线
- 生成速度与吞吐速度曲线
- 正式请求、预热请求、基础探测的逐条明细
- 导出 Markdown 摘要和完整 CSV 原始数据

校正公式：

```text
baselineP50Ms = P50(成功的基础探测 totalMs)
streaming:
  simulatedLatencyMs = expectedLatencyMs
nonStreaming:
  simulatedLatencyMs =
    expectedLatencyMs
    + outputTokens / expectedGenerationSpeed * 1000

gatewayLatencyMs =
  max(0, latencyMs - simulatedLatencyMs - baselineP50Ms)

generationSpeed =
  outputTokens / ((totalMs - latencyMs) / 1000)

throughputSpeed =
  outputTokens / (totalMs / 1000)
```

基础探测 P50 为 `null` 时按 0 计算，并在报告中明确标注基础探测缺失或失败。

## 10. 安全与部署

### 网关密钥

- `Gateway.apiKeyCiphertext` 使用 AES-256-GCM 加密。
- 未显式提供 `MIMICAI_ENCRYPTION_KEY` 时，在持久化 `stateDir` 生成仅服务用户可读的密钥文件。
- API 仅返回 `apiKeySet: boolean`，任何管理接口都不返回明文、密文或可逆内容。
- 执行器通过服务内部方法解析连接，密钥只在单次 HTTP 请求内存中使用。
- 删除网关前检查任务和监控引用，使用数据库 `Restrict` 约束兜底。

### 访问边界

- 系统不内置登录。公开控制台适用于受信网络或由外层网关保护。
- 可选的 `MIMICAI_ADMIN_TOKEN` 保护管理 API；回放路径 `/v1/*`、`/v1beta/*` 与健康检查保持可被目标网关访问。
- 数据面未知路径返回明确错误，不暴露服务端堆栈与密钥。
- 日志与导出不包含 API Key。

### 容器与 CI

- Docker 是主要使用方式，Compose 提供 PostgreSQL 与统一 MimicAI 镜像。
- 镜像构建顺序固定为服务端构建、生成 OpenAPI、控制台生成客户端、控制台构建。
- GitHub Actions 只使用官方托管 runner，不使用自建 runner。
- 工作流覆盖 lint、类型检查、服务端测试、数据索引校验、镜像构建校验与 Release 镜像发布。
- 仓库不包含 `vendor/`，历史中不保留本地临时服务配置。

## 11. 需求追踪矩阵

| 需求 | 设计落点 | 实现/验证位置 |
| --- | --- | --- |
| 服务名 `mimicai`，Docker 为主 | 产品定位、容器与 CI | `README.md`、`Dockerfile`、`docker-compose.yml` |
| 与 account/notice 相同架构与 common | 系统分层 | `@taicode/common-server`、`@taicode/common-web`、`defineServer` |
| 无登录 | 安全边界 | 管理路由 public + 可选 token |
| 按录制请求/响应与 usage 回放 | 产品定位、指标语义 | `modules/replay`、`helpers/timing.ts`、`helpers/usage.ts` |
| 固定延迟、生成速度控制模拟 | 指标语义 | `TimingProfile`、`expectedLatencyMs`、`expectedGenerationSpeed` |
| 基础探测复用正式协议路径与请求头 | 基础探测与正式请求 | `x-mimicai-baseline: 1`、`ProtocolAdapter` |
| 报告中基础探测曲线并自动扣除 | 报告与校正 | `TestRunRequest`、`modules/report` |
| 报告逐请求落库、运行中实时查看 | 任务生命周期、报告 | `TestRunRequest`、轮询详情页 |
| 报告导出 Markdown 与完整 CSV | 报告与校正 | `/test/run/export` |
| 任务可选已有网关、支持复制、内置自测 | 数据库模型、控制台 | `TestTask`、种子、`/tasks` |
| 网关集中管理名称、加密 API Key、协议地址 | 安全与部署 | `Gateway`、`GatewayEndpoint`、`modules/gateway` |
| 任务仅选择已有网关 | 数据库模型 | `TestTask.gatewayId`、控制台禁用自由地址 |
| 测试任务分步表单 | 控制台模块 | 任务分步创建/编辑弹窗 |
| 测试数据按协议管理、版本化、索引、仓库内置 | 测试数据仓库 | `data/`、`scripts/dataset-index.ts`、`modules/dataset` |
| 测试数据支持导入/上传/官方刷新 | 测试数据仓库 | `/dataset/*`、数据集页面 |
| 不同协议与请求/响应规模的数据矩阵 | 测试数据仓库 | 4 协议 × 5 负载场景 + demo |
| 协议扩展能力为代码扩展 | 协议扩展 | `ProtocolAdapter` + `BUILTIN_ADAPTERS` |
| 指标统一为延迟/生成速度/吞吐速度 | 指标语义 | Prisma、API schema、导出、UI |
| 概览提供接入说明与流程图 | 控制台模块 | `/overview` |
| 请求观测页已删除 | 产品定位 | 控制台导航与路由不提供观测页 |
| 实时监控均匀持续请求并统计最近 n 天 | 实时监控设计 | `Monitor`、`MonitorSample`、`/monitors` |
| 表格使用 common 组件与交互标签规则 | 控制台模块 | `base/data-table`、`base/reference` |
| 关于我们含作者、仓库、版本、许可 | 控制台模块 | `/about` |
| 官方 Actions、无 vendor、无本地临时服务 | 容器与 CI | `.github/workflows`、仓库历史 |

## 12. 架构演进规则

1. **执行统一**：任何新的主动请求类型先判断是否可复用 `ExecutionTarget` 与协议适配器，不在新模块中重写 HTTP 请求。
2. **调度分域**：一次性/定时任务归 `task/runner`，持续采样归 `monitor`，报告归 `report`；避免用模式字符串把三者塞入同一张表。
3. **协议只扩代码**：新协议不进入数据库配置表，不在 UI 中拼接协议差异。
4. **事实不可变**：运行与监控样本是历史事实，配置修改只作用于后续请求；删除定义不能改写历史结果。
5. **先索引后聚合**：实时指标从事实表按索引查询，暂不引入需要双写一致性的汇总表；数据量确实需要预聚合时再通过新 migration 和独立聚合流程引入。
6. **安全默认关闭**：不暴露密钥、不通过宽松 JSON 接受任意执行目标、不对未知协议回退到静默假执行。
7. **可验证交付**：每项功能至少覆盖服务端行为测试、控制台类型检查或浏览器验证；每完成一个完整部分单独提交。
