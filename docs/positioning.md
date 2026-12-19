# MimicAI 产品定位

MimicAI 是开源的 AI 网关端到端性能测试平台。它提供可校准的模拟 AI 上游、主动发压执行器、逐请求证据和损耗分析，用来测量目标网关在正式协议链路上引入的延迟损失与速度损失。

本文说明产品为什么存在、测量结果如何成立以及能力边界。当前实现见 [`architecture.md`](architecture.md)，安装与使用见 [`README.md`](../README.md)。

## 1. 要解决的问题

AI 网关的性能不能靠一个总耗时分判断。

一次经过网关的 AI 请求同时受到上游模型排队、冷启动、生成速度、网络抖动、请求体大小、流式转发、网关鉴权、路由、限流、缓冲和背压影响。直接调用真实模型时，上游不是已知量，测出的端到端耗时无法说明其中多少由网关造成。

独立健康检查或空接口也不能代表正式协议链路。真实 AI 网关通常没有可供测试旁路调用的空请求接口，而且鉴权、解析、路由和流式响应处理只会在正式协议上发生。

MimicAI 把不可控的真实模型替换成稳定、可校准的模拟上游，让正式请求仍然经过真实网关，再通过同批次测量扣减已知模拟计划与 MimicAI 自身成本，从而得到目标网关的延迟损失与速度损失。

## 2. 产品定义

**MimicAI 是可校准的模拟 AI 上游与端到端网关损耗测量平台。**

它在同一条测试链路中承担三个角色：

- **模拟 AI 上游**：按正式 AI 协议匹配录制数据或合成合法响应，按计划控制延迟、生成速度与吞吐速度；
- **测试执行器**：通过测试任务、Turbo 或实时监控，主动向目标网关发送请求；
- **测量平台**：保存逐请求事实与不可变模拟计划，执行批前双探测、损耗测算、实时报告和滚动监控。

```text
测试数据 / 时延预设 / 实验规格
                |
                v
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
                v
       MimicAI 测试执行器
                |
                v
  原始请求事实 / 批前探测 / 损耗测算 / 报告与监控
```

测试不依赖真实模型服务，不代理生产流量，也不评价模型回答质量。

## 3. 测量模型

### 3.1 两类核心结果

对目标网关的核心判断只有两类、三项结果：

1. **目标网关延迟损失**：`gatewayLatencyMilliseconds`；
2. **生成速度损失**：`generationSpeedLoss`；
3. **吞吐速度损失**：`throughputSpeedLoss`。

生成速度损失与吞吐速度损失采用不同口径，始终分别展示，不合并成一个复合速度值。

延迟损失还需要三项拆分来回答“损失发生在哪里”：

- **MimicAI 探测服务损失**：MimicAI 自身处理与直连链路的当下成本；
- **网关空任务损失**：请求经过目标网关后，相对直连 MimicAI 新增的空任务耗时；
- **网关正式请求附加损失**：正式请求相对模拟计划和经网关空任务探测多出的耗时。

三项拆分是延迟损失的测量依据和诊断明细，不替代目标网关的三项核心结果。

### 3.2 批前双探测

每个正式请求批次发送前，MimicAI 先并发执行两条空任务探测，两条都完成后再发送本批正式请求：

1. **经目标网关空任务探测**：请求经过目标网关正式路径，再到达 MimicAI；
2. **MimicAI 自测探测**：执行器直连 MimicAI，不经过目标网关。

本批正式请求共享这组当下基线。探测不占用正式请求的并发额度，也不要求网关提供独立空接口：两条探测都复用当前协议的标准路径、模型、鉴权方式与流式设置，并各自申请一个 `emptyTask` 计划，通过 `mimicai_task_id` 与 `mimicai_plan_id` 请求头关联任务和计划。数据集、延迟、生成速度与空任务语义完全由服务端计划决定，请求端不能覆盖。

