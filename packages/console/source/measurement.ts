import type {
  DatasetProtocol,
  TestRunView,
} from '@root/services/mimicai'

export interface MeasurementLabels {
  readonly usageUnit: string
  readonly usageLabel: string
  readonly speedUnit: string
  readonly inputLabel: string
  readonly outputLabel: string
  readonly totalLabel: string
  readonly latencyLabel: string
}

export type MeasurementConclusion = TestRunView['conclusion']
export type MeasurementValidity = MeasurementConclusion['validity']
export type MeasurementUnit = NonNullable<MeasurementConclusion['primaryUnit']>
export type MeasurementLatency = NonNullable<MeasurementUnit['gatewayLatency']>
export type SpeedLossEstimate = NonNullable<MeasurementUnit['generationSpeedLoss']>
export type TurboOutcome = NonNullable<TestRunView['turbo']>

type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral'

export const NEUTRAL_SPEED_UNIT = '协议单位/s'
export const MIMICAI_SELF_BENCHMARK_LABEL = 'MimicAI 自测基准'

const FALLBACK_MEASUREMENT: MeasurementLabels = {
  usageUnit: 'unit',
  usageLabel: '计量',
  speedUnit: NEUTRAL_SPEED_UNIT,
  inputLabel: '输入计量',
  outputLabel: '输出计量',
  totalLabel: '总计量',
  latencyLabel: '响应延迟',
}

/**
 * 数据库只保存中立的计量数值，具体单位与延迟语义由协议适配器描述。
 * 协议尚未加载时回退到中性标签，避免把 Token 等供应商术语写进通用 UI。
 */
export function measurementLabels(protocol: Pick<DatasetProtocol, 'measurement'> | null | undefined, streaming: boolean): MeasurementLabels {
  if (protocol === null || protocol === undefined) return FALLBACK_MEASUREMENT
  const { usageUnit, usageLabel, latencyLabel, streamingLatencyLabel } = protocol.measurement
  return {
    usageUnit,
    usageLabel,
    speedUnit: `${usageLabel}/s`,
    inputLabel: `输入 ${usageLabel}`,
    outputLabel: `输出 ${usageLabel}`,
    totalLabel: `总 ${usageLabel}`,
    latencyLabel: streaming ? streamingLatencyLabel : latencyLabel,
  }
}

export function validityLabel(value: MeasurementValidity): string {
  if (value === 'valid') return '损失可用'
  if (value === 'degraded') return '测量降级'
  return '测量异常'
}

export function validityTone(value: MeasurementValidity): Tone {
  if (value === 'valid') return 'success'
  if (value === 'degraded') return 'warning'
  return 'danger'
}

function gatewayNameText(gatewayName: string | null | undefined): string {
  const name = gatewayName?.trim()
  return name === undefined || name === '' ? '网关' : name
}

export function gatewayLossLabel(gatewayName: string | null | undefined): string {
  return `${gatewayNameText(gatewayName)}损失`
}

export function gatewayEmptyLossLabel(gatewayName: string | null | undefined): string {
  return `${gatewayNameText(gatewayName)}空任务损失`
}

export function gatewayPayloadLossLabel(gatewayName: string | null | undefined): string {
  return `${gatewayNameText(gatewayName)}实际任务损失`
}

/**
 * 页面提示统一使用实际网关名称，并准确说明双探测各自参与的计算部分。
 */
export function gatewayLatencyLossExplanation(
  gatewayName: string | null | undefined,
): string {
  const gatewayLoss = gatewayLossLabel(gatewayName)
  const emptyLoss = gatewayEmptyLossLabel(gatewayName)
  const payloadLoss = gatewayPayloadLossLabel(gatewayName)
  return `${gatewayLoss} = 正式请求延迟 - 模拟耗时 - 同批 ${MIMICAI_SELF_BENCHMARK_LABEL}耗时；其中${emptyLoss} = 经目标网关空任务探测耗时 - ${MIMICAI_SELF_BENCHMARK_LABEL}耗时，${payloadLoss} = 正式请求延迟 - 模拟耗时 - 经目标网关空任务探测耗时；正值表示增加延迟，负值表示快于同批参照`
}

/**
 * 列表只展示服务端选定的主实验单元。整体或主单元无效时，不把原始观测拼成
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

/**
 * 列表与概览先用一个稳定的速度损失值回答“网关有没有让生成变慢”。
 * 生成速度损失更直接地反映流式生成阶段；缺少该样本时才回退到吞吐损失。
 * 完整的两类损失仍在详情与提示中分别保留，不在这里合并计算。
 */
export function primarySpeedLoss(unit: MeasurementUnit | null): SpeedLossEstimate | null {
  if (unit === null) return null
  return unit.generationSpeedLoss ?? unit.throughputSpeedLoss ?? null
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
  return reasons.map((reason) => reason.message).join('；')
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
  if (estimate === null) return '暂无有效样本'
  const sample = `n=${estimate.sampleSize}`
  if (
    estimate.lowerMilliseconds === null
    || estimate.upperMilliseconds === null
  ) {
    return `CI 不可用 · ${sample}`
  }
  return `95% CI ${formatSignedMilliseconds(estimate.lowerMilliseconds)} ~ ${formatSignedMilliseconds(estimate.upperMilliseconds)} · ${sample}`
}

export function speedLossIntervalDetail(estimate: SpeedLossEstimate | null): string {
  if (estimate === null) return '暂无速度损失样本'
  const sample = `n=${estimate.sampleSize}`
  if (estimate.lower === null || estimate.upper === null) {
    return `CI 不可用 · ${sample}`
  }
  return `95% CI ${formatSignedRatio(estimate.lower)} ~ ${formatSignedRatio(estimate.upper)} · ${sample}`
}

export function turboStopReasonLabel(reason: TurboOutcome['stopReason'] | null | undefined): string {
  if (reason === 'request_failure') return '出现失败请求'
  if (reason === 'throughput_drop') return '连续两级吞吐 P50 下降'
  if (reason === 'concurrency_limit') return '达到并发上限'
  return '—'
}
