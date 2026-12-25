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
  gatewayName: string | null | undefined,
): string {
  const gatewayLoss = gatewayLatencyLossLabel(gatewayName)
  return translate("{value0}：测试请求比同批模拟请求多出的首包耗时；正值表示网关增加延迟", {
    value0: (gatewayLoss),
  })
}

export function gatewayDurationLossExplanation(
  gatewayName: string | null | undefined,
): string {
  const gatewayLoss = gatewayDurationLossLabel(gatewayName)
  return translate("{value0}：测试请求比同批模拟请求多出的总耗时；正值表示网关增加耗时", {
    value0: (gatewayLoss),
  })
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
  if (reasons.some((reason) => reason.code === 'OBSERVATION_WRITE_FAILED')) {
    return translate("MimicAI 存储异常")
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

export function speedLossEstimateTitle(label: string, estimate: SpeedLossEstimate): string {
  return translate("{value0}：{value1}；{value2}；正值表示变慢", { value0: (label), value1: (formatSignedRatio(estimate.estimate)), value2: (speedLossIntervalDetail(estimate)) })
}

export function turboStopReasonLabel(reason: TurboOutcome['stopReason'] | null | undefined): string {
  if (reason === 'request_failure') return translate("出现失败请求")
  if (reason === 'throughput_drop') return translate("连续两级吞吐下降")
  if (reason === 'concurrency_limit') return translate("达到并发上限")
  return '—'
}
