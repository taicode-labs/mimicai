# MimicAI 架构设计

本文描述 MimicAI 的当前实现与设计约束，不记录历史方案、迁移兼容或已完成任务清单。产品目标与测量模型见 [`positioning.md`](positioning.md)，剩余工作见 [`roadmap.md`](roadmap.md)。

## 1. 运行架构

MimicAI 通过一个统一生产镜像交付，PostgreSQL 是唯一业务状态存储。

当前单实例进程中包含以下逻辑角色：

- 管理 API；
- 模拟上游数据面；
- 测试与监控执行器；
- 任务、监控调度器；
- 观测采集与读取侧损耗测算；
- 控制台静态资源。

生产容器内由 Supervisord 启动 API 与 Nginx。Nginx 监听容器唯一端口 `8080`，按请求路径分流：

| 外部路径 | 内部目标 |
| --- | --- |
| `/api/*` | 管理 API，转发时去掉 `/api` |
| `/health` | 管理 API 健康检查 |
| `/v1*`、`/v1beta*` | 模拟上游数据面 |
| 其余路径 | 控制台 SPA |

```mermaid
flowchart LR
  browser["控制台"] --> nginx["Nginx :8080"]
  gateway["目标 AI 网关"] --> nginx
  nginx -->|"/api/*、/health"| api["Fastify 管理 API"]
  nginx -->|"/v1*、/v1beta*"| replay["模拟上游数据面"]
  nginx -->|"其余路径"| console["控制台静态资源"]

  api --> db[(PostgreSQL)]
  replay --> db
  scheduler["调度器"] --> executor["统一执行器"]
  executor --> gateway
  gateway --> replay
  executor --> pipeline["观测队列与批写"]
  replay --> pipeline
  pipeline --> db
  api --> analysis["读取侧损耗测算"]
```

当前所有逻辑角色共享一个 Node 进程，适合单实例和受信网络部署。进程拆分、数据库租约和多实例执行不是当前能力，已登记在 [`roadmap.md`](roadmap.md)。

## 2. 服务端模块

```text
packages/server/source/
  modules/
    gateway/          网关、协议入口、API Key 加密与连接解析
    dataset/          官方数据索引、内置安装、刷新与上传
    dataset-revision/ 不可变数据版本、条目与响应事实
    timing-preset/    延迟、生成速度和抖动预设
    protocol/         代码协议注册表与协议元信息
    replay/           计划认领、请求匹配、数据集回放与协议默认响应
    execution/        ExecutionTarget、请求构造、计划关联、正式/探测执行与健康见证
    measurement/      单调时钟、样本统计、置信区间与损耗测算
    simulation/       不可变 SimulationPlan、校验与一次性计划注册表
    specification/       版本化 TestSpecification 与严格校验
    observation/      观测队列、原始事实持久化与读取侧分析
    instrumentation/  事件循环、定时漂移、队列与写延迟采样
    task/             任务定义与调度模式
    runner/           运行快照、固定/Turbo 执行、调度与取消
    monitor/          监控定义、窗口聚合、固定网格采样与留存清理
    report/           报告编排、分析快照读取、请求查询与 Markdown/CSV 导出
  protocols/          ProtocolAdapter、内置协议与 BUILTIN_ADAPTERS
  shared/             跨领域纯函数与中立协议类型，不承载业务规则
  plugins/            HTTP 数据面挂载与启动期种子同步
  stores/             Prisma 客户端、数据库访问与持久化基础设施
  services/           领域服务的组合注册表
  configs/            运行时配置定义
  server.ts           defineServer 组合根
```

服务端职责保持纵向边界。任务和监控不复制协议、执行或指标逻辑；报告和导出不复制损耗公式。模块内部再按职责拆分查询、聚合、序列化、计划、请求构造与执行编排，避免服务文件同时承担业务编排和底层纯函数。

静态边界由 [`architecture.test.ts`](../packages/server/source/architecture.test.ts) 约束：

- `shared/` 只能保存跨领域基础设施，不得反向依赖业务模块或组合根；
- `protocols/` 只实现协议适配，不得依赖业务服务、HTTP 插件或服务器入口；
- `modules/` 不得依赖 `server.ts`、`services/`、`plugins/` 或 `index.ts` 等组合根；
- `modules/` 之间通过显式服务接口或公共模块入口协作，不通过路由注册和插件装配传递业务状态；
- 不再建立 `helpers/` 一类跨领域杂项目录，纯函数进入对应领域或 `shared/`。
- 测试与目标文件同目录，使用 `<name>.test.ts` 命名；不建立集中存放单元测试的 `test/` 目录。

## 3. 统一请求执行与模拟计划

任务和实时监控都遵循同一模型：向一个已配置网关入口发送一条正式协议请求。

### 3.1 ExecutionTarget

`ExecutionTarget` 是一次请求的中性执行快照：

```ts
interface ExecutionTarget {
  gatewayId: string
  gatewayName: string
  gatewayBaseUrl: string
  apiKey: string
  requestProtocol: string
  model: string
  prompt: string | null
  requestDatasetRevisionId: string | null
  requestDatasetName: string | null
  responseSource: 'generated' | 'sample'
  responseSampleId: string | null
  timingPresetId: string | null
  streaming: boolean
  timeoutMilliseconds: number
  timing: SimulationTiming
}
```

`apiKey` 只在执行期内存中存在，不进入运行快照、观测、报告、日志或导出。`requestProtocol` 是客户端发往目标网关的协议，由网关入口决定；请求数据集只控制客户端请求体，其协议必须与 `requestProtocol` 相同。响应来源与请求数据集解耦：`generated` 由 MimicAI 按实际上游路由协议生成合法响应，`sample` 则绑定一个声明了响应协议与响应体的不可变样本。样本协议可以等于或不同于请求协议，用于验证目标网关是否进行协议转换。

协议路径与请求体由 `ProtocolAdapter` 根据入口、模型和当前响应能力生成，任务与监控不保存自由路径或全局响应方式。当前正式请求、批前探测、健康见证和监控采样统一使用流式请求，因此任务与监控配置不再保存 `streaming` 字段；`ExecutionTarget.streaming` 只作为内部能力 边界保留。

