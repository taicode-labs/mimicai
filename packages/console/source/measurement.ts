import type {
  DatasetProtocol,
  TestExecutionView,
} from '@root/services/mimicai'
import { joinSentences, translate } from '@root/locale'

export interface MeasurementLabels {
  readonly usageUnit: string
  readonly usageLabel: string
  readonly speedUnit: string
  readonly inputLabel: string
  readonly outputLabel: string
  readonly totalLabel: string
  readonly latencyLabel: string
}

export type MeasurementConclusion = TestExecutionView['conclusion']
export type MeasurementValidity = MeasurementConclusion['validity']
export type MeasurementUnit = NonNullable<MeasurementConclusion['primaryUnit']>
export type MeasurementLatency = NonNullable<MeasurementUnit['gatewayLatency']>
export type SpeedLossEstimate = NonNullable<MeasurementUnit['generationSpeedLoss']>
export type TurboOutcome = NonNullable<TestExecutionView['turbo']>

type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral'

export interface MetricDirectionExplanation {
  readonly positive: string
  readonly negative: string
}

export function neutralSpeedUnit(): string {
  return translate("输出单位/秒")
}

export function mimicaiSelfBenchmarkLabel(): string {
  return translate("MimicAI 自测基准")
}

export function generationSpeedLossLabel(): string {
  return translate("生成速度损失")
}

export function throughputSpeedLossLabel(): string {
  return translate("吞吐速度损失")
}

export function gatewayDurationLossLabel(): string
export function gatewayDurationLossLabel(gatewayName: string | null | undefined): string
export function gatewayDurationLossLabel(gatewayName?: string | null): string {
  if (gatewayName === undefined) return translate("耗时损失")
  return translate("{value0}耗时损失", { value0: (gatewayNameText(gatewayName)) })
}

function neutralMeasurementLabels(): MeasurementLabels {
  return {
    usageUnit: 'unit',
    usageLabel: translate("计量"),
    speedUnit: neutralSpeedUnit(),
    inputLabel: translate("输入计量"),
    outputLabel: translate("输出计量"),
    totalLabel: translate("总计量"),
    latencyLabel: translate("响应延迟"),
  }
}

/**
 * 数据库只保存中立的计量数值，具体单位与延迟语义由协议适配器描述。
 * 协议尚未加载时回退到中性标签，避免把 Token 等供应商术语写进通用 UI。
 */
export function measurementLabels(protocol: Pick<DatasetProtocol, 'measurement'> | null | undefined, streaming: boolean): MeasurementLabels {
  if (protocol === null || protocol === undefined) return neutralMeasurementLabels()
  const { usageUnit, usageLabel, latencyLabel, streamingLatencyLabel } = protocol.measurement
  return {
    usageUnit,
    usageLabel,
    speedUnit: `${usageLabel}/s`,
    inputLabel: translate("输入 {value0}", { value0: (usageLabel) }),
    outputLabel: translate("输出 {value0}", { value0: (usageLabel) }),
    totalLabel: translate("总 {value0}", { value0: (usageLabel) }),
    latencyLabel: streaming ? streamingLatencyLabel : latencyLabel,
  }
}

export function validityLabel(value: MeasurementValidity): string {
  if (value === 'valid') return translate("结果可用")
  if (value === 'degraded') return translate("精度下降")
  return translate("结果不可用")
}

export function validityTone(value: MeasurementValidity): Tone {
  if (value === 'valid') return 'success'
  if (value === 'degraded') return 'warning'
  return 'danger'
}

function gatewayNameText(gatewayName: string | null | undefined): string {
  const name = gatewayName?.trim()
  return name === undefined || name === '' ? translate("网关") : name
}

export function gatewayLatencyLossLabel(gatewayName: string | null | undefined): string {
  return translate("{value0}延迟损失", { value0: (gatewayNameText(gatewayName)) })
}

export function gatewayEmptyLossLabel(gatewayName: string | null | undefined): string {
  return translate("{value0}空任务损失", { value0: (gatewayNameText(gatewayName)) })
}

export function gatewayPayloadLossLabel(gatewayName: string | null | undefined): string {
  return translate("{value0}实际任务损失", { value0: (gatewayNameText(gatewayName)) })
}

