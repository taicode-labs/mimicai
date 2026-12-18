# MimicAI 整体架构设计

本文档是 MimicAI 的架构基线，覆盖模拟上游、目标网关测试、实时监控、测试数据仓库、实时报告、协议扩展、数据库演进、安全、控制台与交付流程。后续迭代应扩展本文定义的边界与抽象，而不是在路由或页面中堆积特例。具体重构任务和验收顺序见 [`refactoring-roadmap.md`](refactoring-roadmap.md)。

项目目的、端到端测试闭环与产品边界见 [`positioning.md`](positioning.md)；本文专注于支撑这些目标的系统架构与实现约束。

## 1. 产品定位

MimicAI 是一个部署在 AI 网关上游位置的录制回放模拟器，也是一个持续观测网关性能的测试控制台。

它解决四类问题：

1. **稳定模拟 AI 上游**：按录制的请求、响应与 usage 回放各 AI 协议，也支持通用 Prompt 由协议适配器合成合法响应，并通过固定的延迟、生成速度和吞吐速度控制返回节奏。
2. **测量目标网关**：MimicAI 主动向目标网关发送请求，目标网关再把上游指向 MimicAI，从而隔离真实模型服务，围绕网关延迟损失、生成速度损失与吞吐速度损失测量其鉴权、路由、排队、转发与流处理能力。
3. **执行单次或定时测试**：按固定请求数、并发与批前双探测生成可实时查看和导出的报告。
4. **持续观测网关状态**：按均匀时间网格持续发送单请求，滚动统计最近 `n` 天的成功率、延迟与速度。

明确非目标：

- 不代理真实商用模型，不依赖真实 AI 服务完成测试。
- 不提供多租户、登录、用户或权限体系；访问边界由部署网络或外层网关控制。
- 不通过数据库或无代码配置新增协议，协议扩展属于代码扩展。
- 不把实时监控伪装成无限请求数的一次性测试任务。
- 不保留独立请求观测页；请求级事实分别在测试报告和实时监控中呈现。

## 2. 核心概念与指标语义

指标名称在 Prisma schema、服务端 API、OpenAPI 客户端、导出和界面中保持一致，使用模型供应商中立的语义，不绑定某类模型专有术语。

`DatasetResponse.usage`、`ObservationPlan` 与 `ObservationUsage` 只保存
`inputUnits` / `outputUnits`。OpenAI 的 `prompt_tokens`、Anthropic 的
`input_tokens`、Gemini 的 `promptTokenCount` 等字段只存在于协议适配器的原始响应边界，
由适配器映射为统一计量后再进入数据库和指标。

协议描述额外声明展示语义：

```ts
measurement: {
  usageUnit: 'token',          // 机器可读的中立单位标识
  usageLabel: 'Token',         // 用户可见的计量单位
  latencyLabel: '响应延迟',
  streamingLatencyLabel: '首内容延迟',
}
```

数据库与事实层统一使用 `inputUnits` / `outputUnits` 与浮点毫秒数值，不在采集或计算阶段提前取整。
Web、报告和导出展示层自行决定显示精度，并
通过协议描述解释单位，因此支持 Token 的协议显示 `Token/s`，未来使用字符、图片或其他计量的协议
只需在自己的适配器中声明语义，不需要修改数据库字段或前端条件分支。

| 概念 | 字段 | 定义 |
| --- | --- | --- |
| 延迟 | `latencyMilliseconds` | 流式请求从发出到收到首个内容单元的耗时，元数据事件不计入首内容延迟；非流式请求为完整响应到达的耗时。 |
| 总耗时 | `totalDurationMilliseconds` | 请求从发出到响应完全读取的耗时。 |
| 生成速度 | `generationSpeed` | 流式成功请求的 `outputUnits / ((totalDurationMilliseconds - latencyMilliseconds) / 1000)`；非流式或不具备生成阶段的请求为 `null`。 |
| 吞吐速度 | `throughputSpeed` | 成功请求的 `(inputUnits + outputUnits) / ((totalDurationMilliseconds - latencyMilliseconds) / 1000)`，用于衡量排除首段延迟后的内容处理速度。 |
| 实际计划延迟 | `plannedLatencyMilliseconds` | 实际执行的不可变 `SimulationPlan` 中经过抖动采样后的延迟；流式取首内容计划时间，非流式取模拟总时长。 |
| 目标网关延迟损失 | `gatewayLatencyMilliseconds` | `网关空任务损失 + 网关额外载荷损失`，等于 `正式请求延迟 - 实际计划延迟 - MimicAI 自测探测耗时`。 |
| 生成速度损失 | `generationSpeedLoss` | `1 - observedGenerationSpeed / plannedGenerationSpeed` 的带符号比例。 |
| 吞吐速度损失 | `throughputSpeedLoss` | `1 - observedThroughputSpeed / plannedThroughputSpeed` 的带符号比例。 |
| MimicAI 探测服务损失 | `mimicaiServiceLatencyMilliseconds` | 同批批前 MimicAI 自测探测的 `totalDurationMilliseconds`。 |
| 网关空任务损失 | `gatewayEmptyLatencyMilliseconds` | 同批批前 `经目标网关空任务探测耗时 - MimicAI 自测探测耗时`。 |
| 网关额外载荷损失 | `gatewayPayloadLatencyMilliseconds` | `正式请求延迟 - 实际计划延迟 - 经网关空任务耗时`。 |
| 置信区间 | `lowerMilliseconds` / `upperMilliseconds` 等 | 基于完整有效样本方差计算的 95% 置信区间。 |
| 有效性 | `validity` / `validityReasons` | `valid`、`degraded` 或 `invalid`，并给出计划关联、样本量、上下文等判定原因。 |
| 请求吞吐 | `requestsPerSecond` | 正式请求数除以正式请求起止有效耗时；用于报告汇总，并在协议缺少吞吐速度时作为 Turbo 阶梯比较的回退指标。 |

### 结果层级

对目标网关的最终判断只围绕两大类：

1. **延迟损失**：`gatewayLatencyMilliseconds`，表示目标网关给正式请求带来的总延迟损失；
2. **速度损失**：`generationSpeedLoss` 与 `throughputSpeedLoss` 两项，分别衡量生成阶段速度和整体吞吐相对不可变模拟计划的下降。

生成速度损失和吞吐速度损失采用不同计算口径，必须分别保留和展示，不能合并成一个复合速度值。MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失是延迟损失的测算依据和拆分诊断：它们需要完整存储、可查询并带置信区间，但不与目标网关的三项核心结果并列，也不属于速度损失。

### 现行最终测量模型

每批正式请求发送前，先并发执行经目标网关空任务探测与 MimicAI 自测探测；两条探测完成后再发送本批正式请求。本批共享这组基线，探测不占用正式请求的并发额度。探测与正式请求必须同协议、同模型、同方法、同路径、同流式方式、同阶段上下文、同并发和同连接模式，不要求拥有相同的语义请求摘要 `requestDigest`。目标网关的核心结果固定为延迟损失、生成速度损失与吞吐速度损失；生成与吞吐速度损失直接比较正式请求实测速度与实际执行的不可变模拟计划，不增加直连正式请求副本。启动预检默认 `100` 组、最多 `8` 组并发推进，只验证链路，不进入损耗公式。Turbo 以吞吐速度 P50 为主判据，缺失时回退请求吞吐；出现失败、连续两级下降或达到并发上限时停止。

> 用户可见统一称为“损耗测算”；内部模块和代码符号继续沿用 `attribution`、`attributeMeasurement` 与 `analyzeObservations`。