### 3.2 不可变 SimulationPlan

所有正式请求、监控样本和空任务探测在发送前都会申请一份 `SimulationPlan`：

1. 执行器按配置和时延预设采样本次延迟、抖动、生成速度、输出单位与持续时间；
2. 模拟模块计算计划摘要并登记为 `prepared`；
3. 执行器通过 `ProtocolAdapter.applyRequestControl` 同时写入 `mimicai-task-id`、`mimicai-plan-id` 请求头，并在请求消息列表最前方插入一条只含保留控制标记的独立用户消息；
4. 模拟数据面合并请求头与消息标记两类证据，按该计划执行，并将其标记为 `claimed`；
5. 执行器结束后查询内部计划注册表，确认计划确实被认领且上下文一致。

计划身份分别冻结任务、客户端请求协议、响应来源、可选的样本协议与条目以及时延预设：

```ts
interface SimulationPlan {
  id: string
  taskId: string | null
  requestProtocol: string
  responseSource: 'generated' | 'sample' | 'emptyTask'
  expectedResponseProtocol: string | null
  requestDatasetEntryId: string | null
  responseSampleId: string | null
  timingPresetId: string | null
  createdTime: string // ISO 8601
  expireTime: string // ISO 8601
  // 完整性摘要与已经解析的执行快照
  specificationDigest: string
  timing: SimulationPlanTiming
  payload: unknown
  seed: string
  integrity: string
}
```

所有协议统一使用两种并列的定位通道：

- **请求头**：`mimicai-task-id` 与 `mimicai-plan-id`，HTTP 名称按规范大小写不敏感；
- **独立用户消息**：在请求消息列表最前方插入一条只含 `[[mimicai-control:v1:<payload>]]` 的合成用户消息，由 `ProtocolAdapter` 按各协议的消息结构注入、识别和整条移除；如果目标网关把它与相邻消息合并，则退化为只删除其中的标记文本。

目标网关只要能保留任一种完整通道，MimicAI 就能认领计划，因此不会因为网关删除自定义请求头或把请求转换到另一协议而失去关联。多个通道同时出现时必须一致；半个请求头、损坏的保留标记或互相冲突的控制值都返回 `INVALID_REQUEST_CONTROL`。`[[mimicai-control:` 为保留前缀，普通用户内容不能手工伪造。

数据面先通过实际入站路由解析 `responseProtocol`。入站协议的 `ProtocolAdapter.inspectRequestControl` 合并所有控制证据；数据面再原子校验计划存在、完整、未过期且任务 ID 一致。只有指定样本计划额外要求 `expectedResponseProtocol === responseProtocol`。自动生成计划不绑定预期响应协议，而是用实际入站协议的 `ProtocolAdapter` 构造合法响应，因此网关把 Chat Completions 转成 Responses 或 Messages 后再到达 MimicAI 也能正常执行。控制标记会在生成默认响应、计算 usage 与写入业务观测前由 `stripRequestControl` 完整移除。方法、具体路径、模型、请求体摘要、字段规范化以及流式方式都不参与计划身份匹配。目标网关对模型、消息结构、路径或协议的合法改写不会阻断计划执行。请求数据集条目、响应样本、时延预设、解析后的时延、抖动、生成速度和响应内容全部留在内部 `SimulationPlan`，不会写进业务请求，也没有查询参数或普通请求体字段覆盖入口。

报告与监控只读取实际执行计划，不读取任务配置中的期望值。计划关联以内部注册表的认领状态为准，不依赖目标网关回传任何私有响应头。未认领、重复使用或上下文不匹配时，请求记录 `PLAN_ASSOCIATION_INVALID` 且不参与损耗测算。

### 3.3 计划来源与协议默认响应

数据面只执行计划注册表里由服务端创建的计划，不再根据请求内容选择回放方式。计划来源只有三种：

| 计划来源 | 创建者 | 数据面行为 |
| --- | --- | --- |
| `generated` | 正式任务、监控、网关测试或无计划接入请求 | 按实际入站协议生成合法 JSON/SSE 响应与 usage |
| `sample` | 指定响应样本的正式任务、监控或网关测试 | 仅在实际入站协议与样本协议一致时回放冻结样本 |
| `emptyTask` | 任务和监控的双探针 | 立即返回冻结在计划内的协议最小合法响应 |

计划创建时已经决定响应来源，数据面不再读取请求端提供的“合成”“空任务”或数据集标记。任务配置阶段会校验请求数据集协议与网关入口协议一致，并校验指定响应样本的响应体确实符合其声明协议；样本协议与请求协议不要求相同。

指定样本计划在认领前比较样本协议与实际入站协议。不一致时返回 `RESPONSE_PROTOCOL_MISMATCH`，计划保持未消费状态，请求记为 `measurement_invalid`，不会被归因成目标网关不可用。自动生成计划不保存预期响应协议，由实际入站协议决定输出结构。观测与报告分别保存请求协议、样本期望响应协议和实际响应协议，不能用其中一个字段代替另外两个。

两类定位通道只允许关联已有计划，不能携带或覆盖响应来源；查询参数和普通请求体字段同样不参与响应来源判断。每个 `ProtocolAdapter` 都提供该协议的默认合法响应；既没有完整控制通道、也没有残缺保留标记的请求使用服务端固定的快速响应策略生成临时计划，因此目标网关默认探活不会报错，同时请求端仍无法控制数据集、响应样本、时延或速度。只携带一个定位头、保留标记损坏或多个通道冲突会返回 `INVALID_REQUEST_CONTROL`，携带伪造或不存在的计划 ID 时不会降级到默认响应，而是直接拒绝。

当前版本的计划执行链路只支持流式响应。受控请求如果在到达 MimicAI 时要求非流式，会在认领计划前返回 `UNSUPPORTED_RESPONSE_MODE`，且不会消费计划。这个限制只位于协议适配器的响应能力边界：`ProtocolAdapter` 继续保留流式与非流式接口，未来支持非流式时补充对应渲染实现即可，不需要修改任务、监控、控制通道或计划身份模型。没有任何控制通道和保留标记的协议默认响应仍保持各协议自身的正常响应能力，以兼容网关接入探活。

