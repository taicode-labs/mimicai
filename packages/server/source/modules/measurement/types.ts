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
  readonly monotonicMs: number
  /** 通过进程启动锚点映射的 Unix epoch 毫秒，不随墙钟回拨变化。 */
  readonly epochMs: number
}

export interface ClockAnchor {
  readonly monotonicMs: number
  readonly epochMs: number
}

export interface MonotonicClock {
  readonly anchor: ClockAnchor
  now(): MonotonicInstant
}

export interface MonotonicDuration {
  readonly durationMs: number
  readonly regressed: boolean
}

export interface DurationEstimate {
  readonly estimateMs: number
  readonly lowerMs: number | null
  readonly upperMs: number | null
  readonly standardErrorMs: number | null
  readonly confidenceLevel: 0.95
  readonly sampleSize: number
  readonly baselineSampleSize: number
  readonly baselineMeanMs: number | null
  readonly baselineDispersionMs: number | null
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
  readonly baselineTotal: number
  readonly baselineSuccessful: number
  readonly baselineFailed: number
  readonly baselineUsable: number
}

export interface AttributionResult {
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string
  readonly computedAt: string
  readonly counts: AttributionCounts
  readonly gatewayLatency: DurationEstimate | null
  readonly speedLoss: SpeedLossEstimates
}

export interface DurationDistribution {
  readonly sampleSize: number
  readonly averageMs: number | null
  readonly p50Ms: number | null
  readonly p95Ms: number | null
}

export interface RatioDistribution {
  readonly sampleSize: number
  readonly average: number | null
  readonly p50: number | null
  readonly p95: number | null
}

export interface AttributionPlanSummary {
  readonly sampleSize: number
  readonly latencyAvgMs: number | null
  readonly generationSpeedAvg: number | null
  readonly throughputSpeedAvg: number | null
}

export interface AttributionPolicy {
  readonly version: string
  readonly minimumFormalSamples: number
  readonly minimumBaselineSamples: number
}

export interface FormalObservation {
  readonly id: string
  readonly ok: boolean
  readonly validPlan: boolean
  readonly observedLatencyMs: number | null
  readonly plannedLatencyMs: number | null
  readonly observedGenerationSpeed?: number | null
  readonly plannedGenerationSpeed?: number | null
  readonly observedThroughputSpeed?: number | null
  readonly plannedThroughputSpeed?: number | null
  readonly issues?: readonly MeasurementIssue[]
}

export interface BaselineObservation {
  readonly id: string
  readonly ok: boolean
  readonly totalDurationMs: number | null
  readonly contextMatches: boolean
  readonly issues?: readonly MeasurementIssue[]
}

export type SpeedMetric = 'generation' | 'throughput'

export interface AttributionInput {
  readonly formal: readonly FormalObservation[]
  readonly baseline: readonly BaselineObservation[]
  readonly requiredSpeedMetrics?: readonly SpeedMetric[]
  readonly instrumentIssues?: readonly MeasurementIssue[]
  readonly policy?: AttributionPolicy
  readonly computedAt?: string
}