```text
plannedLatencyMilliseconds = streaming
  ? plan.timing.latencyMilliseconds
  : plan.timing.totalDurationMilliseconds

directMimicAIProbeDurationMilliseconds =
  directMimicAIProbe.totalDurationMilliseconds
gatewayProbeDurationMilliseconds =
  gatewayProbe.totalDurationMilliseconds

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

- `ComparisonGroup` 表示一个对照批次：两条批前探测与共享该基线的一批正式请求。同批正式请求共享探测基线，正式请求级损耗与速度损失逐条计算，批次级基线分布按 `ComparisonGroup` 去重。
- 实验单元仍按阶段、并发、连接方式、协议、方法、路径、流式方式与语义请求摘要 `requestDigest` 分组，用于报告聚合；损耗公式只读取同一批次关联的探测与正式请求，不跨批借样本。
- 启动预检组使用 `ComparisonGroupPurpose.Startup`，只验证链路，不进入损失公式；正式与监控请求使用 `ComparisonGroupPurpose.Measurement`。
- 触发方式 `manual` / `schedule` 是逐请求事实 `Observation.trigger`，不进入实验单元键或上下文摘要。实时监控的定时采样与手动立即采样统一使用 `stage=monitor`；覆盖率按 `trigger` 区分定时与手动样本。
- 损耗测算使用不可变 `SimulationPlan` 中实际执行的节奏，不读取任务或监控配置中的期望值。请求头只影响模拟数据面的输入，不是报告扣减来源。
- 目标网关延迟损失、生成速度损失与吞吐速度损失保留正负号，并同时输出 95% 置信区间、样本量、批前探测离散度、`methodologyVersion`、`validity` 与原因。
- 至少需要 3 条具备完整批前对照的正式请求。探测缺失或失败、计划关联无效或上下文不匹配时，对应正式请求不参与损耗统计；完整样本不足时标记为无效，不伪造 0 损失。
- 网关空任务损失与 MimicAI 探测服务损失是批次级测算基线，完整对照中的基线分布按 `ComparisonGroup` 去重；目标网关延迟损失、额外载荷损失、生成速度损失与吞吐速度损失按正式请求计数。
- 非流式请求的 `latencyMilliseconds` 等于 `totalDurationMilliseconds`，没有独立的生成阶段，因此生成速度与吞吐速度为空。
- `inputUnits` 与 `outputUnits` 优先来自录制或协议响应中的 usage；缺少 usage 时分别按请求文本与响应文本估算。
- 失败请求不计算网关延迟与速度，保留测试客户端从目标网关实际收到的状态码、错误码、请求/响应大小、总耗时和诊断 `details`。不要求网关透传上游状态码、错误体或错误语义；网关对上游错误的重写、归一化和包装属于正常转发行为，不作为测试目标或质量判定项。
- 原始观测事实不保存由当前算法推导出的网关延迟或速度损失；报告、监控与导出共享同一次 `analyzeObservations` 结果，版本化派生结果写入 `AnalysisResult`。
- 毫秒在数据库、API、模拟计划和计算链路中保持浮点精度；只有展示层负责格式化。

## 3. 系统架构

运行时由一个统一 Docker 镜像提供管理 API、回放数据面和控制台静态文件，PostgreSQL 是唯一业务状态存储。

```mermaid
flowchart LR
  console["控制台<br/>React + @taicode/common-web"]
  api["管理 API<br/>Fastify + @taicode/common-server"]
  scheduler["调度器"]
  executor["统一请求执行器"]
  adapters["ProtocolAdapter 注册表"]
  gateway["被测 AI 网关"]
  replay["MimicAI 回放数据面"]
  db[(PostgreSQL)]
  dataset["官方数据仓库<br/>data/index.json"]

  console --> api
  api --> db
  api --> dataset
  scheduler --> executor
  executor --> adapters
  executor --> gateway
  gateway --> replay
  replay --> db
  replay --> adapters
  executor --> db
```

### 服务端模块

```text
packages/server/source/
  modules/
    gateway/    网关、协议入口、AES-256-GCM 密钥、内部连接解析
    dataset/          官方数据目录、内置安装、刷新与上传
    dataset-revision/ 不可变数据集版本、条目与响应事实
    timing-preset/    延迟、生成速度与抖动预设
    replay/           请求匹配、数据集回放、合成计划与即时基础响应
    execution/  ExecutionTarget、HTTP 执行、空任务探测、指标计算
    measurement/ 单调时钟、样本统计、置信区间与带符号损耗测算
    observation/ 统一观测事实、流式事件、实验单元与分析快照持久化
    simulation/ 不可变 SimulationPlan、完整性校验与计划注册表
    experiment/ 版本化 ExperimentSpecification 与持久化边界
    instrumentation/ 队列、事件循环、定时漂移与写入延迟采样
    task/       测试任务定义、Cron 时间计算、引用校验
    runner/     运行快照、并发执行、逐请求落库、统一调度器
    monitor/    持续监控定义、固定网格采样、滚动窗口统计、留存清理
    report/     实时聚合、报告详情、Markdown/CSV 导出
  protocols/    ProtocolAdapter 接口、四种内置协议与 BUILTIN_ADAPTERS
  helpers/      usage、SSE、matcher、统计、时序与数据目录纯函数
  plugins/      回放数据面协议路由
  stores/       Prisma 客户端、数据库种子与类型边界