### 3.4 执行流水

测试任务执行顺序：

1. 固化不可变 `TestSpecification`、环境快照和 `TestExecution`；
2. 根据 `startupComparisonGroupCount` 执行启动预检，只验证链路；
3. 为正式批次创建 `ComparisonGroup`，先并发执行两条批前探测；
4. 两条探测完成后，按当前并发发送本批正式请求；
5. 每个请求依次申请计划、发送、记录原始事实并进入观测队列；
6. 报告按观测事实实时测算，不等待整个任务结束；
7. 运行结束后写入最终状态。

服务启动时，遗留的 `Pending` 或 `Running` 运行会被标记为失败并注明服务重启中断，避免永久占用任务。

所有执行器出站请求固定使用 `fresh-connection`：传输层显式设置 `reset` 销毁请求完成后的底层 socket，并限制每个客户端连接最多承载一次请求。任务、监控、批前探测、健康见证与网关连接验证都不复用 TCP/TLS 连接，避免连接池预热和复用状态污染延迟、耗时与速度测量。

## 4. 测量与分析

### 4.1 原始事实与对照关系

每次请求统一写入 `Observation`，只保存身份、上下文、状态和基础大小信息；不同生命周期的事实拆到子表：

- `ObservationPlan`：实际模拟计划的原始输入，包括计划延迟、生成速度、输入/输出单位、协议、关联有效性和摘要；
- `ObservationTiming`：响应头、首字节、首内容、末分片与完整响应等原始时间点，以及延迟来源；
- `ObservationUsage`：协议返回的原始 usage、提取后的协议中立单位，以及输入/输出单位来源；
- `ObservationIssue`：结构化错误与告警；
- `ObservationEvent`：流式到达时间线；
- `InstrumentSample`：事件循环延迟、定时漂移、队列深度和写延迟。

`ObservationTiming` 不保存已经按流式方式选出的最终延迟，也不保存生成阶段耗时。展示或测算所需的 `latencyMilliseconds` 由 `streaming`、`latencySource`、`firstByteMilliseconds`、`firstContentMilliseconds` 与 `totalDurationMilliseconds` 在读取侧恢复；生成阶段耗时由完整耗时与恢复出的延迟相减得到。

`ObservationPlan` 不保存由输入推导出的生成阶段耗时和完整计划耗时。读取侧按 `outputUnits / generationSpeed * 1000` 计算生成阶段耗时，再与计划延迟相加得到完整计划耗时。`ObservationUsage` 不保存生成速度和吞吐速度，速度统一由当前算法从原始耗时和单位计算。

数据库不为目标网关可用性增加分类列。原始 `succeeded`、状态码、错误码、计划关联有效性，以及失败请求前后由直连 MimicAI 健康见证产生的原始证据会入库；`Available`、`GatewayFailed`、`SimulatorUnavailable`、`MeasurementInvalid`、`NotSent`、`Interrupted`、`Inconclusive` 与 `NotApplicable` 是读取侧基于这些事实得到的分类。只有 `Available` 与 `GatewayFailed` 进入目标网关可用性分母。

探测与正式请求通过 `ComparisonGroup` 关联：

- 启动预检使用 `ComparisonGroupPurpose.Startup`；
- 正式批次和监控采样使用 `ComparisonGroupPurpose.Measurement`；
- 一组测量包含一条经目标网关空任务探测、一条 MimicAI 自测探测以及共享该基线的一批正式请求。

探测不占用正式请求并发额度。探测与正式请求保持同协议、模型、方法、路径、阶段上下文、并发和连接模式，但不要求相同的 `requestDigest`。当前执行器统一使用流式请求，因此流式方式不再承担比较上下文或计划有效性的职责。

### 4.2 批前双探测

每条经网关空任务探测复用目标网关的正式协议路径，并申请独立的 `emptyTask` 计划，同时通过请求头和请求首条独立用户消息携带该次探测的 `mimicai-task-id` 与 `mimicai-plan-id`。响应必须同时通过 HTTP 2xx、Content-Type 与协议响应体校验；响应体必须能被对应适配器解析为 `ok`。MimicAI 不依赖任何私有响应头。

MimicAI 自测探测由执行器直连 MimicAI 同协议路径，用于测量 MimicAI 自身处理与直连成本。启动预检默认 `3` 组，最多 `8` 组并发推进，不进入损耗公式。

### 4.3 目标网关可用性归属

原始请求失败不能直接等同于目标网关不可用。执行器在请求失败时追加一次同协议、直连 MimicAI 的健康见证，并与请求前的 MimicAI 自测探测共同判断：

- 请求成功且模拟计划关联有效：`Available`；
- 请求失败，但请求前后的 MimicAI 直连探测均健康且属于同一服务实例：`GatewayFailed`；
- MimicAI 探测失败、连接被拒绝或直连响应来自另一个服务实例：`SimulatorUnavailable`；
- 响应成功但模拟计划关联无效：`MeasurementInvalid`；
- 计划准备失败、尚未发出：`NotSent`；
- 用户取消、服务停止或请求被中止：`Interrupted`；
- 缺少可信健康见证或来源无法确认：`Inconclusive`。

数据面响应携带仅用于本机自测的 `x-mimicai-instance-id`。执行器校验该实例 ID，避免开发态热重启后“旧进程发出的请求、新进程返回的健康探测”被误认为稳定的模拟环境。该请求头不进入 OpenAPI，也不要求目标网关透传。

```text
目标网关可用性 =
  Available / (Available + GatewayFailed)
```

原始目标网关请求总数、有效评估数、成功数、失败数和各类已排除数分别保存。没有有效评估样本的等量分段或实时监控时间桶保持无数据样式，不因为存在被排除请求而显示 0% 或 100% 的网关结论。

数据库不把分类与计数写成 `Observation` 的派生列。它们由当前算法基于请求状态、错误码、计划关联结果和健康见证事实得到；需要跨请求复用的列表与监控分析结果写入业务分析快照，并由源版本校验是否可复用，快照缺失或失效时重新计算。

### 4.4 损耗公式

