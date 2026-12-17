import { meanConfidenceInterval, summarizeSamples } from './statistics'
import type {
  AttributionInput,
  AttributionPolicy,
  AttributionResult,
  BaselineObservation,
  DurationEstimate,
  FormalObservation,
  MeasurementIssue,
  MeasurementValidity,
  RatioEstimate,
  SpeedLossEstimates,
  SpeedMetric,
  ValidityReason,
} from './types'

export const DEFAULT_ATTRIBUTION_POLICY: AttributionPolicy = Object.freeze({
  version: 'mimicai-attribution-v1',
  minimumFormalSamples: 3,
  minimumBaselineSamples: 3,
})

const CONFIDENCE_LEVEL = 0.95 as const

interface ReasonCollector {
  add(issue: MeasurementIssue): void
  values(): ValidityReason[]
}

interface DurationEstimateInput {
  readonly values: readonly number[]
  readonly baselineValues: readonly number[]
  readonly baselineMean: number | null
}

function createReasonCollector(): ReasonCollector {
  const reasons = new Map<string, ValidityReason>()
  return {
    add(issue) {
      const message = issue.message ?? issue.code
      const key = `${issue.severity}:${issue.code}:${message}`
      if (!reasons.has(key)) {
        reasons.set(key, { ...issue, message })
      }
    },
    values() {
      return [...reasons.values()]
    },
  }
}

function observationIssues(observation: FormalObservation | BaselineObservation, reasons: ReasonCollector): void {
  for (const issue of observation.issues ?? []) {
    reasons.add(issue)
  }
}

function hasErrorIssue(observation: FormalObservation | BaselineObservation): boolean {
  return (observation.issues ?? []).some((issue) => issue.severity === 'error')
}

function usableBaselineSamples(baseline: readonly BaselineObservation[], reasons: ReasonCollector): number[] {
  const values: number[] = []
  for (const observation of baseline) {
    observationIssues(observation, reasons)
    if (!observation.succeeded) {
      reasons.add({
        code: 'BASELINE_OBSERVATION_FAILED',
        severity: 'error',
        message: '基础探测存在失败样本，当前实验单元不可归因',
      })
      continue
    }
    if (!observation.contextMatches) {
      reasons.add({
        code: 'BASELINE_CONTEXT_MISMATCH',
        severity: 'error',
        message: '基础探测与正式请求的实验上下文不一致',
      })
      continue
    }
    if (
      !hasErrorIssue(observation)
      && observation.totalDurationMilliseconds !== null
      && Number.isFinite(observation.totalDurationMilliseconds)
      && observation.totalDurationMilliseconds >= 0
    ) {
      values.push(observation.totalDurationMilliseconds)
    }
  }
  return values
}

function usableFormalObservations(formal: readonly FormalObservation[], reasons: ReasonCollector): FormalObservation[] {
  const values: FormalObservation[] = []
  for (const observation of formal) {
    observationIssues(observation, reasons)
    if (!observation.validPlan) {
      if (!(observation.issues ?? []).some((issue) => issue.code === 'PLAN_ASSOCIATION_INVALID')) {
        reasons.add({
          code: 'PLAN_ASSOCIATION_INVALID',
          severity: 'error',
          message: '请求未关联到不可变模拟计划，不能参与归因',
        })
      }
      continue
    }
    if (!observation.succeeded || hasErrorIssue(observation)) continue
    values.push(observation)
  }
  return values
}