探测与正式请求必须保持相同的协议、模型、方法、路径、流式方式、阶段上下文、并发和连接模式；空任务不要求与正式请求拥有相同的语义请求摘要 `requestDigest`。

启动预检用于在任务开始或监控启用时确认链路可用。当前默认执行 `100` 组启动预检，最多 `8` 组并发推进；启动预检不进入损耗公式。

### 3.3 损耗公式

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

generationSpeedLoss =
  1 - observedGenerationSpeed / plannedGenerationSpeed

throughputSpeedLoss =
  1 - observedThroughputSpeed / plannedThroughputSpeed
```

其中：

- `gatewayLatencyMilliseconds` 也等于 `gatewayEmptyLatencyMilliseconds + gatewayPayloadLatencyMilliseconds`；
- 延迟损失与速度损失都保留正负号，不使用 `max(0, ...)` 截断测量噪声；负值表示在测量误差内没有观察到网关成本；
- 只有两条批前探测均成功、正式请求状态有效、模拟计划关联有效且上下文一致时，样本才参与计算；
- 至少需要 3 条具有完整批前对照的正式请求才能形成有效损耗结论；
- 结果同时包含 95% 置信区间、样本量、`methodologyVersion`、`validity` 与原因；
- 批次级探测基线在汇总时按 `ComparisonGroup` 去重，不因同批正式请求数量重复放大样本量。

### 3.4 延迟与速度口径

- 流式请求的 `latencyMilliseconds` 是首个内容单元到达时间，协议元数据帧不算首内容；
- 非流式请求的 `latencyMilliseconds` 等于完整响应到达耗时；
- `totalDurationMilliseconds` 是从发出请求到完整读取响应的总耗时；
- 生成速度只针对流式成功请求，按 `outputUnits / ((totalDurationMilliseconds - latencyMilliseconds) / 1000)` 计算；
- 吞吐速度同时计入输入与输出：

```text
observedThroughputSpeed =
  (inputUnits + outputUnits)
  / ((totalDurationMilliseconds - latencyMilliseconds) / 1000)
```

- 非流式请求没有独立生成阶段，因此没有生成速度与吞吐速度；
- 数据库、API、模拟计划和计算链路统一使用中立单位 `inputUnits` / `outputUnits` 与浮点毫秒；具体协议的单位名称由协议适配器在展示边界解释。

### 3.5 为什么结果可信

损耗测算使用执行器实际关联到的不可变 `SimulationPlan`，不使用任务配置里的期望值。计划由 MimicAI 模拟数据面认领并执行，执行器通过内部计划注册表确认关联有效性；目标网关返回的计划响应头只作为诊断信息。

MimicAI 自身也是测量仪器。服务会采样事件循环延迟、定时漂移、观测队列深度、写入延迟与溢出情况；当 MimicAI 自身出现超载、计划未关联、探测失败或完整样本不足时，结果会降级或失效，而不是把仪器误差算到目标网关上。

## 4. 使用方式与产品闭环

### 4.1 实时监控

实时监控是日常主入口，用于持续观察网关状态和性能漂移：

- 按固定均匀时间网格持续采样；
- 每次采样前执行一组批前双探测；
- 在最近指定天数窗口内滚动统计延迟损失、生成速度损失、吞吐速度损失、成功率和错误；
- 展示趋势、有效性与最近样本，支持启停、编辑、立即采样和删除；
- 默认保留 90 天样本，可查询窗口受留存配置限制。

### 4.2 测试任务与 Turbo

测试任务用于有限次数的验证和回归：

- 支持手动、单次和 Cron 定时触发；
- 支持固定并发与 Turbo 阶梯压测；
- Turbo 从起始并发开始逐级翻倍，最大并发 `200`，并以吞吐速度 P50 为主判据寻找最大稳定负载；
- 请求失败、连续两级指标下降或达到并发上限时停止。

质量测试报告说明测量结果、有效性与证据，不设置“通过/不通过”或准入门槛。

### 4.3 闭环

```text
接入网关并配置协议入口
        |
        v