```text
plannedLatencyMilliseconds =
  streaming
    ? plan.timing.latencyMilliseconds
    : plan.timing.totalDurationMilliseconds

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
  observedLatencyMilliseconds
  - plannedLatencyMilliseconds
  - directMimicAIProbeDurationMilliseconds

gatewayDurationMilliseconds =
  observedTotalDurationMilliseconds
  - plan.timing.totalDurationMilliseconds
  - directMimicAIProbeDurationMilliseconds

generationSpeedLoss =
  1 - observedGenerationSpeed / plannedGenerationSpeed

throughputSpeedLoss =
  1 - observedThroughputSpeed / plannedThroughputSpeed
```

速度口径：

```text
observedGenerationSpeed =
  outputUnits
  / ((totalDurationMilliseconds - latencyMilliseconds) / 1000)

observedThroughputSpeed =
  (inputUnits + outputUnits)
  / (totalDurationMilliseconds / 1000)

plannedGenerationSpeed =
  plan.outputUnits
  / (plan.generationDurationMilliseconds / 1000)

plannedThroughputSpeed =
  (plan.inputUnits + plan.outputUnits)
  / (plan.totalDurationMilliseconds / 1000)
```

约束：

- 对外核心结果为延迟损失、耗时损失、生成速度损失和吞吐速度损失；
- 计划关联要求计划请求协议与客户端请求协议一致；指定样本还要求实际响应协议与样本协议一致，自动生成允许网关改变实际响应协议；
- 三项延迟拆分用于解释延迟来源，不替代核心结果；
- 所有估计保留正负号，不以 `max(0, ...)` 截断；
- 至少需要 3 条完整对照的正式请求；
- 探测缺失、失败、计划未关联或上下文不一致时，对应请求不参与测算；
- 结果同时保存 95% 置信区间、样本量、`methodologyVersion`、`validity` 与原因；
- 批次级探测基线在汇总时按 `ComparisonGroup` 去重；
- 流式 `latencyMilliseconds` 是首内容延迟，协议元数据帧不计入；
- 非流式请求的延迟等于总耗时；
- 耗时损失以完整请求耗时为观测端点，扣除不可变模拟计划的完整耗时与同批 MimicAI 自测耗时；
- 流式成功请求的生成速度只使用首内容之后的生成阶段耗时；非流式响应无法单独观察生成阶段，不计算生成速度。吞吐速度始终使用完整请求耗时计算输入与输出总量；
- 同一协议下实测速度直接使用客户端观测到的 `inputUnits` / `outputUnits`；发生协议转换（`plan.responseProtocol` 与 `plan.requestProtocol` 不同）时，实测速度改用模拟计划固化的输入/输出单位，并按对应阶段耗时折算，避免网关因协议转换重算 Token 后污染速度损失比值；
- 目标网关返回给执行器的响应始终只按任务声明的 `requestProtocol` 解析和识别内容事件；`plan.responseProtocol` 只记录 MimicAI 上游实际入站的协议，不用于猜测或兼容目标网关的错误响应格式。目标网关未按客户端请求协议返回时，保留原始诊断与测量异常，不替网关纠正；
- 时延预设控制模拟响应的调度：首内容等待 `latencyMilliseconds`，后续分片在 `generationDurationMilliseconds = outputUnits / generationSpeed` 内铺开，完整计划耗时为两段之和；预设生成速度直接作为模拟生成阶段速率，吞吐基准则按完整计划耗时折算；
- 协议 `usage` 的单位缺失或归零时按实际请求/响应内容估算并记录 `inputUnits` / `outputUnits`，不得把网关转换丢失 usage 当成零用量；跨协议速度对比固定使用模拟计划的工作量单位，不依赖网关回写口径。

失败请求保留测试客户端从目标网关实际收到的状态码、错误码、大小、总耗时与诊断详情，不计算网关延迟、耗时和速度，也不要求目标网关透传上游状态码或错误体。

### 4.5 仪器健康与有效性

观测队列是有界异步队列，默认容量 `10000`、批量 `100`、刷新间隔 `50ms`，支持幂等重试。队列达到容量的 `80%` 时，监控调度暂停启动新批次，并为单次监控采样预留 `256` 条容量；压力解除后再按网格继续，不形成积压。队列真正溢出时记录溢出并丢弃新观测。单实例阶段这些参数与仪器采样策略作为内部固定配置运行，不作为部署环境变量暴露；拆分运行角色时再随各角色进入明确配置。

仪器服务采样事件循环延迟、定时漂移、队列深度、写延迟与写失败。观测写入、失败和队列溢出产生的仪器样本必须绑定具体 `comparisonGroupId`；异常只影响对应批次的对照与结论，不能把进程级或启动预检诊断归到其他测量批次。

## 5. 协议适配器

数据库与任务模型只保存协议 ID，不保存协议实现或自由路径。协议能力唯一来自代码注册表 [`packages/server/source/protocols/index.ts`](../packages/server/source/protocols/index.ts) 中的 `BUILTIN_ADAPTERS`。

当前内置：

- `openai-chat-completions`
- `openai-responses`
- `anthropic-messages`
- `google-gemini`

`ProtocolAdapter` 承担：

- 协议描述、标准路径与路径变体匹配；
- 请求识别、模型与流式方式提取；
- 正式任务请求构造与鉴权头；
- `usage`、响应文本、SSE 合成、折叠与事件权重；
- 最小合法空任务请求与响应；
- 通用 Prompt 的合法 JSON/SSE 合成响应。

新增协议必须：

1. 在 `protocols/definitions/` 实现适配器；
2. 登记到 `BUILTIN_ADAPTERS`；
3. 增加协议行为测试；
4. 添加对应测试数据并通过 `pnpm run data:build` 更新索引。

数据索引、上传数据和网关入口不能声明新协议。任务、监控、执行器、报告和控制台不按供应商增加分支。

## 6. 任务、Turbo 与实时监控

### 6.1 测试任务

任务模式由服务端注册表驱动：

| 模式 | 语义 |
| --- | --- |
| `manual` | 只手动运行，不设置下一次运行时间 |
| `once` | 启用后在指定时间运行一次并停用 |
| `cron` | 按 Cron 表达式计算下一次运行时间 |