```

### 控制台模块

控制台统一使用 `@taicode/common-web` 与 `@taicode/common-base` 的布局和组件，不复制独立视觉实现。

主要页面：

- `/overview`：指标、测试流程图、上游接入说明与资源入口。
- `/gateways`：网关名称、加密 API Key 与各协议入口。
- `/tasks`：可点击分步表单、手动/单次/Cron 任务、复制与 MimicAI 内置自测。
- `/monitors`、`/monitors/:monitorId`：实时监控管理与最近 `n` 天分析。
- `/reports`、`/reports/:runId`：报告列表与运行中可实时查看的独立报告页。
- `/datasets`：按协议管理、安装、刷新、上传测试数据。
- `/timing-presets`：时延预设。

## 4. 统一请求执行抽象

测试任务和实时监控都遵循“按协议向一个已配置网关发出一条请求”，因此必须复用同一执行器和协议适配器，不能各自复制 HTTP、鉴权或路径逻辑。

### ExecutionTarget

```ts
interface ExecutionTarget {
  gatewayId: string
  gatewayName: string
  gatewayBaseUrl: string
  apiKey: string
  protocol: string
  model: string
  prompt: string | null
  datasetRevisionId: string | null
  datasetName: string | null
  streaming: boolean
  timeoutMilliseconds: number
  timing: SimulationTiming
}
```

`ExecutionTarget` 是单次请求的中性快照。配置关联使用稳定 ID，名称只用于界面展示与历史快照。协议由 `gatewayEndpointId` 对应的入口解析，路径与请求体由该协议的代码适配器生成；任务和监控定义都不保存自由路径。`apiKey` 只存在于执行期内存，不写入 `ExperimentRun.environment`、`Observation`、报告、日志或导出。执行器先向模拟数据面申请不可变 `SimulationPlan`，取得包含实际抖动结果、生成时长、输出单位与完整性摘要的计划，再通过协议适配器的关联策略传递计划 ID。

计划绑定校验请求语义，不要求目标网关原样保留传输控制字段。协议、方法、路径和流式方式单独比较；请求体摘要只覆盖模型、消息、工具等语义内容，顶层 `stream` 与 `stream_options` 等字段不参与摘要。同一份 `requestDigest` 用于计划绑定、数据集匹配和实验单元；批前探测与正式请求必须同协议、同模型、同方法、同路径、同流式方式、同阶段上下文、同并发和同连接模式，不要求空任务与正式请求具有相同请求体摘要。因此网关合法补齐 `stream_options.include_usage` 等参数不会导致 `PLAN_BINDING_MISMATCH`，而模型、消息或工具参数发生变化仍会被拒绝。

计划是否真正执行以 MimicAI 内部的 `SimulationPlanRegistry` 为事实源。执行器在响应结束后查询计划状态，只有 `claimedTimeMilliseconds` 非空才认为计划关联有效。目标网关返回的 `x-mimicai-planned` 与 `x-mimicai-plan-id` 只写入诊断详情，网关剥离、改写或保留这些响应头都不会影响有效测量；请求未到达数据面、计划仍为 `prepared` 时，即使上游返回 200 或伪造计划响应头，关联也无效并记录 `PLAN_ASSOCIATION_INVALID`。

统一执行结果 `ExecutedRequest` 包含：

- 时间：`startedTime`、`finishedTime`；
- 请求：`method`、`path`、`requestBytes`；
- 响应：`statusCode`、`responseBytes`、`succeeded`、`errorCode`；
- 原始指标：`latencyMilliseconds`、`totalDurationMilliseconds`、`inputUnits`、`outputUnits`、`generationSpeed`、`throughputSpeed`；Turbo 正式请求同时记录所在 `concurrency`；
- 观测上下文：阶段、批次、并发、连接模式、协议、路径、流式方式与唯一的语义请求摘要 `requestDigest`；
- 执行计划：计划 ID、协议、来源、流式方式、实际节奏、过期时间与关联是否有效；
- 扩展诊断：`details`。

`Observation.trigger` 在写入时记录请求是由手动操作还是调度触发；它不进入 `ExecutedRequest` 的测量上下文，因此不会把同一监控的定时与手动样本拆成不同实验单元。

### 回放来源与协议合成

任务与实时监控有两种正式请求来源，二者共享同一条目标网关链路与同一套节点控制：

1. **数据集版本回放**：选择测试数据时发送 `x-mimicai-dataset` 与 `x-mimicai-dataset-revision-id`，按协议、请求内容、模型与会话游标匹配不可变录制条目，并按录制 usage 回放。未匹配时继续保持 `MIMICAI_ON_MISS` 定义的 `404` 或最近条目行为。
2. **通用 Prompt 合成回放**：未选择测试数据时，执行器通过 `ProtocolAdapter.buildTaskRequest()` 构造协议请求，并携带 `x-mimicai-synthetic: 1`。回放数据面识别该标记后调用同一适配器的 `buildSyntheticResponse()`，返回该协议合法的 JSON 或 SSE 响应与 usage，再经过时延预设、请求级覆盖、延迟和生成速度调度。

合成回放不会伪造数据集名称、版本或条目响应头，而是返回 `x-mimicai-source: synthetic`。只有携带 `x-mimicai-synthetic: 1` 且未指定数据集版本的请求才进入合成分支；缺少该标记且未匹配的普通请求仍返回 `NO_MATCHING_ENTRY`，避免静默吞掉错误请求。四种内置协议均覆盖 JSON 与 SSE 合成响应，任务和实时监控的通用 Prompt 流程由 `synthetic-replay.test.ts` 端到端验证。

### 测试任务执行流水

1. 创建 `ExperimentRun` 时固化不可变 `ExperimentSpecification`、实际环境快照与摘要，状态为 `Pending`。
2. 后台执行器将运行转为 `Running` 并记录开始时间。
3. 运行开始时按 `startupComparisonGroupCount` 执行 `ComparisonGroupPurpose.Startup` 预检组，每组同时发送经目标网关空任务探测与 MimicAI 自测探测；启动预检只验证链路，不进入损失公式。
4. 每批正式请求发送前创建一个 `ComparisonGroupPurpose.Measurement` 对照批次，先并发执行经目标网关空任务探测与 MimicAI 自测探测，再按配置并发发送本批正式请求；本批共享这组基线。固定并发与 Turbo 每个并发级别使用相同规则。
5. 每条正式请求先申请不可变 `SimulationPlan`，再以 `Observation` 与 `ObservationEvent` 保存原始事实。
6. 固定并发模式只有一个正式阶段，并按 `concurrency` 划分为一个或多个请求批次；Turbo 模式从 `concurrency` 开始，每级并发翻倍，以吞吐速度 P50 为主判据，缺少吞吐速度时回退请求吞吐；出现失败、连续两级下降或达到并发上限时停止。
7. 每个请求完成后立即写入统一 `Observation`，并记录本次运行的 `trigger`；报告与监控读取原始事实后按实验单元实时进行损耗测算，并以 `inputDigest` 幂等写入版本化 `AnalysisResult`，不等待最终汇总结果。
8. 正式请求至少一条成功则运行标记为 `Success`，全部失败为 `Failed`，主动取消为 `Cancelled`。

服务启动时，遗留的 `Pending`、`Running` 运行会被标记为 `Failed` 并注明服务重启中断，避免幽灵运行永久占用任务。

## 5. 批前空任务对照

空任务探测不增加独立空接口，因为真实 AI 网关通常不会为 MimicAI 暴露额外路径。探测复用当前协议的正式路径、模型、流式设置、鉴权头和该协议必需的最小参数，并携带：

```text
x-mimicai-empty-task: 1
```

数据面在进入数据集匹配和模拟节奏前识别该请求头，并调用对应协议适配器立即返回合法最小响应。探测必须同时校验状态、响应头、Content-Type 和协议响应体，任一校验失败都将该探测标记为失败。

每个测量批次的链路关系固定为：

```text
经目标网关空任务探测 -------------> 目标网关 -> MimicAI -> 目标网关
MimicAI 自测探测 -------------------------> MimicAI --------->
随后本批正式请求 -----------------> 目标网关 -> MimicAI -> 目标网关
```

两条探测使用同一协议、模型与流式方式并同时发出；完成后再发送本批正式请求。这样既保留当下基线，也不让探测请求与被测负载争抢网关并发：

1. `mimicaiServiceLatencyMilliseconds`：MimicAI 自测探测的总耗时，即 MimicAI 探测服务损失；
2. `gatewayEmptyLatencyMilliseconds`：同一空任务经过网关后相对直连新增的耗时；
3. `gatewayPayloadLatencyMilliseconds`：正式负载相对经网关空任务新增的耗时；
4. `gatewayLatencyMilliseconds`：前两类网关损失之和。

`startupComparisonGroupCount` 默认和推荐值为 `100`，由 `startup-comparison-policy.ts` 控制，最多同时推进 8 个启动组。启动组使用 `ComparisonGroupPurpose.Startup`，不参与损耗测算。正式与监控请求使用 `ComparisonGroupPurpose.Measurement`；至少 3 条具备完整批前探测的正式请求才可形成有效损耗，同批任一侧探测缺失、失败或上下文不一致时，对应正式请求只保留原始事实，不进入公式。完整对照中的批次级基线分布按 `ComparisonGroup` 去重。

## 6. 协议扩展

协议行为只存在于代码注册表，不进入数据库配置或数据索引。

```ts
interface ProtocolAdapter {
  readonly descriptor: ProtocolDescriptor
  resolvePath(input: ProtocolPathInput): string
  matchPathVariants(path: string): readonly string[]
  inspectRequest(input: ProtocolRequestInput): ProtocolRequestObservation
  parseResponse(input: ProtocolResponseInput): ProtocolResponseObservation
  prepareSseResponse(input: ProtocolSseResponseInput): SseEvent[]
  collapseStream(events: readonly SseEvent[]): unknown
  sseEventWeight(event: SseEvent): number
  buildTaskRequest(input: TaskRequestInput): TaskRequest
  buildBaselineRequest(input: BaselineRequestInput): BaselineRequest
  buildBaselineResponse(input: BaselineInput): BaselineResponse
  buildSyntheticResponse(input: SyntheticResponseInput): SyntheticResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
}
```

`packages/server/source/protocols/index.ts` 中的 `BUILTIN_ADAPTERS` 是唯一协议注册点，当前登记：

- `openai-chat-completions`
- `openai-responses`
- `anthropic-messages`
- `google-gemini`

当前能力：

- `ProtocolDescriptor` 提供协议 ID、标题、说明与标准入口路径；
- `resolvePath()` 根据模型、流式方式与录制路径生成正式请求路径；
- `matchPathVariants()` 声明同一协议下可互相匹配的路径变体；
- `inspectRequest()` 识别模型、流式方式、请求文本、最后一条用户消息与会话 ID；
- `parseResponse()` 解析该协议的 usage 与响应文本；
- `prepareSseResponse()` 把非流式响应转换为该协议的 SSE，或在录制流缺少 usage 时按协议补齐；
- `collapseStream()` 把该协议的 SSE 折叠回非流式响应；
- `sseEventWeight()` 按该协议的增量事件结构计算回放调度权重；
- `buildTaskRequest()` 只使用中性的模型、流式方式、Prompt 与可选录制请求体；
- `buildRequestHeaders()` 生成协议对应的 API Key 鉴权头；
- `buildBaselineRequest()` 与 `buildBaselineResponse()` 生成最小合法探测报文；
- `buildSyntheticResponse()` 为通用 Prompt 生成符合协议的合法 JSON 或 SSE 响应与 usage。

新增协议流程：

1. 在 `protocols/definitions/` 实现 `ProtocolAdapter`。
2. 登记到 `BUILTIN_ADAPTERS`。
3. 添加请求识别、请求构造、响应解析、SSE 转换/折叠/权重、鉴权、最小探测响应、通用合成响应和协议路径测试。
4. 添加对应测试数据并执行 `pnpm run data:build`。

约束：

- `data/index.json` 不能声明新协议，只能引用已注册协议 ID；
- 用户上传的数据集版本必须声明或推断到已注册协议；
- 任务、监控与网关入口遇到未注册协议直接拒绝，不保留 fallback；
- 公共回放层只负责 SSE framing，不能识别或猜测任何供应商的响应结构；
- 任务、监控、执行器、报告和控制台不按供应商编写分叉条件。

## 7. 调度与实时监控

测试任务定义与实时监控定义使用不同领域模型。任务是一次运行定义，监控是持续采样定义；把两者合并会混淆循环语义、窗口统计和报告生命周期。

### 测试任务调度

任务支持三种模式：

| 模式 | 语义 |
| --- | --- |
| `manual` | 仅手动运行，不设置 `nextRunTime` |
| `once` | 启用后在 `nextRunTime` 触发一次，随后停用 |
| `cron` | 启用后按 5 段 Cron 表达式计算下一次触发时间 |

统一调度器每秒检查到期的任务与监控。任务已有 `Pending` 或 `Running` 运行时，调度触发会跳过该任务，避免重复运行。

### 实时监控模型

`Monitor` 只保存名称、监控调度窗口和不可变实验规格引用：

- `experimentSpecificationId` 固化网关入口、模型、数据集、时延预设、流式方式、超时与启动对照预检组数；
- `intervalMilliseconds`、`windowDays` 定义均匀采样间隔与滚动分析窗口；
- `enabled`、`nextSampleTime`、`lastSampleTime`、`lastStatus`、`lastErrorCode` 保存调度游标与最近状态。

监控原始样本与测试运行共享 `Observation`：空任务探测写入 `phase=Probe`，正式采样写入 `phase=Monitor`，两者通过 `comparisonGroupId` 固化同批对应关系。`phase` 各自从 `0` 编号，避免探测数量影响正式样本顺序；`AnalysisResult` 保存按窗口与方法版本生成的派生结果。详情 API 返回 `probeSamples` 与 `monitorSamples`，每条样本使用 `phase=probe|monitor` 区分来源。

### 固定网格调度

实时监控不是“请求完成后 sleep 固定间隔”，而是维护持久化的均匀时间网格：

```text
next = previousGrid + interval
如果 now 已超过多个网格点：
  skipped = floor((now - previousGrid) / interval) + 1
  next = previousGrid + skipped * interval
