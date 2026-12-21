export type MeasurementValidity = 'valid' | 'degraded' | 'invalid'

export type MeasurementIssueSeverity = 'warning' | 'error'

export interface MeasurementIssue {
  readonly code: string
  readonly severity: MeasurementIssueSeverity
  readonly message?: string
}

export interface ValidityReason extends MeasurementIssue {
  readonly message: string
}

export interface MonotonicInstant {
  /** 当前进程内单调时钟的毫秒读数。 */
  readonly monotonicMilliseconds: number
  /** 通过进程启动锚点映射的 Unix epoch 毫秒，不随墙钟回拨变化。 */
  readonly epochMilliseconds: number
}

export interface ClockAnchor {
  readonly monotonicMilliseconds: number
  readonly epochMilliseconds: number
}

export interface MonotonicClock {
  readonly anchor: ClockAnchor
  now(): MonotonicInstant
}

export interface MonotonicDuration {
  readonly durationMilliseconds: number
  readonly regressed: boolean
}

export interface DurationEstimate {
  readonly estimateMilliseconds: number
  readonly lowerMilliseconds: number | null
  readonly upperMilliseconds: number | null
  readonly standardErrorMilliseconds: number | null
  readonly confidenceLevel: 0.95
  readonly sampleSize: number
  readonly degreesOfFreedom: number | null
}

export interface RatioEstimate {
  /** 带符号比例；正数表示损失，负数表示测量结果优于模拟计划。 */
  readonly estimate: number
  readonly lower: number | null
  readonly upper: number | null
  readonly standardError: number | null
  readonly confidenceLevel: 0.95
  readonly sampleSize: number
  readonly degreesOfFreedom: number | null
}

export interface SpeedLossEstimates {
  readonly generation: RatioEstimate | null
  readonly throughput: RatioEstimate | null
}

export interface AttributionCounts {
  readonly formalTotal: number
  readonly formalSuccessful: number
  readonly formalFailed: number
  readonly formalUsable: number
  readonly comparisonTotal: number
  readonly comparisonComplete: number
  readonly gatewayProbeTotal: number
  readonly gatewayProbeSuccessful: number
  readonly gatewayProbeFailed: number
  readonly mimicaiProbeTotal: number
  readonly mimicaiProbeSuccessful: number
  readonly mimicaiProbeFailed: number
}

export interface AttributionComparisonCounts {
  /** 参与损耗测算判断的正式请求数；同批共享探测仍按每条正式请求计数。 */
  readonly total: number
  /** 具备同批完整双探测与有效模拟基准的正式请求数。 */
  readonly complete: number
}

export interface AttributionProbeCounts {
  /** 经目标网关的批前物理探测数；按观测去重，启动预检不计入。 */
  readonly gatewayTotal: number
  readonly gatewaySuccessful: number
  readonly gatewayFailed: number
  /** MimicAI 自测探测的批前物理探测数；按观测去重，启动预检不计入。 */
  readonly mimicaiTotal: number
  readonly mimicaiSuccessful: number
  readonly mimicaiFailed: number
}

export interface AttributionResult {
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string
  readonly computedTime: string
  readonly counts: AttributionCounts
  readonly mimicaiServiceLatency: DurationEstimate | null
  readonly gatewayEmptyLatency: DurationEstimate | null
  readonly gatewayPayloadLatency: DurationEstimate | null
  readonly gatewayLatency: DurationEstimate | null
  readonly gatewayDuration: DurationEstimate | null
  readonly speedLoss: SpeedLossEstimates
}

export interface DurationDistribution {
  readonly sampleSize: number
  readonly averageMilliseconds: number | null
  readonly p50Milliseconds: number | null
  readonly p90Milliseconds: number | null
  readonly p95Milliseconds: number | null
  readonly p99Milliseconds: number | null
}

export interface RatioDistribution {
  readonly sampleSize: number
  readonly average: number | null
  readonly p50: number | null
  readonly p90: number | null
  readonly p95: number | null
  readonly p99: number | null
}

export interface AttributionPlanSummary {
  readonly sampleSize: number
  readonly latencyAverageMilliseconds: number | null
  readonly generationSpeedAverage: number | null
  readonly throughputSpeedAverage: number | null
}

export type AttributionUnitSelection =
  | 'single_unit'
  | 'highest_valid_concurrency'
  | 'highest_degraded_concurrency'
  | 'highest_invalid_concurrency'
  | 'no_units'

export interface AttributionPrimaryUnit {
  readonly key: string
  readonly stage: string | null
  readonly concurrency: number | null
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly counts: AttributionCounts
  readonly mimicaiServiceLatency: DurationEstimate | null
  readonly gatewayEmptyLatency: DurationEstimate | null
  readonly gatewayPayloadLatency: DurationEstimate | null
  readonly gatewayLatency: DurationEstimate | null
  readonly gatewayDuration: DurationEstimate | null
  readonly generationSpeedLoss: RatioEstimate | null
  readonly throughputSpeedLoss: RatioEstimate | null
}

export interface AttributionFormalCounts {
  readonly total: number
  readonly successful: number
  readonly failed: number
  readonly usable: number
  readonly failureRate: number | null
}

export interface AttributionUnitCounts {
  readonly total: number
  readonly valid: number
  readonly degraded: number
  readonly invalid: number
}

/**
 * 列表、报告和导出共用的主结论。
 *
 * 主单元只按确定性规则选择一次；Turbo 多阶段运行仍保留总体有效性，
 * 因此某个无效阶段不会掩盖已经得到的最高稳定并发有效结论。
 */
export interface AttributionConclusion {
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly overallValidity: MeasurementValidity
  readonly overallValidityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string | null
  readonly selection: AttributionUnitSelection
  readonly primaryUnit: AttributionPrimaryUnit | null
  readonly formal: AttributionFormalCounts
  readonly units: AttributionUnitCounts
}

export interface AttributionPolicy {
  readonly version: string
  readonly minimumFormalSamples: number
  readonly minimumComparisonGroups: number
}

export interface FormalObservation {
  readonly id: string
  readonly succeeded: boolean
  readonly validPlan: boolean
  readonly observedLatencyMilliseconds: number | null
  readonly plannedLatencyMilliseconds: number | null
  readonly observedTotalDurationMilliseconds: number | null
  readonly plannedTotalDurationMilliseconds: number | null
  readonly observedGenerationSpeed?: number | null
  readonly plannedGenerationSpeed?: number | null
  readonly observedThroughputSpeed?: number | null
  readonly plannedThroughputSpeed?: number | null
  readonly issues?: readonly MeasurementIssue[]
}

export interface ProbeObservation {
  readonly id: string
  readonly succeeded: boolean
  readonly totalDurationMilliseconds: number | null
  readonly contextMatches: boolean
  readonly issues?: readonly MeasurementIssue[]
}

export interface ComparisonGroupObservation {
  readonly id: string
  readonly formal: FormalObservation
  readonly gatewayProbe: ProbeObservation | null
  readonly mimicaiProbe: ProbeObservation | null
}

export type SpeedMetric = 'generation' | 'throughput'

export interface AttributionInput {
  readonly groups: readonly ComparisonGroupObservation[]
  readonly requiredSpeedMetrics?: readonly SpeedMetric[]
  readonly instrumentIssues?: readonly MeasurementIssue[]
  readonly policy?: AttributionPolicy
  readonly computedTime?: string
}