调度器每秒检查到期任务。任务已有 `Pending` 或 `Running` 运行时跳过调度触发，避免同一任务重叠执行。

### 6.2 Turbo

Turbo 仅改变正式批次并发，不绕开批前双探测：

1. 起始并发受 `200` 和每级请求数限制；
2. 每级执行 `requestsPerStage` 条正式请求，并在发送前执行独立双探测；
3. 级别主判据是吞吐速度 P50，无法得到吞吐速度时回退到请求吞吐；
4. 请求失败、连续两级指标下降或达到并发上限时停止；
5. 报告汇总每级结果、最大稳定并发、峰值吞吐与停止原因。

### 6.3 实时监控

`Monitor` 只保存名称、调度状态、窗口、间隔和 `TestSpecification` 引用。正式采样与任务共享 `Observation`、`ComparisonGroup`、计划与测算核心。

固定网格规则：

- 使用持久化 `nextSampleTime`，不是“请求结束后再 sleep”；
- 同一监控同时最多运行一个采样任务；
- 监控全局最多同时运行 `4` 个采样任务；观测队列达到高水位时暂停启动新采样；
- 超时、停机和落后网格不补发积压请求，直接对齐未来时间点；
- 立即采样不移动已启用的自动网格；
- 服务重启沿用持久化调度相位和当前启用周期的启动预检结果，只记录停机 gap 并推进到下一网格；重新启用或采样间隔变化时才重新执行启动预检；
- 启动预检组是受配置约束的一次性基线：监控只保留当前启用周期内不超过 `startupComparisonGroupCount` 的 `Startup` 组，降低配置、进入新周期或在下次采样前会裁剪多余启动组，只删除 `Startup` 组，不触碰正式 `Measurement` 采样；
- 调度器每小时清理超过 90 天的观测与仪器样本。

目标解析失败与已发出的失败请求语义不同：

| 失败类型 | 是否创建正式样本 | 状态 |
| --- | --- | --- |
| 网关、入口或凭据无法解析 | 否 | `Error`，只记录错误码并推进网格 |
| 已发出请求后非 2xx、连接失败或超时 | 是 | 保留原始失败样本，再由健康见证判定 `GatewayFailed` 或排除 |

### 6.4 监控查询与展示

- 详情窗口支持当天、7 天、30 天与 90 天，上限受留存配置约束；
- 详情顶部与测试报告保持一致：监控概览展示目标、协议、统计窗口、采样节奏、可用性、最近/下次采样与监控 ID；指标带统一展示延迟损失、耗时损失、生成速度损失与吞吐速度损失的均值及 P50 / P95 / P99；
- 默认图表聚焦目标网关延迟损失、耗时损失、生成速度损失与吞吐速度损失；
- MimicAI 自测基准、网关空任务损失和网关实际任务损失作为可展开诊断；
- 最近样本区最多返回 20 条正式样本；
- 监控列表、详情和概览只切换 `MonitorAnalysisSnapshot` 中同一份分析结果的不同投影，不各自重算。

## 7. 报告、证据与导出

### 7.1 报告

运行报告可实时查看，控制台轮询刷新状态与数据。报告按以下顺序组织：

- 测试概览与运行信息；异常、降级、运行中或取消时额外展示必要的结论说明；
- 延迟损失、耗时损失、生成速度损失与吞吐速度损失；
- 目标网关可用性等量分段趋势，以及延迟、耗时与速度的逐请求趋势；
- 默认收起的延迟拆分诊断：空任务损失、实际任务损失与 MimicAI 自测基准；
- 正式请求错误分布；
- 请求证据的分页筛选结果与单条详情；
- 默认收起的测量明细：原始读数、模拟基准与批前探测数量；
- 任务配置与底层仪器遥测保留在 Markdown / CSV 导出和查询接口中，不在报告页面重复展示。

目标网关可用性覆盖真正到达目标网关的正式请求、批前探测与启动预检，不包含直连 MimicAI 的自测探测。只有 `Available` 与 `GatewayFailed` 进入分母；模拟器不可用、测量无效、未发出、中断和无法判定的样本显式计入已排除。测试报告把目标网关请求按顺序切成最多 `40` 个等量分段，避免突发流量在墙钟时间桶里留下大片空白；实时监控仍使用固定时间桶。没有有效评估样本的分段或时间桶保留为无数据。

报告列表通过 `POST /test/execution/query` 在服务端完成关键词、网关、状态过滤，以及排序、分页和总数计算。已结束执行从 `TestAnalysisSnapshot` 读取结论、Turbo 结果与请求计数；仍在执行的执行实时计算，不写入快照。快照缺失、源版本变化或算法版本变化时由读取路径重算并覆盖，绝不把陈旧结果当作有效结果返回。

监控读取拆成三个职责明确的接口，避免概览和配置页为不需要的分析付出扫描成本：

```text
POST /test/monitor/config/list     只读取监控配置，不扫描历史事实
POST /test/monitor/analysis/list   按各监控自己的窗口计算摘要、覆盖与趋势
POST /test/monitor/overview/list   为全部监控统一计算 7 天摘要与趋势
```

概览页只读取最新一条报告摘要，不再拉取 100 条完整报告；监控概览通过一次批量接口返回全部监控的 7 天趋势，不再逐个请求监控详情。

### 7.2 请求证据 API

请求明细不作为独立页面，也不一次返回整份大列表。报告详情和实时监控详情通过同一套查询契约按条件分页：

```text
POST /test/execution/request/query/:executionId
POST /test/execution/request/get/:observationId
POST /test/monitor/sample/query/:monitorId
POST /test/monitor/sample/get/:observationId
```

监控详情只返回窗口摘要、时间桶、错误分布和配置，不再内嵌固定数量的样本预览。样本查询按请求的阶段、探测用途与链路、结果、损耗状态、关键词过滤，并在 PostgreSQL 中完成排序、计数和分页。监控样本的摘要与详情统一返回配对采样序号、`gatewayAvailability`、`attributionStatus` 与损耗字段；客户端据此展示正式采样、批前探测及其归属，不需要自行推断。