```

行为约定：

1. 同一监控同一时刻最多一个采样任务，进程内作业与 `AbortController` 防止重叠。
2. 请求耗时超过采样间隔时，直接跳到未来网格点，不补发积压请求。
3. 服务启动时，把已启用但错过游标的监控对齐到当前时间，不补发停机期间样本。
4. 手动“立即采样”只执行一次即时作业，不移动已启用的自动网格。
5. 停用后不再自动采样，重新启用会把下一次采样对齐到当前时间并重新执行启动预检。
6. 服务重启、监控重新启用或采样间隔变化时重新执行启动预检；目标入口、模型、数据集版本或流式方式变化后，旧上下文样本不会被新周期复用；已有历史样本不改写。
7. 监控与任务一样支持通用 Prompt；未选择数据集版本时按当前协议合成合法响应并应用监控配置的期望节奏。

### 监控批前探测

1. 每个监控启动周期先执行 `startupComparisonGroupCount` 个 `Startup` 预检组，写入 `Observation(phase=Probe, monitorId=...)`；预检只验证链路，不进入损失公式。
2. 每次采样（含定时采样与立即采样）创建新的 `Measurement` 批次，先并发发送经目标网关空任务探测与 MimicAI 自测探测，再发送正式采样。定时与手动采样使用同一 `stage=monitor` 上下文，只通过 `Observation.trigger` 区分触发方式。
3. 监控查询首先给出目标网关延迟损失、生成速度损失与吞吐速度损失及 95% 置信区间与有效性；MimicAI 探测服务损失、网关空任务损失和网关额外载荷损失作为延迟测算拆分同步保留。
4. 探测失败、完整样本不足或上下文不匹配时，对应单元标记为无效并给出原因，不使用历史值或 0 代替。

### 监控失败语义

必须区分两类失败：

| 失败类型 | 是否创建正式样本 | 状态变化 |
| --- | --- | --- |
| 目标解析失败：缺少网关、缺少协议入口、API Key 无法解密等 | 否 | 更新 `lastStatus=Error`、`lastErrorCode`、`lastSampleTime`，并推进下一次网格 |
| 已构造请求后的失败：非 2xx、连接错误、超时、取消 | 是 | 创建正式失败样本，更新 `lastStatus=Failed` 与错误码 |

目标解析失败是“没有形成请求”的监控状态事件，不能伪造一条 latency 为 0 或空内容的样本。

### 滚动窗口统计

查询监控详情时可指定最近 `windowDays` 天，服务端实时读取该监控的 `Observation`，调用统一损耗测算核心并刷新 `AnalysisResult` 后聚合：

- 正式样本总数、成功数、失败数、成功率；
- 经目标网关空任务探测量、MimicAI 自测探测量与成功率；
- 目标网关延迟损失、生成速度损失、吞吐速度损失与 95% 置信区间；
- 原始延迟、平均生成速度、平均吞吐速度与端到端总耗时；
- 用于解释延迟损失的 MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失；
- 各实验单元的有效性与原因；
- 输出计量与请求/响应流量；
- 错误码计数；
- 自适应时间桶趋势，桶宽在 1 小时到 7 天之间选择，最多 60 个桶；
- 主图默认展示目标网关延迟损失 P50/P95、生成速度损失 P50/P95 与吞吐速度损失 P50/P95；MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失默认隐藏，可通过公共图例开启；
- 最近样本预览与空任务探测样本。

监控窗口详情按请求窗口读取 `Observation(monitorId, startedTime)` 并持久化版本化 `AnalysisResult`；监控列表使用 `MonitorListProjection` 保存摘要、覆盖率与紧凑趋势，避免列表查询随样本量线性读取。投影是读模型，不替代原始观测事实。

### 留存与删除

- `MIMICAI_MONITOR_RETENTION_DAYS` 默认 `90`，同时限制监控可查询窗口上限。
- 调度器每小时清理早于留存期的 `Observation` 与关联分析结果。
- 删除监控定义会级联删除该监控拥有的观测和分析结果，控制台确认框明确提示。
- 修改监控配置不修改已有样本；已记录样本在留存期内保持事实不变。

## 8. 报告与导出

报告的数据源是统一 `Observation` 表，通过 `runId` 与 `phase=Probe|Formal` 区分阶段；服务层映射为统一的 `phase=probe|formal` 契约返回。一批正式请求与批前的两条探测通过 `comparisonGroupId` 建立对照关系；只有正式请求通过 `unitId` 进入实验单元，经目标网关空任务探测与 MimicAI 自测探测都不单独形成实验单元。

运行中查看：

- 页面按 2 秒间隔静默刷新运行状态、指标与样本；
- 经目标网关空任务探测、MimicAI 自测探测与正式请求分阶段保存和过滤；
- 报告预览限制为最近部分数据，避免大运行拖慢渲染；
- 完整 CSV 导出从数据库读取全部阶段的所有请求。

报告展示：

- 运行状态与不可变配置快照；
- 目标网关延迟损失、生成速度损失与吞吐速度损失；
- 原始延迟、生成速度与吞吐速度；
- 作为延迟测算诊断的 MimicAI 探测服务损失、网关空任务损失与网关额外载荷损失；
- Turbo 阶梯压测的逐级并发、吞吐变化、最大稳定并发与停止原因；
- 正式请求、经目标网关空任务探测和 MimicAI 自测探测的逐条明细；
- 延迟校正公式与失败原因。

导出格式：

- **Markdown**：任务与运行摘要、关键指标、配置和校正公式；
- **CSV**：全部请求的阶段、对照批次、顺序、时间、协议、路径、大小、状态、原始指标、实际计划值、同批探测耗时、目标网关延迟损失、生成速度损失、吞吐速度损失、延迟拆分诊断、有效性、方法版本、usage、错误码与 `details`。

报告详情、汇总、Markdown 与 CSV 共享同一次 `analyzeObservations` 结果，并使用 `AnalysisResult` 保存带 `methodologyVersion` 与 `inputDigest` 的版本化快照，不在展示层重复实现损耗测算公式。

从任务列表运行后，控制台自动导航到对应 `/reports/:runId`。任务快照和运行报告独立于任务当前配置，后续修改或删除任务不会改写历史运行。

## 9. 测试数据仓库

官方仓库目录：

```text
data/
  index.json
  protocols/
    <protocol-id>/
      <dataset-name>/
        <semver>/
          dataset.json