function createDurationEstimate(input: DurationEstimateInput): DurationEstimate | null {
  if (input.values.length === 0 || input.baselineMean === null) return null
  const summary = summarizeSamples(input.values)
  const baselineSummary = summarizeSamples(input.baselineValues)
  if (summary.mean === null) return null

  const components = []
  if (summary.sampleVariance !== null) {
    components.push({
      sampleSize: summary.count,
      sampleVariance: summary.sampleVariance,
    })
  }
  if (baselineSummary.sampleVariance !== null) {
    components.push({
      sampleSize: baselineSummary.count,
      sampleVariance: baselineSummary.sampleVariance,
    })
  }
  const interval = meanConfidenceInterval(summary.mean, components)
  return {
    estimateMilliseconds: summary.mean,
    lowerMilliseconds: interval?.lower ?? null,
    upperMilliseconds: interval?.upper ?? null,
    standardErrorMilliseconds: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: summary.count,
    baselineSampleSize: baselineSummary.count,
    baselineMeanMilliseconds: input.baselineMean,
    baselineDispersionMilliseconds: baselineSummary.sampleStandardDeviation,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function createRatioEstimate(values: readonly number[]): RatioEstimate | null {
  if (values.length === 0) return null
  const summary = summarizeSamples(values)
  if (summary.mean === null) return null
  const components = summary.sampleVariance === null
    ? []
    : [{ sampleSize: summary.count, sampleVariance: summary.sampleVariance }]
  const interval = meanConfidenceInterval(summary.mean, components)
  return {
    estimate: summary.mean,
    lower: interval?.lower ?? null,
    upper: interval?.upper ?? null,
    standardError: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: summary.count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function speedLossValues(observations: readonly FormalObservation[], metric: SpeedMetric): number[] {
  const values: number[] = []
  for (const observation of observations) {
    const observed = metric === 'generation'
      ? observation.observedGenerationSpeed
      : observation.observedThroughputSpeed
    const planned = metric === 'generation'
      ? observation.plannedGenerationSpeed
      : observation.plannedThroughputSpeed
    if (
      observed === undefined
      || observed === null
      || planned === undefined
      || planned === null
      || !Number.isFinite(observed)
      || !Number.isFinite(planned)
      || observed <= 0
      || planned <= 0
    ) {
      continue
    }
    values.push(1 - observed / planned)
  }
  return values
}

function validityOf(reasons: readonly ValidityReason[]): MeasurementValidity {
  if (reasons.some((reason) => reason.severity === 'error')) return 'invalid'
  if (reasons.some((reason) => reason.severity === 'warning')) return 'degraded'
  return 'valid'
}

/**
 * 将正式请求、基础样本和实际模拟计划归因为带符号结果。
 *
 * 调用方必须先按实验单元、语义请求摘要、连接上下文和阶段拆分样本，禁止把
 * 不同上下文的基线混成一组。本函数不读取任务配置中的期望值。
 */
export function attributeMeasurement(input: AttributionInput): AttributionResult {
  const policy = input.policy ?? DEFAULT_ATTRIBUTION_POLICY
  const reasons = createReasonCollector()
  const formalSuccessful = input.formal.filter((observation) => observation.succeeded)
  const baselineSuccessful = input.baseline.filter((observation) => observation.succeeded)

  for (const issue of input.instrumentIssues ?? []) {
    reasons.add(issue)
  }

  const baselineValues = usableBaselineSamples(input.baseline, reasons)
  const formalValues = usableFormalObservations(input.formal, reasons)

  if (input.formal.length === 0) {
    reasons.add({
      code: 'NO_FORMAL_OBSERVATIONS',
      severity: 'error',
      message: '没有正式请求观测',
    })
  }
  if (baselineValues.length < policy.minimumBaselineSamples) {
    reasons.add({
      code: 'INSUFFICIENT_BASELINE_SAMPLES',
      severity: 'error',
      message: `基础样本不足，至少需要 ${policy.minimumBaselineSamples} 条`,
    })
  }

  const baselineSummary = summarizeSamples(baselineValues)
  const baselineMean = baselineSummary.mean
  const latencyCandidates = formalValues.filter((observation): observation is FormalObservation & {
    readonly observedLatencyMilliseconds: number
    readonly plannedLatencyMilliseconds: number
  } => (
    observation.observedLatencyMilliseconds !== null
    && observation.plannedLatencyMilliseconds !== null
    && Number.isFinite(observation.observedLatencyMilliseconds)
    && Number.isFinite(observation.plannedLatencyMilliseconds)
    && observation.observedLatencyMilliseconds >= 0
    && observation.plannedLatencyMilliseconds >= 0
  ))

  if (latencyCandidates.length < policy.minimumFormalSamples) {
    reasons.add({
      code: 'INSUFFICIENT_FORMAL_SAMPLES',
      severity: 'error',
      message: `可用于延迟归因的正式样本不足，至少需要 ${policy.minimumFormalSamples} 条`,
    })
  }

  const latencyResiduals = baselineMean === null
    ? []
    : latencyCandidates.map((observation) => (
        observation.observedLatencyMilliseconds
        - observation.plannedLatencyMilliseconds
        - baselineMean
      ))

  const generateSpeedLoss = speedLossValues(formalValues, 'generation')
  const throughputSpeedLoss = speedLossValues(formalValues, 'throughput')
  const requiredSpeedMetrics = new Set(input.requiredSpeedMetrics ?? [])
  for (const metric of requiredSpeedMetrics) {
    const count = metric === 'generation'
      ? generateSpeedLoss.length
      : throughputSpeedLoss.length
    if (count < policy.minimumFormalSamples) {
      reasons.add({
        code: `INSUFFICIENT_${metric.toUpperCase()}_SPEED_SAMPLES`,
        severity: 'error',
        message: `可用于${metric === 'generation' ? '生成' : '吞吐'}速度归因的样本不足，至少需要 ${policy.minimumFormalSamples} 条`,
      })
    }
  }

  const speedLoss: SpeedLossEstimates = {
    generation: createRatioEstimate(generateSpeedLoss),
    throughput: createRatioEstimate(throughputSpeedLoss),
  }
  const validityReasons = reasons.values()

  return {
    validity: validityOf(validityReasons),
    validityReasons,
    methodologyVersion: policy.version,
    computedTime: input.computedTime ?? new Date().toISOString(),
    counts: {
      formalTotal: input.formal.length,
      formalSuccessful: formalSuccessful.length,
      formalFailed: input.formal.length - formalSuccessful.length,
      formalUsable: latencyCandidates.length,
      baselineTotal: input.baseline.length,
      baselineSuccessful: baselineSuccessful.length,
      baselineFailed: input.baseline.length - baselineSuccessful.length,
      baselineUsable: baselineValues.length,
    },
    gatewayLatency: createDurationEstimate({
      values: latencyResiduals,
      baselineValues,
      baselineMean,
    }),
    speedLoss,
  }
}