报告请求查询额外支持并发过滤。两类查询都只返回列表所需字段，完整模拟基准、测算依据与诊断通过单条详情读取。控制台由同一个公共证据查询表承载筛选栏、受控服务端排序、分页和单条详情，不在报告页与监控页各维护一套分页逻辑。

### 7.3 导出

```text
POST /test/execution/export/:executionId
```

支持 Markdown 摘要与完整 CSV 原始数据。报告页面、摘要、Markdown 与 CSV 共享同一套服务端测算结果，不在控制台重复实现公式。

## 8. 测试数据仓库

官方仓库以 `data/index.json` 为入口，按协议与 SemVer 存放：

```text
data/
  index.json
  protocols/
    <protocol-id>/
      <dataset-name>/
        <semver>/
          dataset.json
```

当前索引版本为 `2026.12.19`，`schemaVersion` 为 `1`，共 32 个数据集：4 种协议各 1 个基础样例，以及各 7 个标准负载场景。

数据来源：

1. **内置**：读取镜像内置的 `data/` 目录；
2. **官方**：刷新 `MIMICAI_OFFICIAL_DATASET_URL` 并校验 SHA-256 与元数据；
3. **上传**：导入到数据库并创建不可变 `DatasetRevision`。

`DatasetRevision` 包含协议、版本、模型、条目数、请求/响应大小、SHA-256 和可选 `loadShape` JSON。`loadShape` 目前可记录协议无关的负载特征，完整确定性覆盖与仓库差异比较仍在路线图中。

维护命令：

```bash
node scripts/generate-official-datasets.mjs
pnpm run data:build
pnpm run data:check
```

## 9. 数据库模型

数据库使用 PostgreSQL + Prisma，模型按业务生命周期拆分，而不是把所有数据塞进宽表。

### 9.1 配置与资源

| 模型 | 职责 |
| --- | --- |
| `Dataset`、`DatasetRevision`、`DatasetEntry`、`DatasetResponse` | 数据集身份、不可变版本及其录制内容 |
| `TimingPreset` | 延迟、生成速度与抖动预设 |
| `Gateway`、`GatewayEndpoint` | 被测网关、加密凭据与各协议入口 |
| `TestSpecification` | 版本化、不可变的完整测试语义 |

`TestSpecification` 的稳定列只保存版本、摘要和引用 ID。协议相关配置、执行策略和测量策略分别放入：

- `requestConfiguration`
- `executionConfiguration`
- `measurementConfiguration`

三块 JSON 均由代码侧严格 schema 校验并参与摘要，新增协议参数不需要扩充数据库列。

### 9.2 测试与调度

| 模型 | 职责 |
| --- | --- |
| `TestTask` | 任务名称、测试规格引用和手动/单次/Cron 调度 |
| `TestExecution` | 单次运行、环境快照与生命周期 |
| `MeasurementUnit` | 报告聚合使用的可比测量单元 |
| `TestAnalysisSnapshot` | 终态测试执行的任务列表与报告列表分析快照 |
| `ComparisonGroup` | 启动预检或正式批次的探测与正式请求关系 |
| `Monitor` | 持续监控定义、网格游标与最近状态 |
| `MonitorScheduleInterval`、`MonitorGap` | 启停区间与压缩后的未采样区间 |
| `MonitorAnalysisSnapshot` | 每个监控窗口的最终概览、趋势、分桶与覆盖分析快照 |
| `MonitorAnalysisBucketSnapshot` | 可合并、可增量复用的时间桶聚合快照 |

### 9.3 原始观测事实

| 模型 | 职责 |
| --- | --- |
| `Observation` | 请求身份、执行上下文、触发方式、对照关系与结果状态 |
| `ObservationPlan`、`ObservationTiming`、`ObservationUsage` | 模拟计划输入、原始时间点、协议原始 usage 与单位来源 |
| `ObservationIssue`、`ObservationEvent` | 结构化问题与流式时间线 |
| `InstrumentSample` | 仪器健康与自校准事实 |

`Observation`、`InstrumentSample` 和模拟计划是唯一事实源。延迟、速度、可用性、置信区间、有效性原因和结论仍由代码中的当前算法计算；数据库不增加逐指标宽列，只有业务读取确实需要复用的分析结果才进入下文定义的业务快照表。

`ObservationUsage` 同时保留 `rawUsage` 与 `inputUnitsSource` / `outputUnitsSource`。协议明确返回有效计数时来源为 `Reported`；协议缺失、为零或不可用时，业务可以按内容估算中立单位，但来源必须为 `Estimated`，原始响应仍可通过 `rawUsage` 审计。没有有效单位时来源为 `Unavailable`。

监控窗口统计对 `Observation` 及其子表执行受控 SQL，按 `comparisonGroupId` 关联同批两条探测，并在一次分析中完成损耗计算、时间分桶与聚合。完整结果写入 `MonitorAnalysisSnapshot`，可复用的桶级计数、均值、方差与归因原子聚合写入 `MonitorAnalysisBucketSnapshot`，不维护逐样本派生表。聚合统计的累计大小用 KB（`requestSize` / `responseSize`），单条 `Observation` 的实测大小仍保留精确字节；聚合求和不得使用 32 位整型，避免累积值随运行时间溢出。

### 9.4 业务分析快照

快照不是事实源，也不承担历史版本。它们只保存每个业务对象当前可复用的分析结果，可以随时删除后从原始事实重建。快照使用 `snapshotVersion` 隔离算法和载荷结构，并带有 `computedTime` / `updatedTime`；监控快照额外记录窗口边界与过期时间：

```text
snapshotVersion
payload
computedTime
updatedTime
sourceRevision         # 仅监控快照
expiresTime            # 仅监控窗口快照
windowStartTime
windowEndTime
```

