import {
  type AttributedObservation,
  type AttributionComparisonCounts,
  type AttributionConclusion,
  type AttributionProbeCounts,
  type AttributionResult,
  type AttributionSummary,
  DEFAULT_ATTRIBUTION_POLICY,
  type DurationDistribution,
  type DurationEstimate,
  evaluateInstrumentHealth,
  type ExperimentUnitContext,
  type GatewayAvailabilityCounts,
  type InstrumentHealthResult,
  type InstrumentSampleFacts,
  instrumentSamplesForScope,
  meanConfidenceInterval,
  type MeasurementIssue,
  type MeasurementValidity,
  type ObservationAnalysis,
  type ObservationAttributionUnit,
  type RatioDistribution,
  type RatioEstimate,
  selectAttributionUnit,
  storedGatewayAvailabilityOf,
  type StoredGatewayAvailabilityOutcome,
  summarizeSamples,
  type ValidityReason,
  ValidityReasonSchema,
} from '@modules/measurement'
import type {
  AnalysisValidity,
  GatewayAvailability as PrismaGatewayAvailability,
  MonitorSampleMeasurement,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import type { MonitorErrorCount } from './schema'
import {
  mergeAvailabilityCounts,
  type MonitorBucketMetrics,
  monitorBucketWindows,
  type MonitorProbeMetrics,
  type MonitorSummaryMetrics,
} from './stats'

const MINIMUM_FORMAL_SAMPLES = DEFAULT_ATTRIBUTION_POLICY.minimumFormalSamples
const MINIMUM_COMPARISON_GROUPS = DEFAULT_ATTRIBUTION_POLICY.minimumComparisonGroups
const CONFIDENCE_LEVEL = 0.95 as const

interface ProbeGroupRow {
  readonly probeEndpoint: 'TargetGateway' | 'MimicaiService' | null
  readonly succeeded: boolean
  readonly gatewayAvailability: PrismaGatewayAvailability
  readonly _count: { readonly _all: number }
}

interface ProbeBucketRow {
  readonly bucketIndex: number
  readonly probeEndpoint: string | null
  readonly succeeded: boolean
  readonly gatewayAvailability: string
  readonly total: number
}

interface AvailabilityCountEntry {
  readonly outcome: StoredGatewayAvailabilityOutcome
  readonly count: number
}

interface ProbeMetricEntry {
  readonly probeEndpoint: string | null
  readonly succeeded: boolean
  readonly gatewayAvailability: string
  readonly count: number
}

interface UnitAggregateRow {
  readonly bucketIndex: number
  readonly unitKey: string
  readonly stage: string
  readonly concurrency: number | null
  readonly connectionMode: string
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
  readonly methodologyVersion: string
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly formalTotal: number
  readonly formalSuccessful: number
  readonly formalUsable: number
  readonly comparisonComplete: number
  readonly gatewayProbeTotal: number
  readonly gatewayProbeSuccessful: number
  readonly gatewayProbeFailed: number
  readonly mimicaiProbeTotal: number
  readonly mimicaiProbeSuccessful: number
  readonly mimicaiProbeFailed: number
  readonly mimicaiServiceCount: number
  readonly mimicaiServiceAverage: number | null
  readonly mimicaiServiceVariance: number | null
  readonly gatewayEmptyCount: number
  readonly gatewayEmptyAverage: number | null
  readonly gatewayEmptyVariance: number | null
  readonly gatewayPayloadCount: number
  readonly gatewayPayloadAverage: number | null
  readonly gatewayPayloadVariance: number | null
  readonly gatewayLatencyCount: number
  readonly gatewayLatencyAverage: number | null
  readonly gatewayLatencyVariance: number | null
  readonly generationSpeedCount: number
  readonly generationSpeedAverage: number | null
  readonly generationSpeedVariance: number | null
  readonly throughputSpeedCount: number
  readonly throughputSpeedAverage: number | null
  readonly throughputSpeedVariance: number | null
  readonly requiresGenerationSpeed: boolean
  readonly requiresThroughputSpeed: boolean
}

interface ReasonAggregateRow {
  readonly bucketIndex: number
  readonly unitKey: string
  readonly code: string
  readonly severity: 'warning' | 'error'
  readonly message: string
}

interface MetricAggregateRow {
  readonly bucketIndex: number
  readonly formalTotal: number
  readonly success: number
  readonly latencyCount: number
  readonly latencyAverage: number | null
  readonly latencyP50: number | null
  readonly latencyP95: number | null
  readonly durationCount: number
  readonly durationAverage: number | null
  readonly durationP50: number | null
  readonly durationP95: number | null
  readonly generationCount: number
  readonly generationAverage: number | null
  readonly generationP50: number | null
  readonly throughputCount: number
  readonly throughputAverage: number | null
  readonly throughputP50: number | null
  readonly inputUnits: number
  readonly outputUnits: number
  readonly requestBytes: number
  readonly responseBytes: number
  readonly availableCount: number
  readonly gatewayFailedCount: number
  readonly simulatorUnavailableCount: number
  readonly measurementInvalidCount: number
  readonly notSentCount: number
  readonly interruptedCount: number
  readonly inconclusiveCount: number
  readonly mimicaiServiceCount: number
  readonly mimicaiServiceAverage: number | null
  readonly mimicaiServiceP50: number | null
  readonly mimicaiServiceP90: number | null
  readonly mimicaiServiceP95: number | null
  readonly mimicaiServiceP99: number | null
  readonly gatewayEmptyCount: number
  readonly gatewayEmptyAverage: number | null
  readonly gatewayEmptyP50: number | null
  readonly gatewayEmptyP90: number | null
  readonly gatewayEmptyP95: number | null
  readonly gatewayEmptyP99: number | null
  readonly gatewayPayloadCount: number
  readonly gatewayPayloadAverage: number | null
  readonly gatewayPayloadP50: number | null
  readonly gatewayPayloadP90: number | null
  readonly gatewayPayloadP95: number | null
  readonly gatewayPayloadP99: number | null
  readonly gatewayLatencyCount: number
  readonly gatewayLatencyAverage: number | null
  readonly gatewayLatencyP50: number | null
  readonly gatewayLatencyP90: number | null
  readonly gatewayLatencyP95: number | null
  readonly gatewayLatencyP99: number | null
  readonly generationLossCount: number
  readonly generationLossAverage: number | null
  readonly generationLossP50: number | null
  readonly generationLossP90: number | null
  readonly generationLossP95: number | null
  readonly generationLossP99: number | null
  readonly throughputLossCount: number
  readonly throughputLossAverage: number | null
  readonly throughputLossP50: number | null
  readonly throughputLossP90: number | null
  readonly throughputLossP95: number | null
  readonly throughputLossP99: number | null
  readonly planSampleSize: number
  readonly planLatencyAverage: number | null
  readonly planGenerationAverage: number | null
  readonly planThroughputAverage: number | null
}

interface InstrumentAggregateRow {
  readonly unitKey: string | null
  readonly hasUnitKey: boolean
  readonly stage: string | null
  readonly hasStage: boolean
  readonly concurrency: number | null
  readonly hasConcurrency: boolean
  readonly connectionMode: string | null
  readonly hasConnectionMode: boolean
  readonly sampleCount: number
  readonly minimumRecordedTime: Date
  readonly maximumRecordedTime: Date
  readonly eventLoopDelayMilliseconds: number | null
  readonly timerDriftMilliseconds: number | null
  readonly queueDepth: number | null
  readonly writeLatencyMilliseconds: number | null
  readonly queueCapacity: number | null
  readonly queueOverflowCount: number
  readonly queueDroppedCount: number
  readonly writeFailureCount: number
  readonly instrumentBufferOverflowCount: number
  readonly instrumentBufferDroppedCount: number
  readonly memoryUsedRatio: number | null
  readonly cpuPercent: number | null
}

export interface MonitorWindowAggregate {
  readonly summary: MonitorSummaryMetrics
  readonly buckets: readonly MonitorBucketMetrics[]
  readonly errors: readonly MonitorErrorCount[]
}

function emptyAvailability(): GatewayAvailabilityCounts {
  return {
    total: 0,
    evaluated: 0,
    success: 0,
    failed: 0,
    excluded: 0,
    successRate: null,
    excludedByOutcome: {
      simulatorUnavailable: 0,
      measurementInvalid: 0,
      notSent: 0,
      interrupted: 0,
      inconclusive: 0,
    },
  }
}

function availabilityCountsOf(entries: readonly AvailabilityCountEntry[]): GatewayAvailabilityCounts {
  const counts = emptyAvailability()
  let success = 0
  let failed = 0
  let excluded = 0
  const excludedByOutcome = {
    simulatorUnavailable: 0,
    measurementInvalid: 0,
    notSent: 0,
    interrupted: 0,
    inconclusive: 0,
  }
  let total = 0
  for (const entry of entries) {
    total += entry.count
    switch (entry.outcome) {
      case 'available':
        success += entry.count
        break
      case 'gateway_failed':
        failed += entry.count
        break
      case 'simulator_unavailable':
        excluded += entry.count
        excludedByOutcome.simulatorUnavailable += entry.count
        break
      case 'measurement_invalid':
        excluded += entry.count
        excludedByOutcome.measurementInvalid += entry.count
        break
      case 'not_sent':
        excluded += entry.count
        excludedByOutcome.notSent += entry.count
        break
      case 'interrupted':
        excluded += entry.count
        excludedByOutcome.interrupted += entry.count
        break
      case 'inconclusive':
      case 'not_applicable':
        excluded += entry.count
        excludedByOutcome.inconclusive += entry.count
        break
    }
  }
  const evaluated = success + failed
  return {
    ...counts,
    total,
    evaluated,
    success,
    failed,
    excluded,
    successRate: evaluated === 0 ? null : success / evaluated,
    excludedByOutcome,
  }
}

function probeMetricsOf(rows: readonly ProbeMetricEntry[]): MonitorProbeMetrics {
  let gatewayProbeCount = 0
  let gatewayProbeSuccess = 0
  let mimicaiProbeCount = 0
  let mimicaiProbeSuccess = 0
  const gatewayAvailability = availabilityCountsOf(rows.flatMap((row) => (
    row.probeEndpoint === 'TargetGateway'
      ? [{
          outcome: storedGatewayAvailabilityOf(row.gatewayAvailability),
          count: row.count,
        }]
      : []
  )))
  for (const row of rows) {
    if (row.probeEndpoint === 'TargetGateway') {
      gatewayProbeCount += row.count
      if (row.succeeded) gatewayProbeSuccess += row.count
    } else if (row.probeEndpoint === 'MimicaiService') {
      mimicaiProbeCount += row.count
      if (row.succeeded) mimicaiProbeSuccess += row.count
    }
  }
  return {
    gatewayProbeCount,
    gatewayProbeSuccess,
    mimicaiProbeCount,
    mimicaiProbeSuccess,
    availability: gatewayAvailability,
  }
}

function numericValues(values: readonly (number | null)[]): number[] {
  return values.filter((value): value is number => value !== null && Number.isFinite(value))
}

function durationEstimate(values: readonly (number | null)[]): DurationEstimate | null {
  const samples = numericValues(values)
  const summary = summarizeSamples(samples)
  if (summary.mean === null) return null
  const interval = meanConfidenceInterval(
    summary.mean,
    summary.sampleVariance === null
      ? []
      : [{ sampleSize: summary.count, sampleVariance: summary.sampleVariance }],
  )
  return {
    estimateMilliseconds: summary.mean,
    lowerMilliseconds: interval?.lower ?? null,
    upperMilliseconds: interval?.upper ?? null,
    standardErrorMilliseconds: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: summary.count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function ratioEstimate(values: readonly (number | null)[]): RatioEstimate | null {
  const samples = numericValues(values)
  const summary = summarizeSamples(samples)
  if (summary.mean === null) return null
  const interval = meanConfidenceInterval(
    summary.mean,
    summary.sampleVariance === null
      ? []
      : [{ sampleSize: summary.count, sampleVariance: summary.sampleVariance }],
  )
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

function reasonsOf(value: unknown): ValidityReason[] {
  return ValidityReasonSchema.array().parse(value)
}

function deduplicateReasons(reasons: readonly MeasurementIssue[]): ValidityReason[] {
  const unique = new Map<string, ValidityReason>()
  for (const reason of reasons) {
    const message = reason.message ?? reason.code
    const key = `${reason.severity}:${reason.code}:${message}`
    if (!unique.has(key)) {
      unique.set(key, { ...reason, message })
    }
  }
  return [...unique.values()].sort((left, right) => (
    (left.severity === right.severity ? 0 : left.severity === 'error' ? -1 : 1)
    || left.code.localeCompare(right.code)
    || left.message.localeCompare(right.message)
  ))
}

function measurementValidityOf(value: AnalysisValidity): MeasurementValidity {
  if (value === 'Valid') return 'valid'
  if (value === 'Degraded') return 'degraded'
  return 'invalid'
}

function instrumentGroupMatchesUnit(row: InstrumentAggregateRow, aggregate: UnitAggregateRow): boolean {
  if (row.hasUnitKey) return row.unitKey === aggregate.unitKey
  if (row.hasStage || row.hasConcurrency || row.hasConnectionMode) {
    return (!row.hasStage || row.stage === aggregate.stage)
      && (!row.hasConcurrency || row.concurrency === aggregate.concurrency)
      && (!row.hasConnectionMode || row.connectionMode === aggregate.connectionMode)
  }
  return row.maximumRecordedTime.getTime() >= aggregate.startedTime.getTime()
    && row.minimumRecordedTime.getTime() <= aggregate.finishedTime.getTime()
}

function instrumentHealthOfAggregate(aggregate: UnitAggregateRow, groups: readonly InstrumentAggregateRow[]): InstrumentHealthResult {
  const matching = groups.filter((group) => instrumentGroupMatchesUnit(group, aggregate))
  const sampleCount = matching.reduce((sum, group) => sum + group.sampleCount, 0)
  if (matching.length === 0) {
    return {
      ...evaluateInstrumentHealth([]),
      sampleCount: 0,
    }
  }
  const synthetic = matching.map((group): InstrumentSampleFacts => ({
    role: 'combined',
    runId: null,
    monitorId: null,
    recordedTime: group.minimumRecordedTime,
    eventLoopDelayMilliseconds: group.eventLoopDelayMilliseconds,
    timerDriftMilliseconds: group.timerDriftMilliseconds,
    queueDepth: group.queueDepth,
    writeLatencyMilliseconds: group.writeLatencyMilliseconds,
    metadata: {
      ...(group.hasUnitKey ? { unitKey: group.unitKey } : {}),
      ...(group.hasStage ? { stage: group.stage } : {}),
      ...(group.hasConcurrency ? { concurrency: group.concurrency } : {}),
      ...(group.hasConnectionMode ? { connectionMode: group.connectionMode } : {}),
      queueCapacity: group.queueCapacity,
      queueOverflowCount: group.queueOverflowCount,
      queueDroppedCount: group.queueDroppedCount,
      writeFailureCount: group.writeFailureCount,
      instrumentBufferOverflowCount: group.instrumentBufferOverflowCount,
      instrumentBufferDroppedCount: group.instrumentBufferDroppedCount,
      memoryUsedRatio: group.memoryUsedRatio,
      cpuPercent: group.cpuPercent,
    },
  }))
  return {
    ...evaluateInstrumentHealth(synthetic),
    sampleCount,
  }
}

function instrumentHealthOf(unitKey: string, measurements: readonly MonitorSampleMeasurement[], samples: readonly InstrumentSampleFacts[]): InstrumentHealthResult {
  const first = measurements[0]
  let startedTimeMilliseconds = Number.POSITIVE_INFINITY
  let finishedTimeMilliseconds = Number.NEGATIVE_INFINITY
  for (const measurement of measurements) {
    startedTimeMilliseconds = Math.min(startedTimeMilliseconds, measurement.startedTime.getTime())
    finishedTimeMilliseconds = Math.max(finishedTimeMilliseconds, measurement.finishedTime.getTime())
  }
  return evaluateInstrumentHealth(instrumentSamplesForScope(samples, {
    unitKey,
    stage: first?.stage ?? null,
    concurrency: first?.concurrency ?? null,
    connectionMode: first?.connectionMode ?? null,
    startedTimeMilliseconds: Number.isFinite(startedTimeMilliseconds)
      ? startedTimeMilliseconds
      : null,
    finishedTimeMilliseconds: Number.isFinite(finishedTimeMilliseconds)
      ? finishedTimeMilliseconds
      : null,
  }))
}

function attributionResultOf(measurements: readonly MonitorSampleMeasurement[], instrumentHealth: InstrumentHealthResult): AttributionResult {
  const reasons: MeasurementIssue[] = []
  for (const measurement of measurements) reasons.push(...reasonsOf(measurement.unitReasons))
  reasons.push(...instrumentHealth.issues)

  const formalTotal = measurements.length
  const formalSuccessful = measurements.filter((measurement) => measurement.succeeded).length
  const formalUsable = measurements.filter((measurement) => measurement.formalUsable).length
  const comparisonComplete = measurements.filter((measurement) => measurement.comparisonComplete).length
  const gatewayProbes = measurements.filter((measurement) => measurement.gatewayProbeId !== null)
  const mimicaiProbes = measurements.filter((measurement) => measurement.mimicaiProbeId !== null)
  const generationSpeedLoss = measurements.flatMap((measurement) => (
    measurement.formalUsable && measurement.generationSpeedLoss !== null
      ? [measurement.generationSpeedLoss]
      : []
  ))
  const throughputSpeedLoss = measurements.flatMap((measurement) => (
    measurement.formalUsable && measurement.throughputSpeedLoss !== null
      ? [measurement.throughputSpeedLoss]
      : []
  ))

  if (formalUsable < MINIMUM_FORMAL_SAMPLES) {
    reasons.push({
      code: 'INSUFFICIENT_FORMAL_SAMPLES',
      severity: 'error',
      message: `可用于延迟损耗测算的正式样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }
  if (comparisonComplete < MINIMUM_COMPARISON_GROUPS) {
    reasons.push({
      code: 'INSUFFICIENT_COMPARISON_GROUPS',
      severity: 'error',
      message: `完整批前对照不足，至少需要 ${MINIMUM_COMPARISON_GROUPS} 条同时成功且具备同批双探测的正式请求`,
    })
  } else if (comparisonComplete < formalSuccessful) {
    reasons.push({
      code: 'INCOMPLETE_COMPARISON_GROUPS',
      severity: 'warning',
      message: `${formalSuccessful - comparisonComplete} 条正式请求缺少完整批前对照，仅使用 ${comparisonComplete} 条完整样本计算损耗`,
    })
  }
  if (
    measurements.some((measurement) => measurement.requiresGenerationSpeed)
    && generationSpeedLoss.length < MINIMUM_FORMAL_SAMPLES
  ) {
    reasons.push({
      code: 'INSUFFICIENT_GENERATION_SPEED_SAMPLES',
      severity: 'error',
      message: `可用于生成速度损耗测算的样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }
  if (
    measurements.some((measurement) => measurement.requiresThroughputSpeed)
    && throughputSpeedLoss.length < MINIMUM_FORMAL_SAMPLES
  ) {
    reasons.push({
      code: 'INSUFFICIENT_THROUGHPUT_SPEED_SAMPLES',
      severity: 'error',
      message: `可用于吞吐速度损耗测算的样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }

  const validityReasons = deduplicateReasons(reasons)
  const validity: MeasurementValidity = validityReasons.some((reason) => reason.severity === 'error')
    ? 'invalid'
    : validityReasons.some((reason) => reason.severity === 'warning')
      ? 'degraded'
      : 'valid'
  return {
    validity,
    validityReasons,
    methodologyVersion: measurements[0]?.methodologyVersion ?? DEFAULT_ATTRIBUTION_POLICY.version,
    computedTime: new Date().toISOString(),
    counts: {
      formalTotal,
      formalSuccessful,
      formalFailed: formalTotal - formalSuccessful,
      formalUsable,
      comparisonTotal: formalTotal,
      comparisonComplete,
      gatewayProbeTotal: gatewayProbes.length,
      gatewayProbeSuccessful: gatewayProbes.filter((measurement) => measurement.gatewayProbeSucceeded).length,
      gatewayProbeFailed: gatewayProbes.filter((measurement) => measurement.gatewayProbeSucceeded === false).length,
      mimicaiProbeTotal: mimicaiProbes.length,
      mimicaiProbeSuccessful: mimicaiProbes.filter((measurement) => measurement.mimicaiProbeSucceeded).length,
      mimicaiProbeFailed: mimicaiProbes.filter((measurement) => measurement.mimicaiProbeSucceeded === false).length,
    },
    mimicaiServiceLatency: durationEstimate(
      measurements
        .filter((measurement) => measurement.comparisonComplete)
        .map((measurement) => measurement.mimicaiServiceLatencyMilliseconds),
    ),
    gatewayEmptyLatency: durationEstimate(
      measurements
        .filter((measurement) => measurement.comparisonComplete)
        .map((measurement) => measurement.gatewayEmptyLatencyMilliseconds),
    ),
    gatewayPayloadLatency: durationEstimate(
      measurements
        .filter((measurement) => measurement.comparisonComplete)
        .map((measurement) => measurement.gatewayPayloadLatencyMilliseconds),
    ),
    gatewayLatency: durationEstimate(
      measurements
        .filter((measurement) => measurement.comparisonComplete)
        .map((measurement) => measurement.gatewayLatencyMilliseconds),
    ),
    speedLoss: {
      generation: ratioEstimate(generationSpeedLoss),
      throughput: ratioEstimate(throughputSpeedLoss),
    },
  }
}

function estimateOfAggregate(count: number, average: number | null, variance: number | null): DurationEstimate | null {
  if (count === 0 || average === null) return null
  const interval = meanConfidenceInterval(
    average,
    variance === null
      ? []
      : [{ sampleSize: count, sampleVariance: variance }],
  )
  return {
    estimateMilliseconds: average,
    lowerMilliseconds: interval?.lower ?? null,
    upperMilliseconds: interval?.upper ?? null,
    standardErrorMilliseconds: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function ratioEstimateOfAggregate(count: number, average: number | null, variance: number | null): RatioEstimate | null {
  if (count === 0 || average === null) return null
  const interval = meanConfidenceInterval(
    average,
    variance === null
      ? []
      : [{ sampleSize: count, sampleVariance: variance }],
  )
  return {
    estimate: average,
    lower: interval?.lower ?? null,
    upper: interval?.upper ?? null,
    standardError: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function attributionResultOfAggregate(aggregate: UnitAggregateRow, localReasons: readonly ValidityReason[], instrumentHealth: InstrumentHealthResult): AttributionResult {
  const reasons: MeasurementIssue[] = [...localReasons, ...instrumentHealth.issues]
  if (aggregate.formalUsable < MINIMUM_FORMAL_SAMPLES) {
    reasons.push({
      code: 'INSUFFICIENT_FORMAL_SAMPLES',
      severity: 'error',
      message: `可用于延迟损耗测算的正式样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }
  if (aggregate.comparisonComplete < MINIMUM_COMPARISON_GROUPS) {
    reasons.push({
      code: 'INSUFFICIENT_COMPARISON_GROUPS',
      severity: 'error',
      message: `完整批前对照不足，至少需要 ${MINIMUM_COMPARISON_GROUPS} 条同时成功且具备同批双探测的正式请求`,
    })
  } else if (aggregate.comparisonComplete < aggregate.formalSuccessful) {
    reasons.push({
      code: 'INCOMPLETE_COMPARISON_GROUPS',
      severity: 'warning',
      message: `${aggregate.formalSuccessful - aggregate.comparisonComplete} 条正式请求缺少完整批前对照，仅使用 ${aggregate.comparisonComplete} 条完整样本计算损耗`,
    })
  }
  if (
    aggregate.requiresGenerationSpeed
    && aggregate.generationSpeedCount < MINIMUM_FORMAL_SAMPLES
  ) {
    reasons.push({
      code: 'INSUFFICIENT_GENERATION_SPEED_SAMPLES',
      severity: 'error',
      message: `可用于生成速度损耗测算的样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }
  if (
    aggregate.requiresThroughputSpeed
    && aggregate.throughputSpeedCount < MINIMUM_FORMAL_SAMPLES
  ) {
    reasons.push({
      code: 'INSUFFICIENT_THROUGHPUT_SPEED_SAMPLES',
      severity: 'error',
      message: `可用于吞吐速度损耗测算的样本不足，至少需要 ${MINIMUM_FORMAL_SAMPLES} 条`,
    })
  }
  const validityReasons = deduplicateReasons(reasons)
  const validity: MeasurementValidity = validityReasons.some((reason) => reason.severity === 'error')
    ? 'invalid'
    : validityReasons.some((reason) => reason.severity === 'warning')
      ? 'degraded'
      : 'valid'
  return {
    validity,
    validityReasons,
    methodologyVersion: aggregate.methodologyVersion,
    computedTime: new Date().toISOString(),
    counts: {
      formalTotal: aggregate.formalTotal,
      formalSuccessful: aggregate.formalSuccessful,
      formalFailed: aggregate.formalTotal - aggregate.formalSuccessful,
      formalUsable: aggregate.formalUsable,
      comparisonTotal: aggregate.formalTotal,
      comparisonComplete: aggregate.comparisonComplete,
      gatewayProbeTotal: aggregate.gatewayProbeTotal,
      gatewayProbeSuccessful: aggregate.gatewayProbeSuccessful,
      gatewayProbeFailed: aggregate.gatewayProbeFailed,
      mimicaiProbeTotal: aggregate.mimicaiProbeTotal,
      mimicaiProbeSuccessful: aggregate.mimicaiProbeSuccessful,
      mimicaiProbeFailed: aggregate.mimicaiProbeFailed,
    },
    mimicaiServiceLatency: estimateOfAggregate(
      aggregate.mimicaiServiceCount,
      aggregate.mimicaiServiceAverage,
      aggregate.mimicaiServiceVariance,
    ),
    gatewayEmptyLatency: estimateOfAggregate(
      aggregate.gatewayEmptyCount,
      aggregate.gatewayEmptyAverage,
      aggregate.gatewayEmptyVariance,
    ),
    gatewayPayloadLatency: estimateOfAggregate(
      aggregate.gatewayPayloadCount,
      aggregate.gatewayPayloadAverage,
      aggregate.gatewayPayloadVariance,
    ),
    gatewayLatency: estimateOfAggregate(
      aggregate.gatewayLatencyCount,
      aggregate.gatewayLatencyAverage,
      aggregate.gatewayLatencyVariance,
    ),
    speedLoss: {
      generation: ratioEstimateOfAggregate(
        aggregate.generationSpeedCount,
        aggregate.generationSpeedAverage,
        aggregate.generationSpeedVariance,
      ),
      throughput: ratioEstimateOfAggregate(
        aggregate.throughputSpeedCount,
        aggregate.throughputSpeedAverage,
        aggregate.throughputSpeedVariance,
      ),
    },
  }
}

function unitOfAggregate(aggregate: UnitAggregateRow, reasons: readonly ReasonAggregateRow[], instrumentHealth: InstrumentHealthResult): ObservationAttributionUnit {
  return {
    key: aggregate.unitKey,
    context: {
      phase: 'monitor',
      stage: aggregate.stage,
      concurrency: aggregate.concurrency,
      connectionMode: aggregate.connectionMode,
      protocol: aggregate.protocol,
      method: aggregate.method,
      path: aggregate.path,
      streaming: aggregate.streaming,
      requestDigest: aggregate.requestDigest,
    },
    result: attributionResultOfAggregate(
      aggregate,
      deduplicateReasons(reasons),
      instrumentHealth,
    ),
    instrumentHealth,
  }
}

function contextOf(measurement: MonitorSampleMeasurement): ExperimentUnitContext {
  return {
    phase: 'monitor',
    stage: measurement.stage,
    concurrency: measurement.concurrency,
    connectionMode: measurement.connectionMode,
    protocol: measurement.protocol,
    method: measurement.method,
    path: measurement.path,
    streaming: measurement.streaming,
    requestDigest: measurement.requestDigest,
  }
}

export function attributedObservationOfMeasurement(measurement: MonitorSampleMeasurement): AttributedObservation {
  return {
    unitKey: measurement.unitKey,
    comparisonGroupId: measurement.comparisonGroupId,
    plannedLatencyMilliseconds: measurement.plannedLatencyMilliseconds,
    plannedGenerationSpeed: measurement.plannedGenerationSpeed,
    plannedThroughputSpeed: measurement.plannedThroughputSpeed,
    mimicaiServiceLatencyMilliseconds: measurement.mimicaiServiceLatencyMilliseconds,
    gatewayEmptyLatencyMilliseconds: measurement.gatewayEmptyLatencyMilliseconds,
    gatewayPayloadLatencyMilliseconds: measurement.gatewayPayloadLatencyMilliseconds,
    gatewayLatencyMilliseconds: measurement.gatewayLatencyMilliseconds,
    generationSpeedLoss: measurement.generationSpeedLoss,
    throughputSpeedLoss: measurement.throughputSpeedLoss,
    planAssociationValid: measurement.planAssociationValid,
    validity: measurementValidityOf(measurement.sampleValidity),
    validityReasons: reasonsOf(measurement.sampleValidityReasons),
    methodologyVersion: measurement.methodologyVersion,
  }
}

export function analyzeMonitorMeasurements(measurements: readonly MonitorSampleMeasurement[], instrumentSamples: readonly InstrumentSampleFacts[] = []): ObservationAnalysis {
  const byUnit = new Map<string, MonitorSampleMeasurement[]>()
  for (const measurement of measurements) {
    const group = byUnit.get(measurement.unitKey)
    if (group === undefined) byUnit.set(measurement.unitKey, [measurement])
    else group.push(measurement)
  }

  const units: ObservationAttributionUnit[] = []
  for (const [unitKey, unitMeasurements] of byUnit) {
    const instrumentHealth = instrumentHealthOf(unitKey, unitMeasurements, instrumentSamples)
    units.push({
      key: unitKey,
      context: contextOf(unitMeasurements[0]!),
      result: attributionResultOf(unitMeasurements, instrumentHealth),
      instrumentHealth,
    })
  }

  const gatewayProbes = measurements.filter((measurement) => measurement.gatewayProbeId !== null)
  const mimicaiProbes = measurements.filter((measurement) => measurement.mimicaiProbeId !== null)
  return {
    units,
    observations: new Map(measurements.map((measurement) => [
      measurement.id,
      attributedObservationOfMeasurement(measurement),
    ])),
    probes: {
      gatewayTotal: gatewayProbes.length,
      gatewaySuccessful: gatewayProbes.filter((measurement) => measurement.gatewayProbeSucceeded).length,
      gatewayFailed: gatewayProbes.filter((measurement) => measurement.gatewayProbeSucceeded === false).length,
      mimicaiTotal: mimicaiProbes.length,
      mimicaiSuccessful: mimicaiProbes.filter((measurement) => measurement.mimicaiProbeSucceeded).length,
      mimicaiFailed: mimicaiProbes.filter((measurement) => measurement.mimicaiProbeSucceeded === false).length,
    },
  }
}

async function loadProbeMetrics(db: Database, monitorId: string, windowStart: Date, windowEnd: Date): Promise<MonitorProbeMetrics> {
  const rows = await db.observation.groupBy({
    by: ['probeEndpoint', 'succeeded', 'gatewayAvailability'],
    where: {
      monitorId,
      phase: 'Probe',
      startedTime: { gte: windowStart, lte: windowEnd },
    },
    _count: { _all: true },
  })
  return probeMetricsOf(rows.map((row: ProbeGroupRow) => ({
    probeEndpoint: row.probeEndpoint,
    succeeded: row.succeeded,
    gatewayAvailability: row.gatewayAvailability,
    count: row._count._all,
  })))
}

async function loadBucketProbeMetrics(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, windows: ReturnType<typeof monitorBucketWindows>): Promise<Map<number, MonitorProbeMetrics>> {
  const firstWindow = windows[0]
  if (firstWindow === undefined) return new Map()
  const cursor = firstWindow.startTime
  const bucketMilliseconds = firstWindow.endTime.getTime() - firstWindow.startTime.getTime()
  const rows = await db.$queryRaw<ProbeBucketRow[]>`
    SELECT
      FLOOR(
        EXTRACT(EPOCH FROM ("startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
      )::int AS "bucketIndex",
      "probeEndpoint"::text AS "probeEndpoint",
      "succeeded",
      "gatewayAvailability"::text AS "gatewayAvailability",
      COUNT(*)::int AS "total"
    FROM "Observation"
    WHERE "monitorId" = ${monitorId}
      AND "phase" = 'Probe'
      AND "startedTime" >= ${windowStart}
      AND "startedTime" < ${windowEnd}
    GROUP BY 1, 2, 3, 4
  `
  const grouped = new Map<number, ProbeBucketRow[]>()
  for (const row of rows) {
    const bucketIndex = Number(row.bucketIndex)
    if (bucketIndex < 0 || bucketIndex >= windows.length) continue
    const existing = grouped.get(bucketIndex) ?? []
    existing.push(row)
    grouped.set(bucketIndex, existing)
  }
  return new Map([...grouped].map(([bucketIndex, bucketRows]) => [
    bucketIndex,
    probeMetricsOf(bucketRows.map((row) => ({
      probeEndpoint: row.probeEndpoint,
      succeeded: row.succeeded,
      gatewayAvailability: row.gatewayAvailability,
      count: Number(row.total),
    }))),
  ]))
}

async function loadMetricAggregates(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, windows: ReturnType<typeof monitorBucketWindows>): Promise<MetricAggregateRow[]> {
  const firstWindow = windows[0]
  if (firstWindow === undefined) return []
  const cursor = firstWindow.startTime
  const bucketMilliseconds = firstWindow.endTime.getTime() - firstWindow.startTime.getTime()
  return db.$queryRaw<MetricAggregateRow[]>`
    WITH bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM ("startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        "MonitorSampleMeasurement".*
      FROM "MonitorSampleMeasurement"
      WHERE "monitorId" = ${monitorId}
        AND "startedTime" >= ${windowStart}
        AND "startedTime" <= ${windowEnd}
    ),
    aggregates AS (
      SELECT
        CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
        COUNT(*)::int AS "formalTotal",
        COUNT(*) FILTER (WHERE "succeeded")::int AS "success",
        COUNT("latencyMilliseconds") FILTER (WHERE "succeeded")::int AS "latencyCount",
        AVG("latencyMilliseconds") FILTER (WHERE "succeeded") AS "latencyAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "latencyMilliseconds")
          FILTER (WHERE "succeeded") AS "latencyP50",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "latencyMilliseconds")
          FILTER (WHERE "succeeded") AS "latencyP95",
        COUNT(*) FILTER (WHERE "succeeded")::int AS "durationCount",
        AVG("totalDurationMilliseconds") FILTER (WHERE "succeeded") AS "durationAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "totalDurationMilliseconds")
          FILTER (WHERE "succeeded") AS "durationP50",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "totalDurationMilliseconds")
          FILTER (WHERE "succeeded") AS "durationP95",
        COUNT("generationSpeed") FILTER (WHERE "succeeded")::int AS "generationCount",
        AVG("generationSpeed") FILTER (WHERE "succeeded") AS "generationAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "generationSpeed")
          FILTER (WHERE "succeeded") AS "generationP50",
        COUNT("throughputSpeed") FILTER (WHERE "succeeded")::int AS "throughputCount",
        AVG("throughputSpeed") FILTER (WHERE "succeeded") AS "throughputAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "throughputSpeed")
          FILTER (WHERE "succeeded") AS "throughputP50",
        COALESCE(SUM("inputUnits") FILTER (WHERE "succeeded"), 0)::int AS "inputUnits",
        COALESCE(SUM("outputUnits") FILTER (WHERE "succeeded"), 0)::int AS "outputUnits",
        COALESCE(SUM("requestBytes"), 0)::int AS "requestBytes",
        COALESCE(SUM("responseBytes"), 0)::int AS "responseBytes",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'Available')::int AS "availableCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'GatewayFailed')::int AS "gatewayFailedCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'SimulatorUnavailable')::int AS "simulatorUnavailableCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'MeasurementInvalid')::int AS "measurementInvalidCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'NotSent')::int AS "notSentCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" = 'Interrupted')::int AS "interruptedCount",
        COUNT(*) FILTER (WHERE "gatewayAvailability" IN ('Inconclusive', 'NotApplicable'))::int AS "inconclusiveCount",
        COUNT("mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "mimicaiServiceCount",
        AVG("mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "mimicaiServiceAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "mimicaiServiceP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "mimicaiServiceP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "mimicaiServiceP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "mimicaiServiceLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "mimicaiServiceP99",
        COUNT("gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "gatewayEmptyCount",
        AVG("gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayEmptyAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayEmptyP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayEmptyP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayEmptyP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "gatewayEmptyLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayEmptyP99",
        COUNT("gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "gatewayPayloadCount",
        AVG("gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayPayloadAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayPayloadP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayPayloadP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayPayloadP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "gatewayPayloadLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayPayloadP99",
        COUNT("gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "gatewayLatencyCount",
        AVG("gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayLatencyAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayLatencyP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayLatencyP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayLatencyP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "gatewayLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayLatencyP99",
        COUNT("generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "generationLossCount",
        AVG("generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "generationLossAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "generationLossP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "generationLossP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "generationLossP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "generationSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "generationLossP99",
        COUNT("throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "throughputLossCount",
        AVG("throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "throughputLossAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "throughputLossP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "throughputLossP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "throughputLossP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "throughputSpeedLoss")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "throughputLossP99",
        COUNT(*) FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "planSampleSize",
        AVG("plannedLatencyMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "planLatencyAverage",
        AVG("plannedGenerationSpeed")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "planGenerationAverage",
        AVG("plannedThroughputSpeed")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "planThroughputAverage"
      FROM bucketed
      GROUP BY GROUPING SETS ((bucket_index), ())
    )
    SELECT * FROM aggregates ORDER BY "bucketIndex"
  `
}

async function loadUnitAggregates(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, windows: ReturnType<typeof monitorBucketWindows>): Promise<UnitAggregateRow[]> {
  const firstWindow = windows[0]
  if (firstWindow === undefined) return []
  const cursor = firstWindow.startTime
  const bucketMilliseconds = firstWindow.endTime.getTime() - firstWindow.startTime.getTime()
  return db.$queryRaw<UnitAggregateRow[]>`
    WITH bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM ("startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        "MonitorSampleMeasurement".*
      FROM "MonitorSampleMeasurement"
      WHERE "monitorId" = ${monitorId}
        AND "startedTime" >= ${windowStart}
        AND "startedTime" <= ${windowEnd}
    )
    SELECT
      CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
      "unitKey",
      (ARRAY_AGG("stage" ORDER BY "startedTime", "id"))[1] AS "stage",
      (ARRAY_AGG("concurrency" ORDER BY "startedTime", "id"))[1] AS "concurrency",
      (ARRAY_AGG("connectionMode" ORDER BY "startedTime", "id"))[1] AS "connectionMode",
      (ARRAY_AGG("protocol" ORDER BY "startedTime", "id"))[1] AS "protocol",
      (ARRAY_AGG("method" ORDER BY "startedTime", "id"))[1] AS "method",
      (ARRAY_AGG("path" ORDER BY "startedTime", "id"))[1] AS "path",
      (ARRAY_AGG("streaming" ORDER BY "startedTime", "id"))[1] AS "streaming",
      (ARRAY_AGG("requestDigest" ORDER BY "startedTime", "id"))[1] AS "requestDigest",
      MIN("methodologyVersion") AS "methodologyVersion",
      MIN("startedTime") AS "startedTime",
      MAX("finishedTime") AS "finishedTime",
      COUNT(*)::int AS "formalTotal",
      COUNT(*) FILTER (WHERE "succeeded")::int AS "formalSuccessful",
      COUNT(*) FILTER (WHERE "formalUsable")::int AS "formalUsable",
      COUNT(*) FILTER (WHERE "comparisonComplete")::int AS "comparisonComplete",
      COUNT(*) FILTER (WHERE "gatewayProbeId" IS NOT NULL)::int AS "gatewayProbeTotal",
      COUNT(*) FILTER (WHERE "gatewayProbeId" IS NOT NULL AND "gatewayProbeSucceeded")
        ::int AS "gatewayProbeSuccessful",
      COUNT(*) FILTER (WHERE "gatewayProbeId" IS NOT NULL AND NOT "gatewayProbeSucceeded")
        ::int AS "gatewayProbeFailed",
      COUNT(*) FILTER (WHERE "mimicaiProbeId" IS NOT NULL)::int AS "mimicaiProbeTotal",
      COUNT(*) FILTER (WHERE "mimicaiProbeId" IS NOT NULL AND "mimicaiProbeSucceeded")
        ::int AS "mimicaiProbeSuccessful",
      COUNT(*) FILTER (WHERE "mimicaiProbeId" IS NOT NULL AND NOT "mimicaiProbeSucceeded")
        ::int AS "mimicaiProbeFailed",
      COUNT("mimicaiServiceLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete")::int AS "mimicaiServiceCount",
      AVG("mimicaiServiceLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "mimicaiServiceAverage",
      VAR_SAMP("mimicaiServiceLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "mimicaiServiceVariance",
      COUNT("gatewayEmptyLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete")::int AS "gatewayEmptyCount",
      AVG("gatewayEmptyLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayEmptyAverage",
      VAR_SAMP("gatewayEmptyLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayEmptyVariance",
      COUNT("gatewayPayloadLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete")::int AS "gatewayPayloadCount",
      AVG("gatewayPayloadLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayPayloadAverage",
      VAR_SAMP("gatewayPayloadLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayPayloadVariance",
      COUNT("gatewayLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete")::int AS "gatewayLatencyCount",
      AVG("gatewayLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayLatencyAverage",
      VAR_SAMP("gatewayLatencyMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayLatencyVariance",
      COUNT("generationSpeedLoss")
        FILTER (WHERE "formalUsable")::int AS "generationSpeedCount",
      AVG("generationSpeedLoss")
        FILTER (WHERE "formalUsable") AS "generationSpeedAverage",
      VAR_SAMP("generationSpeedLoss")
        FILTER (WHERE "formalUsable") AS "generationSpeedVariance",
      COUNT("throughputSpeedLoss")
        FILTER (WHERE "formalUsable")::int AS "throughputSpeedCount",
      AVG("throughputSpeedLoss")
        FILTER (WHERE "formalUsable") AS "throughputSpeedAverage",
      VAR_SAMP("throughputSpeedLoss")
        FILTER (WHERE "formalUsable") AS "throughputSpeedVariance",
      BOOL_OR("requiresGenerationSpeed") AS "requiresGenerationSpeed",
      BOOL_OR("requiresThroughputSpeed") AS "requiresThroughputSpeed"
    FROM bucketed
    GROUP BY GROUPING SETS ((bucket_index, "unitKey"), ("unitKey"))
    ORDER BY "bucketIndex", "unitKey"
  `
}

async function loadReasonAggregates(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, windows: ReturnType<typeof monitorBucketWindows>): Promise<ReasonAggregateRow[]> {
  const firstWindow = windows[0]
  if (firstWindow === undefined) return []
  const cursor = firstWindow.startTime
  const bucketMilliseconds = firstWindow.endTime.getTime() - firstWindow.startTime.getTime()
  return db.$queryRaw<ReasonAggregateRow[]>`
    WITH bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM ("startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        "unitKey",
        "unitReasons"
      FROM "MonitorSampleMeasurement"
      WHERE "monitorId" = ${monitorId}
        AND "startedTime" >= ${windowStart}
        AND "startedTime" <= ${windowEnd}
    ),
    reasons AS (
      SELECT
        bucket_index,
        "unitKey",
        reason->>'code' AS code,
        reason->>'severity' AS severity,
        reason->>'message' AS message
      FROM bucketed
      CROSS JOIN LATERAL jsonb_array_elements("unitReasons") AS reason
    )
    SELECT DISTINCT
      CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
      "unitKey",
      code,
      severity,
      message
    FROM reasons
    WHERE code IS NOT NULL
      AND severity IN ('warning', 'error')
    GROUP BY GROUPING SETS (
      (bucket_index, "unitKey", code, severity, message),
      ("unitKey", code, severity, message)
    )
  `
}

async function loadInstrumentAggregates(db: Database, monitorId: string, windowStart: Date, windowEnd: Date): Promise<InstrumentAggregateRow[]> {
  return db.$queryRaw<InstrumentAggregateRow[]>`
    SELECT
      NULLIF("metadata"->>'unitKey', '') AS "unitKey",
      COALESCE(jsonb_typeof("metadata"->'unitKey') = 'string', false) AS "hasUnitKey",
      NULLIF("metadata"->>'stage', '') AS "stage",
      COALESCE("metadata" ? 'stage', false) AS "hasStage",
      ("metadata"->>'concurrency')::int AS "concurrency",
      COALESCE("metadata" ? 'concurrency', false) AS "hasConcurrency",
      NULLIF("metadata"->>'connectionMode', '') AS "connectionMode",
      COALESCE("metadata" ? 'connectionMode', false) AS "hasConnectionMode",
      COUNT(*)::int AS "sampleCount",
      MIN("recordedTime") AS "minimumRecordedTime",
      MAX("recordedTime") AS "maximumRecordedTime",
      MAX("eventLoopDelayMilliseconds") AS "eventLoopDelayMilliseconds",
      MAX("timerDriftMilliseconds") AS "timerDriftMilliseconds",
      MAX("queueDepth") AS "queueDepth",
      MAX("writeLatencyMilliseconds") AS "writeLatencyMilliseconds",
      MAX(NULLIF("metadata"->>'queueCapacity', '')::double precision) AS "queueCapacity",
      COALESCE(SUM(COALESCE(NULLIF("metadata"->>'queueOverflowCount', '')::double precision, 0)), 0)
        AS "queueOverflowCount",
      COALESCE(SUM(COALESCE(NULLIF("metadata"->>'queueDroppedCount', '')::double precision, 0)), 0)
        AS "queueDroppedCount",
      COALESCE(SUM(COALESCE(NULLIF("metadata"->>'writeFailureCount', '')::double precision, 0)), 0)
        AS "writeFailureCount",
      COALESCE(MAX(NULLIF("metadata"->>'instrumentBufferOverflowCount', '')::double precision), 0)
        AS "instrumentBufferOverflowCount",
      COALESCE(MAX(NULLIF("metadata"->>'instrumentBufferDroppedCount', '')::double precision), 0)
        AS "instrumentBufferDroppedCount",
      MAX(NULLIF("metadata"->>'memoryUsedRatio', '')::double precision) AS "memoryUsedRatio",
      MAX(NULLIF("metadata"->>'cpuPercent', '')::double precision) AS "cpuPercent"
    FROM "InstrumentSample"
    WHERE "monitorId" = ${monitorId}
      AND "recordedTime" >= ${windowStart}
      AND "recordedTime" <= ${windowEnd}
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
  `
}

function emptyMetricAggregate(bucketIndex: number): MetricAggregateRow {
  return {
    bucketIndex,
    formalTotal: 0,
    success: 0,
    latencyCount: 0,
    latencyAverage: null,
    latencyP50: null,
    latencyP95: null,
    durationCount: 0,
    durationAverage: null,
    durationP50: null,
    durationP95: null,
    generationCount: 0,
    generationAverage: null,
    generationP50: null,
    throughputCount: 0,
    throughputAverage: null,
    throughputP50: null,
    inputUnits: 0,
    outputUnits: 0,
    requestBytes: 0,
    responseBytes: 0,
    availableCount: 0,
    gatewayFailedCount: 0,
    simulatorUnavailableCount: 0,
    measurementInvalidCount: 0,
    notSentCount: 0,
    interruptedCount: 0,
    inconclusiveCount: 0,
    mimicaiServiceCount: 0,
    mimicaiServiceAverage: null,
    mimicaiServiceP50: null,
    mimicaiServiceP90: null,
    mimicaiServiceP95: null,
    mimicaiServiceP99: null,
    gatewayEmptyCount: 0,
    gatewayEmptyAverage: null,
    gatewayEmptyP50: null,
    gatewayEmptyP90: null,
    gatewayEmptyP95: null,
    gatewayEmptyP99: null,
    gatewayPayloadCount: 0,
    gatewayPayloadAverage: null,
    gatewayPayloadP50: null,
    gatewayPayloadP90: null,
    gatewayPayloadP95: null,
    gatewayPayloadP99: null,
    gatewayLatencyCount: 0,
    gatewayLatencyAverage: null,
    gatewayLatencyP50: null,
    gatewayLatencyP90: null,
    gatewayLatencyP95: null,
    gatewayLatencyP99: null,
    generationLossCount: 0,
    generationLossAverage: null,
    generationLossP50: null,
    generationLossP90: null,
    generationLossP95: null,
    generationLossP99: null,
    throughputLossCount: 0,
    throughputLossAverage: null,
    throughputLossP50: null,
    throughputLossP90: null,
    throughputLossP95: null,
    throughputLossP99: null,
    planSampleSize: 0,
    planLatencyAverage: null,
    planGenerationAverage: null,
    planThroughputAverage: null,
  }
}

function emptyDurationDistribution(): DurationDistribution {
  return {
    sampleSize: 0,
    averageMilliseconds: null,
    p50Milliseconds: null,
    p90Milliseconds: null,
    p95Milliseconds: null,
    p99Milliseconds: null,
  }
}

function emptyRatioDistribution(): RatioDistribution {
  return {
    sampleSize: 0,
    average: null,
    p50: null,
    p90: null,
    p95: null,
    p99: null,
  }
}

function durationDistributionOf(row: MetricAggregateRow, metric: 'mimicaiService' | 'gatewayEmpty' | 'gatewayPayload' | 'gatewayLatency'): DurationDistribution {
  switch (metric) {
    case 'mimicaiService':
      return {
        sampleSize: row.mimicaiServiceCount,
        averageMilliseconds: row.mimicaiServiceAverage,
        p50Milliseconds: row.mimicaiServiceP50,
        p90Milliseconds: row.mimicaiServiceP90,
        p95Milliseconds: row.mimicaiServiceP95,
        p99Milliseconds: row.mimicaiServiceP99,
      }
    case 'gatewayEmpty':
      return {
        sampleSize: row.gatewayEmptyCount,
        averageMilliseconds: row.gatewayEmptyAverage,
        p50Milliseconds: row.gatewayEmptyP50,
        p90Milliseconds: row.gatewayEmptyP90,
        p95Milliseconds: row.gatewayEmptyP95,
        p99Milliseconds: row.gatewayEmptyP99,
      }
    case 'gatewayPayload':
      return {
        sampleSize: row.gatewayPayloadCount,
        averageMilliseconds: row.gatewayPayloadAverage,
        p50Milliseconds: row.gatewayPayloadP50,
        p90Milliseconds: row.gatewayPayloadP90,
        p95Milliseconds: row.gatewayPayloadP95,
        p99Milliseconds: row.gatewayPayloadP99,
      }
    case 'gatewayLatency':
      return {
        sampleSize: row.gatewayLatencyCount,
        averageMilliseconds: row.gatewayLatencyAverage,
        p50Milliseconds: row.gatewayLatencyP50,
        p90Milliseconds: row.gatewayLatencyP90,
        p95Milliseconds: row.gatewayLatencyP95,
        p99Milliseconds: row.gatewayLatencyP99,
      }
  }
}

function ratioDistributionOf(row: MetricAggregateRow, metric: 'generation' | 'throughput'): RatioDistribution {
  return metric === 'generation'
    ? {
        sampleSize: row.generationLossCount,
        average: row.generationLossAverage,
        p50: row.generationLossP50,
        p90: row.generationLossP90,
        p95: row.generationLossP95,
        p99: row.generationLossP99,
      }
    : {
        sampleSize: row.throughputLossCount,
        average: row.throughputLossAverage,
        p50: row.throughputLossP50,
        p90: row.throughputLossP90,
        p95: row.throughputLossP95,
        p99: row.throughputLossP99,
      }
}

function conclusionOfUnits(units: readonly ObservationAttributionUnit[], validity: MeasurementValidity, validityReasons: readonly ValidityReason[], methodologyVersion: string | null): AttributionConclusion {
  const primary = selectAttributionUnit(units)
  const formal = units.reduce((counts, unit) => ({
    total: counts.total + unit.result.counts.formalTotal,
    successful: counts.successful + unit.result.counts.formalSuccessful,
    failed: counts.failed + unit.result.counts.formalFailed,
    usable: counts.usable + (
      unit.result.validity === 'invalid'
        ? 0
        : unit.result.counts.formalUsable
    ),
  }), {
    total: 0,
    successful: 0,
    failed: 0,
    usable: 0,
  })
  const unitCounts = units.reduce((counts, unit) => ({
    total: counts.total + 1,
    valid: counts.valid + (unit.result.validity === 'valid' ? 1 : 0),
    degraded: counts.degraded + (unit.result.validity === 'degraded' ? 1 : 0),
    invalid: counts.invalid + (unit.result.validity === 'invalid' ? 1 : 0),
  }), {
    total: 0,
    valid: 0,
    degraded: 0,
    invalid: 0,
  })
  const selection: AttributionConclusion['selection'] = primary === null
    ? 'no_units'
    : units.length === 1
      ? 'single_unit'
      : primary.result.validity === 'valid'
        ? 'highest_valid_concurrency'
        : primary.result.validity === 'degraded'
          ? 'highest_degraded_concurrency'
          : 'highest_invalid_concurrency'
  return {
    validity: primary?.result.validity ?? 'invalid',
    validityReasons: primary?.result.validityReasons ?? validityReasons,
    overallValidity: validity,
    overallValidityReasons: validityReasons,
    methodologyVersion,
    selection,
    primaryUnit: primary === null
      ? null
      : {
          key: primary.key,
          stage: primary.context?.stage ?? null,
          concurrency: primary.context?.concurrency ?? null,
          validity: primary.result.validity,
          validityReasons: primary.result.validityReasons,
          counts: primary.result.counts,
          mimicaiServiceLatency: primary.result.mimicaiServiceLatency,
          gatewayEmptyLatency: primary.result.gatewayEmptyLatency,
          gatewayPayloadLatency: primary.result.gatewayPayloadLatency,
          gatewayLatency: primary.result.gatewayLatency,
          generationSpeedLoss: primary.result.speedLoss.generation,
          throughputSpeedLoss: primary.result.speedLoss.throughput,
        },
    formal: {
      ...formal,
      failureRate: formal.total === 0 ? null : formal.failed / formal.total,
    },
    units: unitCounts,
  }
}

function attributionSummaryOf(units: readonly ObservationAttributionUnit[], metrics: MetricAggregateRow): AttributionSummary {
  const additionalReasons: MeasurementIssue[] = []
  const methodologyVersions = [...new Set(
    units.map((unit) => unit.result.methodologyVersion),
  )].sort()
  if (units.length === 0) {
    additionalReasons.push({
      code: 'NO_FORMAL_OBSERVATIONS',
      severity: 'error',
      message: '没有正式请求观测',
    })
  }
  if (methodologyVersions.length > 1) {
    additionalReasons.push({
      code: 'MIXED_METHODOLOGY_VERSIONS',
      severity: 'error',
      message: `损耗测算结果混用了多个方法版本：${methodologyVersions.join(', ')}`,
    })
  }
  const validityReasons = deduplicateReasons([
    ...units.flatMap((unit) => unit.result.validityReasons),
    ...additionalReasons,
  ])
  const hasInvalidUnit = units.some((unit) => unit.result.validity === 'invalid')
  const hasDegradedUnit = units.some((unit) => unit.result.validity === 'degraded')
  const validity: MeasurementValidity = (
    units.length === 0
    || methodologyVersions.length > 1
    || hasInvalidUnit
    || validityReasons.some((reason) => reason.severity === 'error')
  )
    ? 'invalid'
    : hasDegradedUnit || validityReasons.some((reason) => reason.severity === 'warning')
      ? 'degraded'
      : 'valid'
  const methodologyVersion = methodologyVersions.length === 1
    ? methodologyVersions[0] ?? null
    : null
  const mixedMethodology = methodologyVersions.length > 1
  const comparisons: AttributionComparisonCounts = {
    total: units.reduce((sum, unit) => sum + unit.result.counts.comparisonTotal, 0),
    complete: units.reduce((sum, unit) => sum + unit.result.counts.comparisonComplete, 0),
  }
  const probes: AttributionProbeCounts = {
    gatewayTotal: units.reduce((sum, unit) => sum + unit.result.counts.gatewayProbeTotal, 0),
    gatewaySuccessful: units.reduce((sum, unit) => sum + unit.result.counts.gatewayProbeSuccessful, 0),
    gatewayFailed: units.reduce((sum, unit) => sum + unit.result.counts.gatewayProbeFailed, 0),
    mimicaiTotal: units.reduce((sum, unit) => sum + unit.result.counts.mimicaiProbeTotal, 0),
    mimicaiSuccessful: units.reduce((sum, unit) => sum + unit.result.counts.mimicaiProbeSuccessful, 0),
    mimicaiFailed: units.reduce((sum, unit) => sum + unit.result.counts.mimicaiProbeFailed, 0),
  }
  return {
    validity,
    validityReasons,
    methodologyVersion,
    units,
    conclusion: conclusionOfUnits(units, validity, validityReasons, methodologyVersion),
    comparisons,
    probes,
    mimicaiServiceLatency: mixedMethodology
      ? emptyDurationDistribution()
      : durationDistributionOf(metrics, 'mimicaiService'),
    gatewayEmptyLatency: mixedMethodology
      ? emptyDurationDistribution()
      : durationDistributionOf(metrics, 'gatewayEmpty'),
    gatewayPayloadLatency: mixedMethodology
      ? emptyDurationDistribution()
      : durationDistributionOf(metrics, 'gatewayPayload'),
    gatewayLatency: mixedMethodology
      ? emptyDurationDistribution()
      : durationDistributionOf(metrics, 'gatewayLatency'),
    generationSpeedLoss: mixedMethodology
      ? emptyRatioDistribution()
      : ratioDistributionOf(metrics, 'generation'),
    throughputSpeedLoss: mixedMethodology
      ? emptyRatioDistribution()
      : ratioDistributionOf(metrics, 'throughput'),
    plan: {
      sampleSize: mixedMethodology ? 0 : metrics.planSampleSize,
      latencyAverageMilliseconds: mixedMethodology ? null : metrics.planLatencyAverage,
      generationSpeedAverage: mixedMethodology ? null : metrics.planGenerationAverage,
      throughputSpeedAverage: mixedMethodology ? null : metrics.planThroughputAverage,
    },
  }
}

function summaryMetricsOf(metrics: MetricAggregateRow, units: readonly ObservationAttributionUnit[], probeMetrics: MonitorProbeMetrics | undefined): MonitorSummaryMetrics {
  const formalAvailability = availabilityCountsOf([
    { outcome: 'available', count: metrics.availableCount },
    { outcome: 'gateway_failed', count: metrics.gatewayFailedCount },
    { outcome: 'simulator_unavailable', count: metrics.simulatorUnavailableCount },
    { outcome: 'measurement_invalid', count: metrics.measurementInvalidCount },
    { outcome: 'not_sent', count: metrics.notSentCount },
    { outcome: 'interrupted', count: metrics.interruptedCount },
    { outcome: 'inconclusive', count: metrics.inconclusiveCount },
  ])
  const availability = probeMetrics?.availability === undefined
    ? formalAvailability
    : mergeAvailabilityCounts(formalAvailability, probeMetrics.availability)
  return {
    total: metrics.formalTotal,
    success: metrics.success,
    failed: metrics.formalTotal - metrics.success,
    successRate: metrics.formalTotal === 0 ? 0 : metrics.success / metrics.formalTotal,
    availability,
    gatewayProbeCount: probeMetrics?.gatewayProbeCount ?? 0,
    gatewayProbeSuccess: probeMetrics?.gatewayProbeSuccess ?? 0,
    mimicaiProbeCount: probeMetrics?.mimicaiProbeCount ?? 0,
    mimicaiProbeSuccess: probeMetrics?.mimicaiProbeSuccess ?? 0,
    latencyAverageMilliseconds: metrics.latencyAverage,
    latencyP50Milliseconds: metrics.latencyP50,
    latencyP95Milliseconds: metrics.latencyP95,
    totalDurationAverageMilliseconds: metrics.durationAverage,
    totalDurationP50Milliseconds: metrics.durationP50,
    totalDurationP95Milliseconds: metrics.durationP95,
    generationSpeedAverage: metrics.generationAverage,
    generationSpeedP50: metrics.generationP50,
    throughputSpeedAverage: metrics.throughputAverage,
    throughputSpeedP50: metrics.throughputP50,
    inputUnits: metrics.inputUnits,
    outputUnits: metrics.outputUnits,
    totalUnits: metrics.inputUnits + metrics.outputUnits,
    requestBytes: metrics.requestBytes,
    responseBytes: metrics.responseBytes,
    attribution: attributionSummaryOf(units, metrics),
  }
}

async function loadMonitorErrors(db: Database, monitorId: string, windowStart: Date, windowEnd: Date): Promise<MonitorErrorCount[]> {
  const rows = await db.monitorSampleMeasurement.groupBy({
    by: ['errorCode'],
    where: {
      monitorId,
      succeeded: false,
      startedTime: { gte: windowStart, lte: windowEnd },
    },
    _count: { _all: true },
  })
  return rows
    .map((row) => ({
      code: row.errorCode ?? 'UNKNOWN',
      count: row._count._all,
    }))
    .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code))
}

export async function aggregateMonitorWindow(db: Database, monitorId: string, windowDays: number, now = new Date()): Promise<MonitorWindowAggregate> {
  const end = now
  const start = new Date(end.getTime() - windowDays * 86_400_000)
  const windows = monitorBucketWindows(start, end)
  const [
    metricRows,
    unitRows,
    reasonRows,
    instrumentGroups,
    probeMetrics,
    bucketProbeMetrics,
    errors,
  ] = await Promise.all([
    loadMetricAggregates(db, monitorId, start, end, windows),
    loadUnitAggregates(db, monitorId, start, end, windows),
    loadReasonAggregates(db, monitorId, start, end, windows),
    loadInstrumentAggregates(db, monitorId, start, end),
    loadProbeMetrics(db, monitorId, start, end),
    loadBucketProbeMetrics(db, monitorId, start, end, windows),
    loadMonitorErrors(db, monitorId, start, end),
  ])

  const metricsByBucket = new Map(metricRows.map((row) => [Number(row.bucketIndex), row]))
  const unitAggregatesByBucket = new Map<number, UnitAggregateRow[]>()
  for (const row of unitRows) {
    const bucketIndex = Number(row.bucketIndex)
    const rows = unitAggregatesByBucket.get(bucketIndex) ?? []
    rows.push(row)
    unitAggregatesByBucket.set(bucketIndex, rows)
  }
  const reasonsByBucket = new Map<number, ReasonAggregateRow[]>()
  for (const row of reasonRows) {
    const bucketIndex = Number(row.bucketIndex)
    const rows = reasonsByBucket.get(bucketIndex) ?? []
    rows.push(row)
    reasonsByBucket.set(bucketIndex, rows)
  }
  const unitsOf = (bucketIndex: number): ObservationAttributionUnit[] => (
    (unitAggregatesByBucket.get(bucketIndex) ?? []).map((aggregate) => {
      const reasons = (reasonsByBucket.get(bucketIndex) ?? []).filter((reason) => (
        reason.unitKey === aggregate.unitKey
      ))
      return unitOfAggregate(
        aggregate,
        reasons,
        bucketIndex === -1
          ? instrumentHealthOfAggregate(aggregate, instrumentGroups)
          : evaluateInstrumentHealth([]),
      )
    })
  )

  const summary = summaryMetricsOf(
    metricsByBucket.get(-1) ?? emptyMetricAggregate(-1),
    unitsOf(-1),
    probeMetrics,
  )
  const buckets: MonitorBucketMetrics[] = windows.map((window, index) => {
    const bucketSummary = summaryMetricsOf(
      metricsByBucket.get(index) ?? emptyMetricAggregate(index),
      unitsOf(index),
      bucketProbeMetrics.get(index),
    )
    return {
      startTime: window.startTime.toISOString(),
      endTime: window.endTime.toISOString(),
      total: bucketSummary.total,
      success: bucketSummary.success,
      failed: bucketSummary.failed,
      successRate: bucketSummary.successRate,
      availability: bucketSummary.availability,
      gatewayProbeCount: bucketSummary.gatewayProbeCount,
      gatewayProbeSuccess: bucketSummary.gatewayProbeSuccess,
      mimicaiProbeCount: bucketSummary.mimicaiProbeCount,
      mimicaiProbeSuccess: bucketSummary.mimicaiProbeSuccess,
      latencyAverageMilliseconds: bucketSummary.latencyAverageMilliseconds,
      generationSpeedAverage: bucketSummary.generationSpeedAverage,
      throughputSpeedAverage: bucketSummary.throughputSpeedAverage,
      attribution: bucketSummary.attribution,
    }
  })
  return {
    summary,
    buckets,
    errors,
  }
}