/**
 * 页面提示统一使用实际网关名称，并准确说明双探测各自参与的计算部分。
 */
export function gatewayLatencyLossExplanation(
  _gatewayName: string | null | undefined,
): string {
  void _gatewayName
  return translate("测试请求比同批模拟请求多出的首内容耗时；流式为首个内容单元，非流式为完整响应。")
}

export function gatewayLatencyLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("网关增加首内容延迟"),
    negative: translate("快于同批模拟基准"),
  }
}

export function gatewayDurationLossExplanation(
  _gatewayName: string | null | undefined,
): string {
  void _gatewayName
  return translate("测试请求比同批模拟请求多出的完整请求总耗时。")
}

export function gatewayDurationLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("网关增加完成耗时"),
    negative: translate("快于同批模拟基准"),
  }
}

export function gatewayEmptyLossExplanation(): string {
  return translate("同批空请求经目标网关相比 MimicAI 直连多出的耗时。")
}

export function gatewayEmptyLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("网关增加空请求耗时"),
    negative: translate("快于 MimicAI 直连基准"),
  }
}

export function gatewayPayloadLossExplanation(): string {
  return translate("测试请求比同批空请求与模拟请求多出的延迟，表示真实载荷在网关上额外引入的部分。")
}

export function gatewayPayloadLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("真实载荷额外增加延迟"),
    negative: translate("快于同批探测基线"),
  }
}

export function mimicaiBaselineExplanation(): string {
  return translate("MimicAI 直接请求模拟上游的首内容耗时，作为同批比较的基准。")
}

export function generationSpeedLossExplanation(): string {
  return translate("扣除首内容延迟后，仅按生成阶段耗时计算的输出速度，相对同批模拟基准的变化。非流式请求无法单独拆分生成阶段，因此不计算该项。")
}

export function generationSpeedLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("生成速度变慢"),
    negative: translate("生成速度变快"),
  }
}

export function throughputSpeedLossExplanation(): string {
  return translate("按完整请求耗时计算的输入与输出总量处理速度，相对同批模拟基准的变化。")
}

export function throughputSpeedLossDirection(): MetricDirectionExplanation {
  return {
    positive: translate("吞吐速度变慢"),
    negative: translate("吞吐速度变快"),
  }
}

export function gatewayAvailabilityExplanation(): string {
  return translate("所有经过目标网关的请求成功率，包含启动预检、批前探测与正式请求；MimicAI 不可用或测量无效的请求会被排除。99% 及以上为正常，90%–99% 为关注，90% 以下为异常，无数据为灰色。")
}

export function failureRateExplanation(): string {
  return translate("正式测试请求中失败请求所占的比例；比例越高表示失败越多。")
}

export function sampleCoverageExplanation(): string {
  return translate("实际观测到的计划采样点占应采样点的比例；比例越低表示缺失采样越多。")
}

export function latencyTrendExplanation(): string {
  return translate("该监控统计窗口内，延迟损失随时间桶的变化趋势。")
}

export function latencyTrendDirection(): MetricDirectionExplanation {
  return {
    positive: translate("网关延迟高于同批模拟基准"),
    negative: translate("网关延迟快于同批模拟基准"),
  }
}

/**
 * 列表只展示服务端选定的主测量单元。整体或主单元无效时，不把原始观测拼成
 * “看起来可信”的损失结论。
 */
export function trustedPrimaryUnit(conclusion: MeasurementConclusion): MeasurementUnit | null {
  const unit = conclusion.primaryUnit
  if (
    unit === null
    || conclusion.validity === 'invalid'
    || conclusion.overallValidity === 'invalid'
    || unit.validity === 'invalid'
  ) {
    return null
  }
  return unit
}

export function conclusionReason(conclusion: MeasurementConclusion): string | null {
  const reasons = conclusion.validityReasons.length > 0
    ? conclusion.validityReasons
    : conclusion.overallValidityReasons
  const reason = reasons.find((item) => item.severity === 'error') ?? reasons[0]
  return reason?.message ?? null
}

export function conclusionReasonText(conclusion: MeasurementConclusion): string | null {
  const reasons = conclusion.validityReasons.length > 0
    ? conclusion.validityReasons
    : conclusion.overallValidityReasons
  if (reasons.length === 0) return null
  return joinSentences(reasons.map((reason) => reason.message))
}