- `TestAnalysisSnapshot` 以 `executionId` 为主键，保存测试结论、Turbo 摘要、完整摘要以及正式/探测请求数量。`Success`、`Failed`、`Cancelled` 执行在终态写入一次不可变快照，读取路径可补写；`Pending` 与 `Running` 始终实时分析。终态观测不会继续变化，因此热路径不再重复扫描事实校验版本。
- `MonitorAnalysisSnapshot` 以 `(monitorId, windowDays)` 为主键，`payload` 同时包含摘要、结论、覆盖率、趋势桶、完整时间桶与错误分布，供监控配置页之外的所有读取复用。`sourceRevision` 由配置、调度、观测和仪器写入单调递增；`expiresTime` 负责推动滚动窗口前进。命中有效快照时直接返回；失效快照可由后台刷新替换，读取路径不会为了校验版本扫描全历史事实。
- `MonitorAnalysisBucketSnapshot` 以 `(monitorId, windowDays, bucketStartTime)` 为主键，保存桶内计数、均值、样本方差、可用性、错误、探测和归因原子聚合，明确不保存可被错误合并的桶级分位数，也不保存 `Observation` ID、`ComparisonGroup` ID 等逐请求标识。仪器健康不写入桶快照；读取时始终由当前窗口的原始 `InstrumentSample` 与本窗口正式请求的业务上下文重新关联，再作用于汇总归因。刷新窗口时，未变化且完整的中间桶直接复用，只重算窗口首尾边界和近期事实影响的桶；合并后的计数若与原始事实的对账结果不一致，自动回退全窗口重算。
- `snapshotVersion` 编码快照结构、聚合实现和归因策略版本。读取时版本不匹配会立即重算并覆盖；监控桶只使用与当前版本和桶宽一致的缓存，因此不会把旧公式或旧窗口结构混入当前结果。
- P50、P95、P99 等分位数必须从 `Observation` 及其关联表按当前算法精确计算，不从桶级分位数合并。分位数查询只投影所需指标，单位级归因、可用性、错误和覆盖率则优先由可合并桶恢复。
- `payload` 是代码严格约束的 JSON，不使用通用条件查询框架，也不允许业务按任意字段筛选。需要新的强查询条件时仍建模为字段或索引；需要新的业务聚合时建立对应业务快照，而不是把快照表抽象成无业务语义的通用表。
- 进程内只保留短生命周期的并发合并与报告分析记忆化，不再维护带 TTL 的大量读侧结果。重启、清空进程缓存或删除快照表都不影响正确性。

### 9.5 建模约定

1. **一个模型只表达一个业务对象**；请求身份、计划、时间点、用量、问题与事件拆表。
2. **除专有名词外不缩写**，使用完整英文名称，如 `TestSpecification`。
3. **字段名携带实际采用的单位**，使用 `Milliseconds`、`Bytes`、`Kilobytes`、`Units`、`Ratio`、`Jitter` 等后缀。单位按用途选择合适量级：单条观测大小用字节，聚合累计大小用 KB 并直接命名为 `requestSize` / `responseSize`。“保存原始值”指保存未与其他数据计算过的事实，不要求沿用原始单位。
4. **字段顺序稳定**：先标量后关系；标量按“标识与引用 → 配置/上下文/状态 → 事实/指标/结果 → 时间”分组；组内短字段在前、长字段在后，同长按字母序。
5. **协议差异 JSON 化**：只有需要外键、唯一约束、索引或稳定查询的字段作为强类型列。
6. **时间格式统一**：墙钟时间使用 `TIMESTAMPTZ(3)`；延迟、持续时间与事件偏移使用浮点毫秒。
7. **协议默认响应是正常功能**：默认响应由各协议适配器实现，不依赖数据库配置；初始化只建立 MimicAI 内置自测网关、内置自测任务、自身监控与内置数据，它们受只读保护。
8. **干净基线与手动迁移**：正式版以一份干净的初始化迁移作为空库结构基线，不保留 beta 阶段之间的迁移。应用代码、镜像入口和发布工作流都不自动执行迁移或升级。升级由发布者先完整备份，再手动执行并验证与目标 schema 对应的迁移，确认真实数据可用后再切换镜像。正式版之间只按时间顺序追加迁移，必须提供正常升级路径。
9. **事实与快照分层**：原始输入、观测和仪器样本是唯一事实源；损失、速度、可用性、置信区间、有效性原因和结论不作为事实列。`TestAnalysisSnapshot`、`MonitorAnalysisSnapshot` 与 `MonitorAnalysisBucketSnapshot` 仅缓存可重建的当前业务分析，必须通过源版本或过期时间与算法版本防止陈旧读取。

## 10. 安全与访问边界

- 网关 API Key 使用 AES-256-GCM 加密保存；
- 首次保存网关凭据时在状态卷生成权限受限的随机密钥；本地开发使用 `.mimicai/encryption.key`，生产镜像使用 `/var/lib/mimicai/encryption.key`；
- 当前只支持单实例部署；启用多实例前必须先设计共享密钥与调度租约；
- 管理 API 只返回 `apiKeySet`，不存在读取明文或密文的接口；
- 只有执行期连接解析会解密 API Key，密钥不进入快照、报告、日志或导出；
- 删除网关前检查任务与监控引用，并由数据库 `Restrict` 约束兜底；
- 上传数据只能引用已登记的代码协议。

系统不提供登录、用户或角色体系。需要更强访问控制时，应在部署边界接入反向代理或网关。

## 11. 控制台设计与交互规范

控制台复用 `@taicode/common-web`、`@taicode/common-base` 的布局、导航、卡片、表格、筛选、表单、图表、图例、提示框和状态组件，不建立第二套视觉系统。

### 11.1 信息架构

- **概览** `/overview`：按实时监控任务展示的监控卡片、测试链路、接入状态与最近测试；
- **实时监控** `/monitors`、`/monitors/:monitorId`：持续观测和可筛选、排序、分页的样本证据；
- **测试任务** `/tasks`：测试定义、调度、运行与 Turbo；
- **测试报告** `/reports`、`/reports/:executionId`：核心损耗结论、趋势和请求证据；
- **网关** `/gateways`：网关身份、加密凭据与协议入口；
- **测试数据** `/datasets`：官方与用户数据集；
- **时延预设** `/timing-presets`：可复用节奏配置。

侧栏底部提供“关于 MimicAI”入口并打开弹窗，展示作者、项目版本、开源许可、仓库和核心依赖；弹窗内可继续访问 GitHub 仓库。设计候选页、组件画廊和未采用方案不进入正式路由与构建产物。