```

### 索引与版本控制

`data/index.json` 是官方唯一入口，包含：

- `schemaVersion`；
- 仓库级 SemVer 版本；
- 数据集列表；
- 每条数据的 `id`、`name`、`title`、`protocol`、`version`、相对 `file`；
- `sha256`、请求/响应大小、模型、标签与条目数。

约束：

- 协议 ID 必须是 `BUILTIN_ADAPTERS` 中已登记的值；
- 数据集名称、协议和版本必须与 `dataset.json` 一致；
- `sha256` 按 `dataset.json` 原始文件字节计算；
- 同一数据集新版本使用新目录，不覆盖已发布版本；
- 索引选择最新 SemVer；相同版本但哈希变化会被识别为内容更新。

### 官方数据矩阵

当前官方索引版本为 `2026.12.15`，包含 32 个数据集：

- 4 种协议各 1 个 `demo`；
- 4 种协议各 7 个标准负载场景：`tiny`、`prompt-32k`、`output-1k`、`balanced`、`heavy`、`agent-cache`、`agent-heavy`。

标准负载矩阵由 `scripts/generate-official-datasets.mjs` 生成，`scripts/dataset-index.ts` 重建索引并在 CI 执行 `data:check`。

### 数据来源

1. **内置**：读取 `MIMICAI_DATA_DIR` 中的索引与 `dataset.json`。
2. **官方远端**：读取 `MIMICAI_OFFICIAL_DATASET_URL`，按索引解析相对文件 URL 并校验哈希与元数据。
3. **用户上传**：将完整条目集合写入 PostgreSQL 的不可变 `DatasetRevision`，协议必须已注册。

安装到数据库的是数据集版本、条目与响应事实；官方仓库本身继续承担可审计、可版本化的静态数据源角色。

## 10. 数据库设计与演进

数据库使用 PostgreSQL + Prisma。原则是“稳定领域维度强类型、协议差异 JSON 化、逐请求事实可回溯、运行时只暴露最终语义模型”。

### 核心模型

| 模型 | 职责 | 关键约束 |
| --- | --- | --- |
| `Dataset` | 协议相关数据集 | `name` 唯一 |
| `DatasetRevision` | 不可变数据版本 | `(datasetId, revisionNumber)`、`(datasetId, version)`、`(datasetId, sha256)` 唯一，记录协议、大小、模型与条目数 |
| `DatasetEntry` | 单条录制的请求身份与标签 | `(revisionId, sequence)` 唯一；随 revision 删除级联 |
| `DatasetResponse` | 单条录制的响应、流、usage 与录制时延 | `entryId` 唯一；随条目删除级联 |
| `TimingPreset` | 可复用浮点毫秒延迟、生成速度及抖动预设 | `name` 唯一 |
| `Gateway` | 被测目标网关 | `name` 唯一，API Key 只保存密文 |
| `GatewayEndpoint` | 某网关在某协议下的入口 | `(gatewayId, protocol)` 唯一；随网关删除级联 |
| `ExperimentSpecification` | 不可变、版本化完整实验规格 | 稳定列只保存版本、摘要与引用键；`requestConfiguration`、`executionConfiguration`、`measurementConfiguration` 为严格校验 JSON；`(lineageId, version)` 与 `(lineageId, digest)` 唯一 |
| `TestTask` | 测试任务定义 | 引用 `experimentSpecificationId`；`mode` 与 `enabled/nextRunTime` 负责调度 |
| `ExperimentRun` | 单次运行与生命周期 | 固化实验规格、环境快照与摘要；`trigger` 使用统一 `ExecutionTrigger`；`taskId` 仅在任务删除后置空 |
| `ComparisonGroup` | 启动预检或正式测量批次的对照关系 | 引用运行或监控；`purpose` 区分 `Startup` 与 `Measurement`；一组包含两条空任务探测及共享该基线的一批正式请求 |
| `ExperimentUnit` | 报告聚合使用的可比实验单元 | `(runId, key)` 唯一；空任务探测不占用单元，正式请求按上下文共享单元 |
| `Observation` | 请求身份、执行上下文、触发方式、对照批次与结果状态 | `(runId, phase, sequence)`、`(monitorId, phase, sequence)`、`scopeKey` 与 `(comparisonGroupId, probeEndpoint)` 唯一；`trigger` 不进入上下文摘要；不保存损耗测算派生字段 |
| `ObservationPlan` | 请求实际关联的不可变模拟计划 | `observationId` 唯一；按计划 ID 查询关联有效性 |
| `ObservationTiming` | 请求端时延与流式关键时间点 | `observationId` 唯一；时间字段全部以 `Milliseconds` 结尾 |
| `ObservationUsage` | 协议中立的输入输出计量与速度 | `observationId` 唯一；只保存 `inputUnits`、`outputUnits` 与速度 |
| `ObservationIssue` | 单条请求的结构化告警或错误 | `(observationId, sequence)` 唯一；按错误码查询 |
| `ObservationEvent` | 流式到达时间线 | `(observationId, sequence)` 唯一；毫秒偏移使用浮点值 |
| `InstrumentSample` | 仪器健康与自校准 | 按角色与时间记录事件循环延迟、定时漂移、队列深度与写入延迟 |
| `AnalysisResult` | 版本化派生分析结果主体与完整 JSON 快照 | `(subjectKind, subjectId, windowDays, methodologyVersion, inputDigest)` 唯一；支持事实变化或算法升级后追加版本 |
| `AnalysisValidityReason` | 分析有效性原因 | `(analysisResultId, sequence)` 唯一 |
| `MimicaiServiceLatencyAnalysis` | MimicAI 探测服务损失、区间与样本统计 | `analysisResultId` 唯一 |
| `GatewayEmptyLatencyAnalysis` | 网关空任务损失、区间与样本统计 | `analysisResultId` 唯一 |
| `GatewayPayloadLatencyAnalysis` | 网关额外载荷损失、区间与样本统计 | `analysisResultId` 唯一 |
| `GatewayLatencyAnalysis` | 目标网关延迟损失、区间与样本统计 | `analysisResultId` 唯一 |
| `GenerationSpeedLossAnalysis` | 生成速度损失、区间与样本统计 | `analysisResultId` 唯一 |
| `ThroughputSpeedLossAnalysis` | 吞吐速度损失、区间与样本统计 | `analysisResultId` 唯一 |
| `Monitor` | 持续监控定义与游标 | 引用 `experimentSpecificationId`；`enabled/nextSampleTime` 用于调度，原始样本引用同一 `Observation` |
| `MonitorScheduleInterval`、`MonitorGap` | 监控启停区间与压缩后的未采样区间 | 支撑固定网格槽位计算，不伪造观测样本 |
| `RunListProjection`、`MonitorListProjection` | 列表页预计算投影 | 摘要与紧凑趋势独立缓存，不改变原始事实 |

有限状态统一使用数据库枚举，所有业务时间使用 `TIMESTAMPTZ(3)`，持续时间与延迟使用浮点毫秒。任务与监控只通过 ID 引用可复用配置；不可变 `ExperimentSpecification` 固化实验语义，其中稳定关联进入强类型列，协议请求参数进入 `requestConfiguration`，负载与连接策略进入 `executionConfiguration`，节奏、启动对照预检与损耗测算输入进入 `measurementConfiguration`。三块 JSON 都由应用侧严格 schema 校验并参与规格摘要，因此新增协议字段只需要调整代码模型，不需要为每种协议扩充数据库列。`ExperimentRun.environment` 继续保存实际执行环境与摘要。这样删除或改名可复用配置不会悄悄改写历史事实，也不能通过名称建立脆弱关系。

### 建模约定

1. **按业务边界拆表**：只共享身份与关联键；请求身份、模拟计划、时延、用量、问题、事件、响应内容和分析结论分别落表，避免把不同生命周期与查询语义的数据混在一个宽表里。
2. **名称表达完整语义**：除 `ID`、`API`、`URL`、`SHA-256`、`JSON` 等稳定技术术语外不使用缩写，例如使用 `ExperimentSpecification`，不使用 `ExperimentSpec`。
3. **字段名携带单位**：时间类数值使用 `Milliseconds`，体积类数值使用 `Bytes`；比率字段以 `Ratio` 结尾，抖动比例使用 `Jitter`，计量字段保持 `Units`。
4. **字段分组与排序稳定**：每个模型先标量后关系；标量按“标识与引用 → 配置、上下文与状态 → 事实、指标与结果 → 时间”分组，关系按“上游引用 → 自有关系”分组；组间使用空行并以字段名长度从短到长排列，同长按字母序；约束统一按 `@@unique`、`@@index` 分组。
5. **聚合不跨生命周期**：`ExperimentSpecification` 作为不可变规格聚合保留；列表投影只保存读模型结果，原始事实与派生分析继续分层。
6. **扩展配置 JSON 化**：仅把需要外键、唯一约束、索引或稳定查询的字段落为强类型列；协议参数、负载策略、测量策略等可演进配置放入边界清晰的 JSON，并由代码侧 schema 校验。
7. **干净最终状态**：不保留历史兼容列、别名或旧迁移；首个初始化迁移由 Prisma 根据最终 schema 直接生成。

### 索引设计

- `GatewayEndpoint(protocol)`：按协议能力筛选网关。
- `DatasetRevision(protocol)`、`DatasetEntry(revisionId, requestPath, requestModel)`、`DatasetEntry(sessionId)`：数据筛选与回放匹配。
- `TestTask(enabled, nextRunTime)`、`Monitor(enabled, nextSampleTime)`：到期调度查询。
- `ExperimentSpecification(gatewayEndpointId)`、`ExperimentSpecification(datasetRevisionId)`：规格引用校验与数据使用统计。
- `ExperimentRun(createdTime)`、`ExperimentRun(status)`、`ExperimentRun(taskId, createdTime)`、`ExperimentRun(experimentSpecificationId)`：报告列表、过滤、分页与规格追踪。
- `Observation` 的 `(runId, phase, sequence)`、`(monitorId, phase, sequence)` 与 `scopeKey` 唯一键：统一事实的幂等写入。
- `Observation(runId, startedTime)`、`Observation(monitorId, startedTime)`、`Observation(unitId, startedTime)`、`Observation(monitorId, phase, contextDigest, startedTime)`、`Observation(monitorId, phase, trigger, startedTime)`：实时报告、滚动窗口、实验单元、监控上下文与触发覆盖率查询。
- `AnalysisResult(subjectKind, subjectId, computedTime)`、`AnalysisResult(monitorId, windowDays, computedTime)`：按主体读取最新版本与历史重算结果。

### 扩展规则

1. **协议不新增表或列**：新协议只新增并登记 `ProtocolAdapter`，并扩展 `ExperimentRequestConfigurationSchema`；数据库只保存协议 ID、通用 JSON 配置与中性逐请求事实，不为单个供应商新增配置列、同义列或自由路径列。
2. **跨协议指标保持中性**：新增模型能力时，优先复用 `latencyMilliseconds`、`totalDurationMilliseconds`、`generationSpeed`、`throughputSpeed`、`outputUnits` 与 `details`，不为供应商新增同义列。
3. **任务与监控分域**：新增周期/调度语义时先判断是否属于现有领域；若语义不同，新建领域模型，不向 `TestTask` 堆叠模式字符串。
4. **事实先落明细**：请求和样本逐条持久化，报告与监控按索引查询；不先引入需要双写一致性的汇总表。
5. **干净基线与单向演进**：项目尚无已发布版本，初始化 migration 直接由 Prisma 根据最终 schema 生成；首次正式发布后，结构变化才通过新 migration 前进。
6. **运行时无旧兼容层**：当前代码、接口、导出和界面只暴露最终语义字段；不为已移除页面、旧路由或旧字段保留静默别名。
7. **配置与事实分离**：配置修改只影响后续执行；历史 `ExperimentRun`、`ExperimentUnit`、`Observation` 与 `AnalysisResult` 不因任务、监控或网关改名而重写。
8. **显式删除拥有关系**：删除监控定义会同时删除其样本；这是明确的用户操作，不通过“保留历史”口径掩盖。
9. **时间统一**：持续时间、延迟与事件偏移统一使用浮点毫秒，不在采集或计算阶段截断；墙钟时间使用带时区 `DateTime`，API 输出 ISO 8601 字符串。
10. **不堆叠宽表**：新增数据先判断它属于身份、执行上下文、测量结果、诊断还是派生结论；生命周期或查询模式不同的数据拆分为独立一对一/一对多关系。
11. **命名与单位可审计**：非专有名词不缩写，带单位的数值字段直接在名称中声明 `Milliseconds`、`Bytes` 等单位，避免 schema 中的隐形约定。

## 11. 安全与部署

### 网关 API Key

- 使用 AES-256-GCM 加密，密文与认证参数编码后写入 `Gateway.apiKeyCiphertext`。
- 未配置 `MIMICAI_ENCRYPTION_KEY` 时，在 `MIMICAI_STATE_DIR/encryption.key` 生成权限 `0600` 的随机密钥文件。
- 多实例部署必须显式共享同一个 32 字节密钥。
- 管理 API 只返回 `apiKeySet: boolean`，不存在读取明文、密文或可逆内容的接口。
- 只有网关服务内部的 `resolveConnection()` 在执行请求时解密，密钥不进入运行快照、报告、导出和错误日志。
- 密钥无法解密时，任务与监控解析目标失败；监控只记录错误状态，不发出伪造请求。

### 访问边界与引用保护

- 系统不内置登录。
- `MIMICAI_ADMIN_TOKEN` 可保护管理 API；回放数据面 `/v1/*`、`/v1beta/*` 与 `/health` 保持目标网关可访问。
- 删除网关前检查任务与监控引用，并由数据库 `Restrict` 约束兜底。
- 内置网关和 MimicAI 内置自测任务只读，但可以运行与复制。
- 回放数据面未知或未匹配请求返回明确错误码，不暴露堆栈和密钥。
- 上传数据只接受已注册协议，避免用数据内容定义执行能力。

### Docker

- 多阶段构建顺序固定：安装依赖、生成 Prisma 客户端、构建服务端与 OpenAPI、生成控制台客户端、构建控制台。
- 生产镜像由 Supervisord 同时运行 API 与 Nginx，且只暴露 Nginx 的 `8080` 端口；Nginx 把 `/api/*` 转发到管理 API，把 `/v1*` 与 `/v1beta*` 转发到模拟数据面，其余请求返回静态控制台。
- 容器入口先等待数据库、执行可选的 `prisma migrate deploy`，再启动 API 与 Nginx。
- Compose 提供 PostgreSQL、健康检查、`mimicai-state` 持久卷和单一外部端口映射。
- 镜像内置 `/health` 健康检查。

### CI 与发布

- `.github/workflows/ci.yml`：构建工作区、校验官方数据索引、lint、执行 migration 与服务端 PostgreSQL 测试。
- `.github/workflows/test-build-image.yml`：构建生产镜像并验证 API、控制台和 Nginx 产物。
- `.github/workflows/release-image.yml`：在 GitHub Release 发布后构建并推送多架构 GHCR 镜像。
- 全部工作流只使用 GitHub 官方托管 runner，不配置自建 runner。
- 依赖直接使用 npm 发布的 `@taicode/common-*` 包，仓库中不保存依赖副本。
- 本地临时服务配置不进入仓库历史，CI 不依赖开发机环境。

## 12. 控制台设计与交互规范

控制台必须与 account/notice 保持同一工程风格，优先复用 `@taicode/common-web` 能力和本地薄包装。

### 布局与组件

- 统一使用 `ManageLayout`、`ManageContent`、`SurfaceCard`、`Stat`/`StatGroup`。
- 表单使用 common 的 `Field`、`Label`、`Input`、`NativeSelect`、`Switch`、`Dialog`、`Alert` 和 `LoadingButton`。
- 图标统一使用 Lucide，不在按钮中手绘复杂 SVG。
- 操作、状态、空态、加载态和确认弹窗统一使用 common 组件。
- 主题切换弹窗使用紧凑宽度，主题显示为 `Neutral`、`Blue`；仅在非默认主题时显示底部「恢复默认」。

### 表格规则

所有业务表格通过 `packages/console/source/base/data-table` 包装 common `DataTable`。

- 只把高频辨识与比较字段放在默认列，长文本、原始标识、哈希、完整说明放入可展开/可显示列或引用详情。
- 协议、网关、测试数据、时延预设使用 `ReferenceTag` 交互标签，点击查看元数据并支持复制标识。
- 可交互元素遵守 common 交互规则：行操作用 `ListAction`/`ListActions`，启停用 `Switch`，状态用 `StatusText`，不把可点击文本伪装成静态正文。
- ID 使用 `IdCell`，日期、字节、延迟和速度使用统一格式函数。
- 操作列固定在右侧，可隐藏列不隐藏操作列；长内容使用截断与 `title`，不把表格撑成文本堆叠。
- 支持列设置、排序、筛选、分页/加载状态与空态。

### 分步表单

- 测试任务为 5 步：基础、网关、请求、负载、调度。
- 实时监控为 4 步：基础、网关、请求、节奏。
- 步骤导航直接可点击切换，不要求只能线性前进。
- 「下一步」只校验当前步骤字段。
- 最终提交校验全部字段；若失败，自动切到首个含错误字段的步骤并聚焦错误项。
- 网关、协议、模型、测试数据、时延预设联动时自动清理不兼容选择。
- 新建任务或监控时直接选择一个「网关 + 协议入口」；默认优先包含 `openai-chat-completions` 的第一个网关，否则选择第一个可用入口。
- 提交时只发送 `gatewayEndpointId`、`datasetRevisionId`、`timingPresetId` 等稳定 ID；协议、网关和名称由服务端解析，不在请求体里重复传递。
- 详情页后台轮询只替换只读数据快照，不重新初始化已打开的编辑表单；仅在弹窗打开、关闭或编辑目标变化时重置步骤与字段，避免后台刷新打断用户输入。

### 可扩展表单注册

- 请求内容预览由 `request-content-registry.ts` 驱动。协议合成、流式回放、非流式回放、混合回放和未知录制回放各自声明 `matches`、标题、徽章、说明和指标；新增请求类型只增加注册定义，公共 `RequestContentPreview` 不增加类型分支。
- 任务调度由 `schedule-modes.ts` 与 `schedule-controls.tsx` 驱动。每个调度定义声明字段、校验、摘要、启用说明和提交载荷；服务端 `modules/task/schedule-modes.ts` 使用对应注册表处理 normalize、下一次运行时间和运行后推进。
- 调度配置以一个完整面板呈现：顶部显示当前模式、状态与启用开关，中部选择模式并填写对应字段，底部显示最终计划摘要。手动模式使用紧凑说明行，不使用大块 `Alert`。
- 时延预设使用紧凑摘要组件展示名称与解析后的延迟、速度及抖动，不再重复长段自然语言提示。

### 导航与页面职责

- 侧栏分组：运行、配置；底部单独提供 GitHub「开源仓库」外链。
- 概览承载指标、接入说明与流程图，是首次打开默认页。
- 网关管理与任务管理分离；测试任务只能选已有网关。
- 任务运行后自动进入对应报告页。
- 报告是独立详情页，运行中自动刷新。
- 实时监控是独立条目，详情页在启用时自动刷新。
- 请求观测页及其导航、路由和 API 已移除，不保留空壳入口。
- 关于项目页面不单独占路由，作者、版本、许可与技术栈信息保留在仓库中，控制台只提供直达入口。

## 13. 需求追踪矩阵

| # | 需求或明确决定 | 设计落点 | 实现与验证位置 |
| --- | --- | --- | --- |
| 1 | 项目名 `mimicai` | 产品定位 | 根 `package.json`、镜像名、控制台标题 |
| 2 | 按录制请求、响应和 usage 模拟 AI 上游 | 产品定位、回放数据面 | `modules/replay`、`modules/dataset-revision`、`helpers/usage` |
| 3 | 用固定延迟、生成速度和吞吐速度控制节奏 | 指标语义 | `TimingPreset`、不可变 `SimulationPlan`、`helpers/timing` |
| 4 | 主要使用方式为 Docker | 安全与部署 | `Dockerfile`、`docker-compose.yml`、`docker/*` |
| 5 | 与 account/notice 相同的 common 架构，无登录 | 控制台与服务端架构 | `@taicode/common-server`、`@taicode/common-web`、public 路由、`ManageLayout` |
| 6 | 开源仓库，不使用自建 Actions | CI 与发布 | `.github/workflows` 全部使用官方托管 runner |
| 7 | 移除第三方 vendored 依赖，使用已发布 npm 包 | CI 与依赖 | `package.json` 直接引用 `@taicode/common-*`、`pnpm-lock.yaml` |
| 8 | 仓库历史不保留临时本地服务记录 | 版本与发布 | 未推送提交历史已清理，CI 不依赖本机服务 |
| 9 | 编写 README、Dockerfile、lint/test/build/release CI | 文档与交付 | `README.md`、`Dockerfile`、`.github/workflows/*.yml` |
| 10 | 新建与编辑任务使用易配置的分步表单 | 控制台分步规范 | `TaskFormDialog`、五步导航与逐步校验 |
| 11 | 步骤导航可点击切换且提交能定位错误步骤 | 控制台分步规范 | 任务/监控 `openStep()` 与 `form.trigger()` |
| 12 | 测试数据按协议管理并支持横向扩展 | 数据仓库、协议架构 | `data/protocols/*`、`ProtocolAdapter` |
| 13 | 官方测试数据仓库带索引、版本与校验 | 数据仓库 | `data/index.json`、`data/protocols/*/*/*/dataset.json`、`scripts/dataset-index.ts` |
| 14 | 官方仓库地址可配置且默认指向本仓库 | 数据仓库 | `DEFAULT_OFFICIAL_DATASET_URL`、`MIMICAI_OFFICIAL_DATASET_URL`、Compose |
| 15 | 支持内置安装、官方刷新和用户上传 | 数据仓库 | `/dataset/*`、`DatasetService`、数据集上传弹窗 |
| 16 | 不同协议提供不同请求/响应大小的数据矩阵 | 数据仓库 | 4 协议 × 8 数据集，共 32 个；`scripts/generate-official-datasets.mjs` |
| 17 | 协议扩展是代码扩展，不是无代码配置 | 协议扩展 | `BUILTIN_ADAPTERS`、`ProtocolAdapter`、注册表校验 |
| 18 | 网关可命名并集中管理 API Key 与协议入口 | 网关管理 | `Gateway`、`GatewayEndpoint`、`/gateway/*`、`/gateways` |
| 19 | 每个网关统一保存 API Key，各协议分别配置地址 | 网关管理 | `Gateway.apiKeyCiphertext`、`GatewayEndpoint` |
| 20 | API Key 必须加密且不存在任何读取接口 | 安全与部署 | AES-256-GCM、`apiKeySet`、`GatewayService.resolveConnection()`、网关测试 |
| 21 | 新建任务只能选择已有网关 | 任务管理 | `TestTask.experimentSpecificationId -> ExperimentSpecification.gatewayEndpointId`、任务表单协议入口下拉 |
| 22 | 支持手动、单次和 Cron 定时任务 | 任务调度 | `TestTask.mode/cron/nextRunTime`、调度器、任务测试 |
| 23 | 系统始终内置一个自测任务与默认自身监控 | 种子与测试 | `builtin-tasks`、`builtin-monitors`、`builtin-gateways`、`builtin-dataset-revisions`、`builtin.test.ts` |
| 24 | 支持基于当前任务复制创建新任务 | 任务管理 | 任务复制入口、独立副本名称、定时副本默认停用 |
| 25 | 概览展示指标、流程示意图和接入说明 | 控制台 | `/overview`、`OverviewPage`、接入步骤与上游地址复制 |
| 26 | 删除多余的请求观测页 | 最终信息架构 | 路由、导航与 `/replay/summary/get` 均已移除，测试覆盖 404 |
| 27 | 空任务探测不使用单独空接口 | 批前对照 | 正式协议路径 + `x-mimicai-empty-task: 1` + `ProtocolAdapter` |
| 28 | 报告以目标网关延迟损失、生成速度损失与吞吐速度损失为核心结论，并保留延迟测算拆分 | 报告与指标 | 批前双探测、带符号损耗测算、95% 置信区间、报告图表 |
| 29 | 启动时预检链路，每批正式请求发送前重新执行对照探测 | 批前对照 | `startupComparisonGroupCount` 启动预检仅为 `Startup`；每批正式请求前发送双探测 `Measurement` 组并共享基线 |
| 30 | 逐请求记录详细信息并支持运行中实时查看 | 报告架构 | 统一 `Observation` / `ObservationEvent` 即时写入，版本化 `AnalysisResult` 按需聚合，详情页轮询 |
| 31 | 报告使用独立页面，运行中也可查看 | 控制台 | `/reports/:runId`、`ReportDetailPage` |
| 32 | 运行任务后自动跳转到对应报告 | 任务交互 | `/tasks` 调用 `/test/task/run` 后导航到 `/reports/:runId` |
| 33 | 处理中的报告自动无感刷新 | 实时报告 | 列表/详情轮询与请求序号隔离，不闪屏重载 |
| 34 | 报告支持 Markdown 和详细 CSV 导出 | 报告导出 | `/test/run/export`、「导出报告」下拉菜单 |
| 35 | 手动标签放在报告名称后 | 控制台表格 | `ReportTable` 名称行内标签 |
| 36 | 指标统一命名为延迟、生成速度、吞吐速度 | 数据库与接口 | Prisma schema、schema、OpenAPI、导出、UI 统一字段 |
| 37 | 数据库按最终状态重新建模，避免页面与底层语义错位 | 数据库设计 | 任务/监控引用不可变 `ExperimentSpecification`，规格引用入口、数据版本与预设；有限状态使用数据库枚举；时间统一 `TIMESTAMPTZ(3)`，延迟使用浮点毫秒 |
| 38 | 数据库只保存中性定义，协议能力通过代码横向扩展 | 数据库演进 | `GatewayEndpoint.protocol`、代码中登记的 `ProtocolAdapter`、中性指标列、逐请求事实表 |
| 39 | 任务执行与协议处理做好统一抽象 | 执行架构 | `ExecutionTarget`、`ExecutedRequest`、统一 executor、`ProtocolAdapter` |
| 40 | 表格不应把大量静态文本堆在一起 | 控制台表格 | common `DataTable`、列设置/固定、详情列、截断与格式化 |
| 41 | 可交互字段遵守 common 交互标签规则 | 控制台引用 | `ReferenceTag`、`GatewayReference`、`ProtocolReference`、`DatasetReference`、`DatasetRevisionReference`、`TimingPresetReference` |
| 42 | 数据集表格区分状态、引用、规模与操作 | 控制台 | `DatasetTable` 重排、引用标签、状态列、固定操作列 |
| 43 | 侧栏名称应为「时延预设」 | 信息架构 | `/timing-presets` 导航、页面标题、文档 |
| 44 | 主题名不使用第三方品牌词 | 主题设置 | 主题显示为 `Neutral`、`Blue` |
| 45 | 主题弹窗过宽、恢复默认位置尴尬 | 主题设置 | 紧凑宽度、仅在非默认主题时显示底部操作 |
| 46 | 项目说明不单独占页面，侧栏直达开源仓库 | 控制台 | 侧栏「开源仓库」外链、`project-info.ts` |
| 47 | 新增实时监控，均匀采样并统计最近 `n` 天 | 实时监控 | `Monitor`、统一 `Observation` 与版本化 `AnalysisResult`、固定网格调度、滚动窗口 API |
| 48 | 实时监控应有独立列表与趋势详情 | 控制台 | `/monitors`、`/monitors/:monitorId`、监控图表与样本表 |
| 49 | 实时监控支持启停、编辑、立即采样与删除 | 监控管理 | `/test/monitor/*`、监控控制器与确认弹窗 |
| 50 | 服务停机或超时不补发积压请求 | 固定网格调度 | `nextGridTime()`、`reconcileSchedules()`、监控测试 |
| 51 | 目标解析失败不能伪造请求样本 | 监控失败语义 | `recordTargetError()`、`monitor.test.ts` 专项测试 |
| 52 | 监控样本按留存期清理并可配置 | 留存设计 | `MIMICAI_MONITOR_RETENTION_DAYS`、`cleanupExpired()`、留存测试 |
| 53 | 前面全部需求逐项复核并沉淀为设计文档，每个独立部分单独提交 | 文档与交付规范 | `docs/architecture.md`、需求矩阵、按功能拆分的 Git 提交 |
| 54 | 不选择测试数据时，通用 Prompt 也必须可用 | 回放来源与协议合成 | `buildSyntheticResponse()`、`x-mimicai-synthetic: 1`、`synthetic-replay.test.ts` |
| 55 | 任务和监控配置的期望节奏必须真实作用于模拟数据面 | 统一请求执行 | 执行器先申请不可变 `SimulationPlan`，协议适配器关联计划 ID；模拟数据面按实际计划执行，合成回放端到端测试校验延迟与生成速度 |
| 56 | 新建任务和监控应优先生成可直接使用的协议默认值 | 控制台分步表单 | `defaultGatewayEndpoint()`：优先包含 `openai-chat-completions` 的第一个网关，否则第一个可用入口 |
| 57 | 后台轮询不得重置已打开的编辑表单或打断用户输入 | 控制台异步刷新 | 监控弹窗仅按打开状态与编辑目标初始化，详情轮询保留当前步骤与字段 |
| 58 | 吞吐速度应包含输入与输出计量，并扣除首段延迟 | 指标语义 | `inputUnits`、`throughputSpeed`、报告与监控统计 |
| 59 | 测试任务支持 Turbo 阶梯压测以找出最大负载能力 | 压测执行 | `ExperimentSpecification.executionConfiguration.turbo`、阶梯并发执行、停止判定与 Turbo 报告汇总 |
| 60 | 任务、监控通过稳定 ID 引用可复用配置，不保存脆弱名称关系 | 数据库设计 | `TestTask/Monitor -> experimentSpecificationId`；`ExperimentSpecification` 强类型引用 `gatewayEndpointId`、`datasetRevisionId`，`measurementConfiguration` 固化时延预设 ID 与生效节奏值 |
| 61 | 任务与监控表格拆分协议、请求参数和状态 | 控制台表格 | 协议独立列、请求配置 `{...}` 展开、完成状态独立列 |
| 62 | 报告与监控图表合并同类指标并允许点击图例切换系列 | 控制台图表 | `InteractiveChartLegend`、合并延迟/速度图表、成功率图表 |
| 63 | 空任务探测与正式样本的顺序号互不干扰 | 监控事实模型 | 统一 `Observation` 使用 `(monitorId, phase, sequence)` 唯一键按阶段独立编号，并通过 `comparisonGroupId` 绑定同批关系 |
| 64 | 网关、任务和监控分步表单复用同一套步骤导航和完成态语义 | 控制台表单 | 共享 `FormStepNavigation`，仅真实校验通过的步骤显示完成 |
| 65 | 原始观测、流式事件与派生分析分层，避免派生值污染事实 | 数据库设计 | 原始事实写入 `Observation`，计划、时延、用量、问题和事件分别落子表，带符号损耗测算和置信区间写入版本化 `AnalysisResult` 及其分类子表 |
| 66 | 数据库按业务拆表，完整命名并显式声明单位 | 数据库设计 | `DatasetEntry/DatasetResponse`、`Observation*`、`AnalysisResult*` 按生命周期拆分；非专有名词不缩写，单位使用 `Milliseconds`、`Bytes` 等后缀 |
| 67 | 每批正式请求前先执行一组双探测并共享基线，输出目标网关延迟损失、生成速度损失与吞吐速度损失，并保留延迟拆分诊断 | 测量架构 | `ComparisonGroup`、`executeProbeRequest()`、`attributeMeasurement()`、`measurement.test.ts`、`monitor.test.ts` |
| 68 | 启动预检与正式测量分离，启动预检不得进入损失公式 | 测量架构 | `ComparisonGroupPurpose.Startup|Measurement`、`startup-comparison-policy.ts` |
| 69 | 请求内容预览必须可由注册表扩展，新增类型不改公共组件分支 | 控制台架构 | `request-content-registry.ts`、`RequestContentPreview` |
| 70 | 任务调度模式必须由前后端注册表驱动，新增模式不改公共条件链 | 调度架构 | `base/schedule-modes.ts`、`schedule-controls.tsx`、`modules/task/schedule-modes.ts`、`schedule-modes.test.ts` |

## 14. 交付验证基线

提交前在仓库根目录执行以下验证；涉及 PostgreSQL 的测试使用独立测试 schema，不接触运行环境数据。

```text
pnpm lint
pnpm test
pnpm build
pnpm run data:check
docker compose config --quiet
```

交付时还需验证：

- 使用生产 `Dockerfile` 构建镜像，并确认 API `/health` 与控制台首页健康；
- 真实浏览器覆盖任务运行自动跳转、报告列表与详情实时刷新、监控启停/采样/编辑/删除、官方数据刷新与导出入口；
- 至少检查桌面宽度与 `390px` 移动宽度下的页面溢出、弹窗、表格和操作可用性；
- 浏览器 console 无未处理的错误。

## 15. 架构约束与迭代检查表

后续提交应满足：

- [ ] 新主动请求优先复用 `ExecutionTarget`、统一执行器和协议适配器。
- [ ] 新协议只增代码实现、测试与数据，不进入数据库配置表。
- [ ] 协议参数、执行策略与测量策略放入 `ExperimentSpecification` 的边界 JSON，由代码侧严格 schema 校验；不要为单个协议扩数据库列。
- [ ] 新指标优先使用中性语义；协议专有行为放入 `ProtocolAdapter`，结构化观测问题放入 `ObservationIssue`，只有非结构化扩展上下文才放入 `Observation.metadata`，流式时间线放入 `ObservationEvent`。
- [ ] 任务、监控和报告各自保持清晰领域边界，不用模式字符串硬塞进同表。
- [ ] 经目标网关空任务探测、MimicAI 自测探测、正式请求和监控样本先落 `Observation` 与独立事实子表，再按 `ComparisonGroup` 进行损耗测算；派生结果写入版本化 `AnalysisResult` 及其子表，不把损耗测算值写回事实，也不提前引入双写汇总。
- [ ] 新数据按业务生命周期拆表；非专有名词不缩写，带单位的数值字段显式包含 `Milliseconds`、`Bytes` 等单位后缀；同模型字段按类别与功能分段，段内短字段在前、长字段在后。
- [ ] 首次正式发布前，初始化 migration 必须从最终 schema 由 Prisma 生成；首次正式发布后，结构变化只追加新 migration。
- [ ] 运行时不为已删除的旧路由、旧字段或旧页面保留静默兼容层。
- [ ] API Key 永不出现在查询结果、快照、日志或导出中。
- [ ] 空任务探测继续复用正式协议路径与 `x-mimicai-empty-task: 1`。
- [ ] 通用 Prompt 继续经过 `ProtocolAdapter.buildSyntheticResponse()` 与 `x-mimicai-synthetic: 1`，不新增空接口或静默吞掉未匹配请求。
- [ ] 执行器必须继续先申请并由协议适配器关联不可变 `SimulationPlan`；计划关联只以内部注册表状态为准，目标网关响应头仅作诊断，损耗测算不使用期望值或响应头回退。
- [ ] 持续时间、延迟和事件偏移在采集、存储、计算与 API 中保持浮点毫秒；只有展示与明确导出格式可以按场景格式化。
- [ ] 每批正式请求发送前必须并发执行经目标网关空任务探测与 MimicAI 自测探测；探测与本批正式请求保持协议、模型、流式方式和实验上下文一致，不要求探测与正式请求具有相同的语义请求摘要 `requestDigest`；启动预检不得进入损耗公式。
- [ ] 手动与调度只是 `Observation.trigger`，不得进入实验单元键；同一监控的定时与手动采样必须共享同一 `stage=monitor` 上下文，并各自在采样前执行一组双探测。
- [ ] 监控目标解析失败只记录状态，不创建伪造样本。
- [ ] 表格、弹窗、标签、状态和操作继续使用 common 组件与交互规则。
- [ ] 新功能补充服务端测试、控制台类型检查或真实浏览器回归。
- [ ] CI 只使用官方托管 runner，依赖从 npm 安装，不引入本地或 vendored 替代实现。
- [ ] 每完成一个独立功能或文档部分，单独提交 commit。