export function mimicaiMeasurementFailureLabel(conclusion: MeasurementConclusion): string | null {
  const reasons = conclusion.validityReasons.length > 0
    ? conclusion.validityReasons
    : conclusion.overallValidityReasons
  if (reasons.some((reason) => (
    reason.code === 'INSTRUMENT_QUEUE_OVERFLOW'
    || reason.code === 'INSTRUMENT_BUFFER_OVERFLOW'
  ))) {
    return translate("MimicAI 负载过高")
  }
  return null
}

export function formatSignedMilliseconds(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value === 0) return '0ms'
  const sign = value > 0 ? '+' : '-'
  const absolute = Math.abs(value)
  if (absolute >= 1000) {
    return `${sign}${(absolute / 1000).toFixed(2)}s`
  }
  if (absolute >= 100) {
    return `${sign}${absolute.toFixed(0)}ms`
  }
  if (absolute >= 10) {
    return `${sign}${absolute.toFixed(1)}ms`
  }
  return `${sign}${absolute.toFixed(2)}ms`
}

export function formatSignedRatio(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value === 0) return '0.0%'
  const sign = value > 0 ? '+' : '-'
  const percent = Math.abs(value) * 100
  const digits = percent < 0.01 ? 4 : percent < 1 ? 2 : 1
  return `${sign}${percent.toFixed(digits)}%`
}

export function latencyIntervalDetail(estimate: MeasurementLatency | null): string {
  if (estimate === null) return translate("暂无样本")
  if (
    estimate.lowerMilliseconds === null
    || estimate.upperMilliseconds === null
  ) {
    return translate("{value0} 条样本 · 暂无置信区间", { value0: (estimate.sampleSize) })
  }
  return translate("95% 置信区间 {value0} 至 {value1} · {value2} 条样本", {
    value0: formatSignedMilliseconds(estimate.lowerMilliseconds),
    value1: formatSignedMilliseconds(estimate.upperMilliseconds),
    value2: estimate.sampleSize,
  })
}

export function latencyConfidenceRange(estimate: MeasurementLatency | null): string {
  if (estimate === null) return translate("暂无样本")
  if (
    estimate.lowerMilliseconds === null
    || estimate.upperMilliseconds === null
  ) {
    return translate("暂无置信区间")
  }
  return translate("{value0} 至 {value1}", {
    value0: formatSignedMilliseconds(estimate.lowerMilliseconds),
    value1: formatSignedMilliseconds(estimate.upperMilliseconds),
  })
}

export function speedLossIntervalDetail(estimate: SpeedLossEstimate | null): string {
  if (estimate === null) return translate("暂无样本")
  if (estimate.lower === null || estimate.upper === null) {
    return translate("{value0} 条样本 · 暂无置信区间", { value0: (estimate.sampleSize) })
  }
  return translate("95% 置信区间 {value0} 至 {value1} · {value2} 条样本", {
    value0: formatSignedRatio(estimate.lower),
    value1: formatSignedRatio(estimate.upper),
    value2: estimate.sampleSize,
  })
}

export function speedLossConfidenceRange(estimate: SpeedLossEstimate | null): string {
  if (estimate === null) return translate("暂无样本")
  if (estimate.lower === null || estimate.upper === null) {
    return translate("暂无置信区间")
  }
  return translate("{value0} 至 {value1}", {
    value0: formatSignedRatio(estimate.lower),
    value1: formatSignedRatio(estimate.upper),
  })
}

export function speedLossEstimateTitle(label: string, estimate: SpeedLossEstimate): string {
  return translate("{value0}：{value1}；{value2}；正值表示变慢", { value0: (label), value1: (formatSignedRatio(estimate.estimate)), value2: (speedLossIntervalDetail(estimate)) })
}

export function turboStopReasonLabel(reason: TurboOutcome['stopReason'] | null | undefined): string {
  if (reason === 'request_failure') return translate("出现失败请求")
  if (reason === 'throughput_drop') return translate("连续两级吞吐下降")
  if (reason === 'concurrency_limit') return translate("达到并发上限")
  return '—'
}