### 11.2 列表

所有业务表格通过 `packages/console/source/base/data-table` 包装 common `DataTable`。

- 默认列只回答“是否要打开这条记录”，优先展示对象、状态、近期核心结果和主动作；
- 任务与报告列表展示最关心的测什么、触发方式、状态和最近损耗，不堆叠全部配置；
- 延迟损失、耗时损失、生成速度损失和吞吐速度损失在列表与详情中使用同一名称，不用“延迟损失”代称耗时损失，也不用“速度损失”代称两类结果；
- 触发方式独立成列，不合并进状态文案；
- 模型、完整协议列表、完整请求配置和原始标识进入点击展开或详情；
- 网关协议列默认显示协议 logo 组与数量，点击查看完整协议列表；
- 状态使用 common 状态标签或 `StatusText`，不用普通正文伪装；
- 每行只保留一个直接主动作，其余进入 common 操作菜单；
- 操作列固定在右侧，长内容截断并提供完整提示。
- 报告列表与证据列表必须把过滤、排序、页码和总数交给服务端，不能先截取固定条数再在客户端筛选分页；
- 受控服务端排序只开放后端真实支持的列，表格不得对当前页数据做“只排这一页”的假排序。

### 11.3 表单

- 测试任务与实时监控统一使用 common `FormDialog` 和四步结构：`基础 / 请求 / 运行或节奏 / 确认`；
- 基础步骤合并名称、说明、目标网关与协议入口，并默认优先选择 OpenAI Chat Completions；
- 两个表单复用同一套请求配置组件：请求数据集只按网关入口协议过滤；响应来源使用“按实际协议自动生成 / 指定响应样本”分段选择。响应样本列表展示全部协议，不跟随请求协议过滤，并明确展示样本声明协议，以便验证网关转换；选择时延预设后只展示预设摘要，选择自定义时才展示延迟与速度参数；
- 超时与启动预检等低频配置收纳在统一的“高级设置”折叠区；
- 步骤可直接点击切换，提交时自动定位到首个错误步骤；
- 确认步骤使用紧凑的 `DescriptionList`，只保留理解本次配置所需的关键字段；
- 网关接入按三步完成：选择协议入口、配置目标网关、登记目标网关；
- 表单仅提交稳定 ID，协议、网关和名称由服务端解析；
- 后台轮询只更新只读快照，不重置已打开的编辑表单。

### 11.4 图表与提示

- 延迟、完整请求耗时与速度分开表达；生成速度损失与吞吐速度损失不合并为单值；
- 核心结果位于主要层级，拆分诊断默认收起或按需显示；
- 图表 tooltip 必须说明指标名称、单位与时间；
- 图例需要清晰选中态并支持点击切换系列；
- 颜色只表达状态、风险或协议身份，不按名称哈希随机生成；
- 图例、tooltip、统计卡和格式化优先复用 common 能力，不在页面重复造公共模式。

### 11.5 概览与报告

概览先展示每个实时监控任务的监控卡片：

- 卡片第一部分显示目标网关、协议入口与运行状态；
- 第二部分显示该监控任务近 7 天可用性、延迟与耗时损失、速度损失微型趋势；
- 卡片下方保留测试链路模块与接入模块，并提供内置自测和最近报告入口。

测试报告是质量诊断报告，不显示“通过/不通过”或准入结论。顶部概览统一展示延迟损失均值、耗时损失均值、生成速度损失均值和吞吐速度损失均值，并同时给出 P50、P95、P99；目标网关可用性由下方等量分段柱状趋势完整表达，不再重复占用顶部指标卡。延迟拆分与原始测量放在下一层，详情页默认优先显示最新请求证据，而不是先展示启动预检；任务配置和底层仪器诊断不占用报告页面。

## 12. 部署与发布

```text
Dockerfile             多阶段统一镜像，只暴露 Nginx 8080
docker/api-entrypoint.sh 启动 API 与 Nginx，不执行数据库迁移
docker/nginx.conf      单入口分流
docker/supervisord.conf 同时管理 API 与 Nginx
docker-compose.yml     PostgreSQL、MimicAI、持久卷与健康检查
```

- 镜像内置 `/health` 健康检查；
- Compose 保留 `mimicai-postgres` 与 `mimicai-state` volume；
- 数据库迁移与升级必须人工触发：先完整备份，再执行目标版本迁移并验证数据和结构，最后启动新镜像；镜像启动与 Release 发布都不会自动执行 `migrate deploy`；
- 正式版以一份干净的初始化迁移作为空数据库基线，不保留 beta 阶段之间的迁移；正式版之间的结构演进按时间顺序追加迁移，升级由发布者手动执行；
- `.github/workflows/ci.yml` 执行构建、数据校验、lint、测试库 migration 与服务端 PostgreSQL 测试；
- `.github/workflows/test-build-image.yml` 构建并验证生产镜像；
- `.github/workflows/release-image.yml` 在 Release 发布或手动触发时构建并推送 `linux/amd64`、`linux/arm64` GHCR 镜像；
- 发布工作流只发布镜像，不自动迁移数据库，也不自动部署。

## 13. 扩展约束

- 新主动请求必须复用 `ExecutionTarget`、统一执行器、`SimulationPlan` 和协议适配器；
- 新协议只增加适配器、测试与数据，不增加协议专用数据库列；
- 新指标优先复用中立字段；供应商专有字段留在协议边界；
- 新配置若可演进，放入 `TestSpecification` 中对应 JSON 并由 schema 校验；需要外键、约束或索引时才新增强类型列；
- 新观测按生命周期拆表，只保存原始事实；只有明确业务读取需要时才增加带版本包络的业务快照表；
- 任务和监控保持独立领域模型，共享执行与测量内核；
- 删除功能时同时删除路由、组件、样式、类型和文档，不保留纯 re-export、静默别名或兼容分支；
- 不引入仓库内 vendored common 副本，统一使用 npm 发布的 `@taicode/common-*`；
- 新增公共交互模式时先判断是否应进入 common，再在应用内复用。