安装测试数据、配置时延预设
        |
        v
开启实时监控，持续观察延迟损失与速度损失
        |
        v
发现退化后运行单次任务或 Turbo 定位容量边界
        |
        v
查看请求证据与延迟拆分，调整网关
        |
        v
复用相同条件再次测量并比较变化
```

## 5. 产品边界

MimicAI 聚焦 AI 网关的协议转发性能与损耗测量，不扩张为通用模型平台。

明确不做：

- **不评价模型回答质量**：只测协议、延迟、速度、稳定性与网关损耗；
- **不要求上游错误透传**：真实网关通常会重写、归一化或包装上游错误，MimicAI 只记录测试客户端实际收到的结果，不把错误透传作为网关质量目标；
- **不代理真实 AI 供应商**：不用于生产模型流量代理；
- **不提供无代码协议扩展**：协议必须通过代码中的 `ProtocolAdapter` 注册；
- **不提供独立空接口**：批前探测复用正式协议路径和最小合法响应；
- **不提供登录与多租户权限体系**：访问边界由管理 token 与部署网络控制；
- **不保存可读 API Key**：密钥加密保存，任何接口都不返回明文或密文。

## 6. 产品原则

1. **真实路径优先**：正式请求与经网关探测必须走目标网关的正式协议入口。
2. **仪器稳定优先**：MimicAI 自身节奏和采集误差必须可观测，并能触发结果降级或失效。
3. **实测优先于期望值**：模拟计划、原始事实和批前探测是测算事实来源。
4. **结论与证据分层**：对外突出延迟损失、生成速度损失与吞吐速度损失，同时保留原始请求、计划和诊断数据。
5. **错误要诚实**：保留负估计、置信区间、有效性和原因，不制造看似正常的数据。
6. **协议由代码演进**：数据库与公共指标保持中立，供应商差异收敛在适配器。
7. **任务与监控共享内核**：两者只在调度与统计窗口上不同，不维护两套测量实现。
8. **资源可复用、实验可复现**：网关、数据版本与时延预设独立管理，运行快照不可变。
9. **保持克制**：新增能力必须服务于更准确的模拟、更可靠的测量或更完整的观测。

## 7. 术语

| 术语 | 含义 |
| --- | --- |
| 模拟上游 | MimicAI 在目标网关上游提供的可校准 AI 协议服务 |
| 数据集版本 | 按协议保存的不可变请求、响应、usage 与回放素材，由 `DatasetRevision` 承载 |
| 模拟计划 | 每次正式请求实际执行的延迟、生成速度、输出单位与抖动结果，由 `SimulationPlan` 固化 |
| 经目标网关空任务探测 | 经目标网关正式协议路径到达 MimicAI 的最小合法请求 |
| MimicAI 自测探测 | 执行器直连 MimicAI 的最小合法请求，用于测量 MimicAI 自身成本 |
| 批前双探测 | 每批正式请求前并发执行的两条探测，本批共享其结果 |
| 目标网关延迟损失 | `gatewayLatencyMilliseconds`，目标网关给正式请求增加的总延迟 |
| 生成速度损失 | 正式请求生成速度相对实际模拟计划的带符号下降比例 |
| 吞吐速度损失 | 正式请求吞吐速度相对实际模拟计划的带符号下降比例 |
| MimicAI 探测服务损失 | 同批自测探测的总耗时，是延迟测算的扣除基线 |
| 网关空任务损失 | 经网关探测总耗时减去 MimicAI 自测探测耗时，属于延迟拆分 |
| 网关正式请求附加损失 | 正式请求相对计划延迟与经网关空任务探测多出的耗时，属于延迟拆分 |

## 8. 相关文档

- [`README.md`](../README.md)：安装、运行与接入；
- [`architecture.md`](architecture.md)：当前系统实现与设计约束；
- [`roadmap.md`](roadmap.md)：尚未完成的工作；
- [`data/README.md`](../data/README.md)：官方测试数据格式与更新方式。
