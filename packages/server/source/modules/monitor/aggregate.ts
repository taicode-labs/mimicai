import {
  type AttributionComparisonCounts,
  type AttributionConclusion,
  type AttributionProbeCounts,
  type AttributionResult,
  type AttributionSummary,
  DEFAULT_ATTRIBUTION_POLICY,
  type DurationDistribution,
  type DurationEstimate,
  evaluateInstrumentHealth,
  type GatewayAvailabilityCounts,
  type GatewayAvailabilityOutcome,
  type InstrumentHealthResult,
  type InstrumentSampleFacts,
  meanConfidenceInterval,
  type MeasurementIssue,
  type MeasurementValidity,
  type ObservationAttributionUnit,
  parseGatewayAvailabilityOutcome,
  type RatioDistribution,
  type RatioEstimate,
  selectAttributionUnit,
  type ValidityReason,
} from '@modules/measurement'
import { observationGatewayAvailabilitySql } from '@modules/observation'
import { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { monitorSampleCtes } from './sample-query'
import type { MonitorErrorCount } from './schema'
import {
  mergeAvailabilityCounts,
  type MonitorBucketMetrics,
  monitorBucketSizeMilliseconds,
  monitorBucketWindows,
  type MonitorProbeMetrics,
  type MonitorSummaryMetrics,
} from './stats'

const MINIMUM_FORMAL_SAMPLES = DEFAULT_ATTRIBUTION_POLICY.minimumFormalSamples
const MINIMUM_COMPARISON_GROUPS = DEFAULT_ATTRIBUTION_POLICY.minimumComparisonGroups
const CONFIDENCE_LEVEL = 0.95 as const
export const MONITOR_BUCKET_SNAPSHOT_VERSION = `monitor-bucket-v1:${DEFAULT_ATTRIBUTION_POLICY.version}`

interface ProbeBucketRow {
  readonly bucketIndex: number
  readonly probeEndpoint: string | null
  readonly succeeded: boolean
  readonly gatewayAvailability: string
  readonly total: number
}

interface AvailabilityCountEntry {
  readonly outcome: GatewayAvailabilityOutcome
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
  readonly comparisonGroupIds: string[]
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
  readonly gatewayDurationCount: number
  readonly gatewayDurationAverage: number | null
  readonly gatewayDurationVariance: number | null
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
  readonly latencyVariance: number | null
  readonly latencyP50: number | null
  readonly latencyP95: number | null
  readonly durationCount: number
  readonly durationAverage: number | null
  readonly durationVariance: number | null
  readonly durationP50: number | null
  readonly durationP95: number | null
  readonly generationCount: number
  readonly generationAverage: number | null
  readonly generationVariance: number | null
  readonly generationP50: number | null
  readonly throughputCount: number
  readonly throughputAverage: number | null
  readonly throughputVariance: number | null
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
  readonly gatewayDurationCount: number
  readonly gatewayDurationAverage: number | null
  readonly gatewayDurationP50: number | null
  readonly gatewayDurationP90: number | null
  readonly gatewayDurationP95: number | null
  readonly gatewayDurationP99: number | null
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
  readonly comparisonGroupId: string | null
  readonly hasComparisonGroupId: boolean
  readonly sampleCount: number
  readonly minimumRecordedTime: Date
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

interface InstrumentAggregatePayloadRow extends Omit<InstrumentAggregateRow, 'minimumRecordedTime'> {
  readonly minimumRecordedTime: unknown
}

interface SampleAggregatePayloadRow {
  readonly kind:
    | 'coverage'
    | 'error'
    | 'instrument'
    | 'metric'
    | 'probe'
    | 'reason'
    | 'unit'
  readonly payload: unknown
}

interface ErrorAggregateRow {
  readonly bucketIndex: number
  readonly code: string
  readonly count: number
}

interface CoverageAggregateRow {
  readonly bucketIndex: number
  readonly scheduled: number
  readonly manual: number
}

export interface MonitorNumericAggregate {
  readonly count: number
  readonly average: number | null
  readonly variance: number | null
}

export interface MonitorBucketAggregate {
  readonly total: number
  readonly success: number
  readonly failed: number
  readonly inputUnits: number
  readonly outputUnits: number
  readonly requestBytes: number
  readonly responseBytes: number
  readonly scheduledCount: number
  readonly manualCount: number
  readonly availability: GatewayAvailabilityCounts
  readonly gatewayProbeCount: number
  readonly gatewayProbeSuccess: number
  readonly mimicaiProbeCount: number
  readonly mimicaiProbeSuccess: number
  readonly latencyMilliseconds: MonitorNumericAggregate
  readonly totalDurationMilliseconds: MonitorNumericAggregate
  readonly generationSpeed: MonitorNumericAggregate
  readonly throughputSpeed: MonitorNumericAggregate
  readonly errors: readonly MonitorErrorCount[]
  readonly units: readonly UnitAggregateRow[]
  readonly reasons: readonly ReasonAggregateRow[]
}

export interface MonitorBucketAggregateSnapshot {
  readonly bucketStartTime: Date
  readonly aggregate: MonitorBucketAggregate
  readonly bucketMilliseconds: number
  readonly snapshotVersion: string
}

export interface MonitorWindowAggregateCache {
  readonly buckets: readonly MonitorBucketMetrics[]
  readonly bucketSnapshots: readonly MonitorBucketAggregateSnapshot[]
  readonly computedTime: Date
}

export interface MonitorCoverageCounts {
  readonly scheduled: number
  readonly manual: number
}

interface SampleAggregates {
  readonly coverageCounts: MonitorCoverageCounts
  readonly coverageBuckets: readonly CoverageAggregateRow[]
  readonly errors: readonly ErrorAggregateRow[]
  readonly instruments: readonly InstrumentAggregateRow[]
  readonly metrics: MetricAggregateRow[]
  readonly probes: readonly ProbeBucketRow[]
  readonly units: UnitAggregateRow[]
  readonly reasons: ReasonAggregateRow[]
}

interface LoadSampleAggregatesOptions {
  readonly overallOnly?: boolean
}

export interface MonitorWindowAggregate {
  readonly summary: MonitorSummaryMetrics
  readonly buckets: readonly MonitorBucketMetrics[]
  readonly bucketAggregates: readonly MonitorBucketAggregate[]
  readonly errors: readonly MonitorErrorCount[]
  readonly coverageCounts: MonitorCoverageCounts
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
          outcome: parseGatewayAvailabilityOutcome(row.gatewayAvailability),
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

function instrumentGroupMatchesUnit(row: InstrumentAggregateRow, aggregate: UnitAggregateRow): boolean {
  return row.hasComparisonGroupId
    && row.comparisonGroupId !== null
    && aggregate.comparisonGroupIds.includes(row.comparisonGroupId)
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
    executionId: null,
    monitorId: null,
    recordedTime: group.minimumRecordedTime,
    eventLoopDelayMilliseconds: group.eventLoopDelayMilliseconds,
    timerDriftMilliseconds: group.timerDriftMilliseconds,
    queueDepth: group.queueDepth,
    writeLatencyMilliseconds: group.writeLatencyMilliseconds,
    metadata: {
      ...(group.hasComparisonGroupId ? { comparisonGroupId: group.comparisonGroupId } : {}),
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
    gatewayDuration: estimateOfAggregate(
      aggregate.gatewayDurationCount,
      aggregate.gatewayDurationAverage,
      aggregate.gatewayDurationVariance,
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

function probeMetricsOfRows(rows: readonly ProbeBucketRow[]): MonitorProbeMetrics {
  return probeMetricsOf(rows.map((row) => ({
    probeEndpoint: row.probeEndpoint,
    succeeded: row.succeeded,
    gatewayAvailability: row.gatewayAvailability,
    count: Number(row.total),
  })))
}

function metricAggregateCte(includeBuckets = true): Prisma.Sql {
  const bucketIndex = includeBuckets
    ? Prisma.sql`CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END`
    : Prisma.sql`-1`
  const grouping = includeBuckets
    ? Prisma.sql`GROUP BY GROUPING SETS ((bucket_index), ())`
    : Prisma.empty
  return Prisma.sql`
    metric_aggregates AS (
      SELECT
        ${bucketIndex} AS "bucketIndex",
        COUNT(*)::int AS "formalTotal",
        COUNT(*) FILTER (WHERE "succeeded")::int AS "success",
        COUNT("latencyMilliseconds") FILTER (WHERE "succeeded")::int AS "latencyCount",
        AVG("latencyMilliseconds") FILTER (WHERE "succeeded") AS "latencyAverage",
        VAR_SAMP("latencyMilliseconds") FILTER (WHERE "succeeded") AS "latencyVariance",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "latencyMilliseconds")
          FILTER (WHERE "succeeded") AS "latencyP50",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "latencyMilliseconds")
          FILTER (WHERE "succeeded") AS "latencyP95",
        COUNT(*) FILTER (WHERE "succeeded")::int AS "durationCount",
        AVG("totalDurationMilliseconds") FILTER (WHERE "succeeded") AS "durationAverage",
        VAR_SAMP("totalDurationMilliseconds") FILTER (WHERE "succeeded") AS "durationVariance",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "totalDurationMilliseconds")
          FILTER (WHERE "succeeded") AS "durationP50",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "totalDurationMilliseconds")
          FILTER (WHERE "succeeded") AS "durationP95",
        COUNT("generationSpeed") FILTER (WHERE "succeeded")::int AS "generationCount",
        AVG("generationSpeed") FILTER (WHERE "succeeded") AS "generationAverage",
        VAR_SAMP("generationSpeed") FILTER (WHERE "succeeded") AS "generationVariance",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "generationSpeed")
          FILTER (WHERE "succeeded") AS "generationP50",
        COUNT("throughputSpeed") FILTER (WHERE "succeeded")::int AS "throughputCount",
        AVG("throughputSpeed") FILTER (WHERE "succeeded") AS "throughputAverage",
        VAR_SAMP("throughputSpeed") FILTER (WHERE "succeeded") AS "throughputVariance",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "throughputSpeed")
          FILTER (WHERE "succeeded") AS "throughputP50",
        COALESCE(SUM("inputUnits") FILTER (WHERE "succeeded"), 0) AS "inputUnits",
        COALESCE(SUM("outputUnits") FILTER (WHERE "succeeded"), 0) AS "outputUnits",
        COALESCE(SUM("requestBytes"), 0) AS "requestBytes",
        COALESCE(SUM("responseBytes"), 0) AS "responseBytes",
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
        COUNT("gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid')::int AS "gatewayDurationCount",
        AVG("gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayDurationAverage",
        PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayDurationP50",
        PERCENTILE_DISC(0.9) WITHIN GROUP (ORDER BY "gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayDurationP90",
        PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayDurationP95",
        PERCENTILE_DISC(0.99) WITHIN GROUP (ORDER BY "gatewayDurationMilliseconds")
          FILTER (WHERE "sampleValidity" <> 'Invalid') AS "gatewayDurationP99",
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
      ${grouping}
    )
  `
}

function unitAggregateCte(): Prisma.Sql {
  return Prisma.sql`
    unit_aggregates AS (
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
      COALESCE(
        ARRAY_AGG(DISTINCT "comparisonGroupId")
          FILTER (WHERE "comparisonGroupId" IS NOT NULL),
        ARRAY[]::text[]
      ) AS "comparisonGroupIds",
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
      COUNT("gatewayDurationMilliseconds")
        FILTER (WHERE "comparisonComplete")::int AS "gatewayDurationCount",
      AVG("gatewayDurationMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayDurationAverage",
      VAR_SAMP("gatewayDurationMilliseconds")
        FILTER (WHERE "comparisonComplete") AS "gatewayDurationVariance",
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
    )
  `
}

function reasonAggregateCte(cursor: Date, bucketMilliseconds: number): Prisma.Sql {
  return Prisma.sql`
    reason_bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM (reason_row.started_time - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        reason_row.unit_key AS "unitKey",
        reason_row.code,
        reason_row.severity,
        reason_row.message
      FROM monitor_unit_reason_rows reason_row
    ),
    reason_aggregates AS (
    SELECT DISTINCT
      CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
      "unitKey",
      code,
      severity,
      message
    FROM reason_bucketed
    WHERE code IS NOT NULL
      AND severity IN ('warning', 'error')
    GROUP BY GROUPING SETS (
      (bucket_index, "unitKey", code, severity, message),
      ("unitKey", code, severity, message)
    )
    )
  `
}

function dateFromJson(value: unknown, field: string): Date {
  const date = value instanceof Date
    ? value
    : new Date(String(value))
  if (!Number.isFinite(date.getTime())) {
    throw new Error(`Monitor aggregate ${field} is not a valid timestamp: ${String(value)}`)
  }
  return date
}

export function monitorBucketAggregateFromJson(value: unknown): MonitorBucketAggregate | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as Partial<MonitorBucketAggregate> & {
    readonly errors?: unknown
    readonly reasons?: unknown
    readonly units?: unknown
  }
  if (
    !Array.isArray(candidate.errors)
    || !Array.isArray(candidate.reasons)
    || !Array.isArray(candidate.units)
  ) {
    return null
  }
  const units: UnitAggregateRow[] = []
  for (const item of candidate.units) {
    if (typeof item !== 'object' || item === null) return null
    const unit = item as Partial<UnitAggregateRow> & {
      readonly finishedTime?: unknown
      readonly startedTime?: unknown
    }
    try {
      units.push({
        ...unit,
        comparisonGroupIds: Array.isArray(unit.comparisonGroupIds)
          ? unit.comparisonGroupIds.filter((entry): entry is string => typeof entry === 'string')
          : [],
        finishedTime: dateFromJson(unit.finishedTime, 'unit.finishedTime'),
        startedTime: dateFromJson(unit.startedTime, 'unit.startedTime'),
      } as UnitAggregateRow)
    } catch {
      return null
    }
  }
  return {
    ...candidate,
    errors: candidate.errors as MonitorErrorCount[],
    reasons: candidate.reasons as ReasonAggregateRow[],
    units,
  } as MonitorBucketAggregate
}

async function changedObservationRange(db: Database, monitorId: string, since: Date): Promise<{ readonly endTime: Date; readonly startTime: Date } | null> {
  const result = await db.observation.aggregate({
    where: {
      monitorId,
      phase: { in: ['Monitor', 'Probe'] },
      createdTime: { gt: since },
    },
    _min: { startedTime: true },
    _max: { startedTime: true },
  })
  const startTime = result._min.startedTime
  const endTime = result._max.startedTime
  return startTime === null || endTime === null
    ? null
    : { startTime, endTime }
}

async function loadSampleAggregates(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, windows: ReturnType<typeof monitorBucketWindows>, options: LoadSampleAggregatesOptions = {}): Promise<SampleAggregates> {
  const firstWindow = windows[0]
  if (firstWindow === undefined) {
    return {
      coverageCounts: { scheduled: 0, manual: 0 },
      coverageBuckets: [],
      errors: [],
      instruments: [],
      metrics: [],
      probes: [],
      units: [],
      reasons: [],
    }
  }
  const overallOnly = options.overallOnly ?? false
  const cursor = firstWindow.startTime
  const bucketMilliseconds = firstWindow.endTime.getTime() - firstWindow.startTime.getTime()
  const rows = await db.$queryRaw<SampleAggregatePayloadRow[]>(Prisma.sql`
    WITH ${monitorSampleCtes({
      monitorId,
      windowStart,
      windowEnd,
      methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
    })},
    bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM (facts."startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        facts.*
      FROM monitor_samples facts
    ),
    ${metricAggregateCte(!overallOnly)},
    ${unitAggregateCte()},
    ${reasonAggregateCte(cursor, bucketMilliseconds)},
    probe_bucketed AS (
      SELECT
        FLOOR(
          EXTRACT(EPOCH FROM (observation."startedTime" - ${cursor})) * 1000 / ${bucketMilliseconds}
        )::int AS bucket_index,
        observation."probeEndpoint"::text AS "probeEndpoint",
        observation.succeeded,
        ${observationGatewayAvailabilitySql()} AS "gatewayAvailability"
      FROM "Observation" observation
      LEFT JOIN "ObservationPlan" plan
        ON plan."observationId" = observation.id
      WHERE observation."monitorId" = ${monitorId}
        AND observation.phase = 'Probe'
        AND observation."startedTime" >= ${windowStart}
        AND observation."startedTime" <= ${windowEnd}
    ),
    probe_aggregates AS (
      SELECT
        CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
        "probeEndpoint",
        succeeded,
        "gatewayAvailability",
        COUNT(*)::int AS total
      FROM probe_bucketed
      GROUP BY GROUPING SETS (
        (bucket_index, "probeEndpoint", succeeded, "gatewayAvailability"),
        ("probeEndpoint", succeeded, "gatewayAvailability")
      )
    ),
    error_aggregates AS (
      SELECT
        CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
        COALESCE("errorCode", 'UNKNOWN') AS code,
        COUNT(*)::int AS count
      FROM bucketed
      WHERE NOT succeeded
      GROUP BY GROUPING SETS ((bucket_index, COALESCE("errorCode", 'UNKNOWN')), (COALESCE("errorCode", 'UNKNOWN')))
    ),
    coverage_aggregate AS (
      SELECT
        CASE WHEN GROUPING(bucket_index) = 1 THEN -1 ELSE bucket_index END AS "bucketIndex",
        COUNT(*) FILTER (WHERE "trigger" = 'schedule')::int AS scheduled,
        COUNT(*) FILTER (WHERE "trigger" = 'manual')::int AS manual
      FROM bucketed
      GROUP BY GROUPING SETS ((bucket_index), ())
    ),
    instrument_aggregates AS (
      SELECT
        NULLIF("metadata"->>'comparisonGroupId', '') AS "comparisonGroupId",
        COALESCE("metadata" ? 'comparisonGroupId', false) AS "hasComparisonGroupId",
        COUNT(*)::int AS "sampleCount",
        MIN("recordedTime") AS "minimumRecordedTime",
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
        AND "metadata" ? 'comparisonGroupId'
        AND "recordedTime" >= ${windowStart}
        AND "recordedTime" <= ${windowEnd}
      GROUP BY 1, 2
    ),
    metric_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(metric_row)
          ORDER BY metric_row."bucketIndex"
        ),
        '[]'::jsonb
      ) AS payload
      FROM metric_aggregates metric_row
    ),
    unit_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(unit_row)
          ORDER BY unit_row."bucketIndex", unit_row."unitKey"
        ),
        '[]'::jsonb
      ) AS payload
      FROM unit_aggregates unit_row
    ),
    reason_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(reason_row)
          ORDER BY reason_row."bucketIndex", reason_row."unitKey", reason_row.code
        ),
        '[]'::jsonb
      ) AS payload
      FROM reason_aggregates reason_row
    ),
    probe_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(probe_row)
          ORDER BY probe_row."bucketIndex", probe_row."probeEndpoint"
        ),
        '[]'::jsonb
      ) AS payload
      FROM probe_aggregates probe_row
    ),
    error_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(error_row)
          ORDER BY error_row."bucketIndex", error_row.count DESC, error_row.code
        ),
        '[]'::jsonb
      ) AS payload
      FROM error_aggregates error_row
    ),
    coverage_payload AS (
      SELECT COALESCE(
        jsonb_agg(to_jsonb(coverage_row) ORDER BY coverage_row."bucketIndex"),
        '[]'::jsonb
      ) AS payload
      FROM coverage_aggregate coverage_row
    ),
    instrument_payload AS (
      SELECT COALESCE(
        jsonb_agg(
          to_jsonb(instrument_row)
          ORDER BY instrument_row."comparisonGroupId"
        ),
        '[]'::jsonb
      ) AS payload
      FROM instrument_aggregates instrument_row
    )
    SELECT 'metric' AS kind, payload FROM metric_payload
    UNION ALL
    SELECT 'probe' AS kind, payload FROM probe_payload
    UNION ALL
    SELECT 'coverage' AS kind, payload FROM coverage_payload
    UNION ALL
    SELECT 'instrument' AS kind, payload FROM instrument_payload
    ${overallOnly
      ? Prisma.empty
      : Prisma.sql`
        UNION ALL
        SELECT 'unit' AS kind, payload FROM unit_payload
        UNION ALL
        SELECT 'reason' AS kind, payload FROM reason_payload
        UNION ALL
        SELECT 'error' AS kind, payload FROM error_payload
      `}
  `)

  const payloadOf = (kind: SampleAggregatePayloadRow['kind']): unknown => (
    rows.find((row) => row.kind === kind)?.payload ?? []
  )
  const serializedUnits = payloadOf('unit') as Array<
    Omit<UnitAggregateRow, 'startedTime' | 'finishedTime'> & {
      readonly startedTime: unknown
      readonly finishedTime: unknown
    }
  >
  const serializedInstruments = payloadOf('instrument') as InstrumentAggregatePayloadRow[]
  const coverageRows = (payloadOf('coverage') as Array<
    Partial<CoverageAggregateRow> & MonitorCoverageCounts
  >).map((row): CoverageAggregateRow => ({
    bucketIndex: Number.isFinite(Number(row.bucketIndex))
      ? Number(row.bucketIndex)
      : -1,
    scheduled: Number(row.scheduled),
    manual: Number(row.manual),
  }))
  const coverage = coverageRows.find((row) => row.bucketIndex === -1)
    ?? { scheduled: 0, manual: 0 }
  const errorRows = (payloadOf('error') as Array<Partial<ErrorAggregateRow> & {
    code: string
    count: number
  }>).map((row): ErrorAggregateRow => ({
    bucketIndex: Number.isFinite(Number(row.bucketIndex))
      ? Number(row.bucketIndex)
      : -1,
    code: row.code,
    count: Number(row.count),
  }))
  return {
    coverageCounts: {
      scheduled: Number(coverage.scheduled),
      manual: Number(coverage.manual),
    },
    coverageBuckets: coverageRows.filter((row) => row.bucketIndex >= 0),
    errors: errorRows,
    instruments: serializedInstruments.map((instrument) => ({
      ...instrument,
      sampleCount: Number(instrument.sampleCount),
      minimumRecordedTime: dateFromJson(instrument.minimumRecordedTime, 'minimumRecordedTime'),
      queueOverflowCount: Number(instrument.queueOverflowCount),
      queueDroppedCount: Number(instrument.queueDroppedCount),
      writeFailureCount: Number(instrument.writeFailureCount),
      instrumentBufferOverflowCount: Number(instrument.instrumentBufferOverflowCount),
      instrumentBufferDroppedCount: Number(instrument.instrumentBufferDroppedCount),
    })),
    metrics: payloadOf('metric') as MetricAggregateRow[],
    probes: (payloadOf('probe') as ProbeBucketRow[]).map((row) => ({
      ...row,
      bucketIndex: Number(row.bucketIndex),
      total: Number(row.total),
    })),
    units: serializedUnits.map((unit) => ({
      ...unit,
      comparisonGroupIds: Array.isArray(unit.comparisonGroupIds)
        ? unit.comparisonGroupIds.filter((value): value is string => typeof value === 'string')
        : [],
      startedTime: dateFromJson(unit.startedTime, 'startedTime'),
      finishedTime: dateFromJson(unit.finishedTime, 'finishedTime'),
    })),
    reasons: payloadOf('reason') as ReasonAggregateRow[],
  }
}

function emptyMetricAggregate(bucketIndex: number): MetricAggregateRow {
  return {
    bucketIndex,
    formalTotal: 0,
    success: 0,
    latencyCount: 0,
    latencyAverage: null,
    latencyVariance: null,
    latencyP50: null,
    latencyP95: null,
    durationCount: 0,
    durationAverage: null,
    durationVariance: null,
    durationP50: null,
    durationP95: null,
    generationCount: 0,
    generationAverage: null,
    generationVariance: null,
    generationP50: null,
    throughputCount: 0,
    throughputAverage: null,
    throughputVariance: null,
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
    gatewayDurationCount: 0,
    gatewayDurationAverage: null,
    gatewayDurationP50: null,
    gatewayDurationP90: null,
    gatewayDurationP95: null,
    gatewayDurationP99: null,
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

function durationDistributionOf(row: MetricAggregateRow, metric: 'mimicaiService' | 'gatewayEmpty' | 'gatewayPayload' | 'gatewayLatency' | 'gatewayDuration'): DurationDistribution {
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
    case 'gatewayDuration':
      return {
        sampleSize: row.gatewayDurationCount,
        averageMilliseconds: row.gatewayDurationAverage,
        p50Milliseconds: row.gatewayDurationP50,
        p90Milliseconds: row.gatewayDurationP90,
        p95Milliseconds: row.gatewayDurationP95,
        p99Milliseconds: row.gatewayDurationP99,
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
          gatewayDuration: primary.result.gatewayDuration,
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
    gatewayDuration: mixedMethodology
      ? emptyDurationDistribution()
      : durationDistributionOf(metrics, 'gatewayDuration'),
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

function numericAggregateOf(count: number, average: number | null, variance: number | null): MonitorNumericAggregate {
  return {
    count,
    average: count === 0 ? null : average,
    variance: count < 2 ? null : variance,
  }
}

export function mergeMonitorNumericAggregates(left: MonitorNumericAggregate, right: MonitorNumericAggregate): MonitorNumericAggregate {
  if (left.count === 0) return right
  if (right.count === 0) return left
  if (left.average === null) return right
  if (right.average === null) return left

  const count = left.count + right.count
  const average = (
    left.average * left.count
    + right.average * right.count
  ) / count
  const leftSquareSum = (left.variance ?? 0) * Math.max(0, left.count - 1)
  const rightSquareSum = (right.variance ?? 0) * Math.max(0, right.count - 1)
  const difference = right.average - left.average
  const squareSum = leftSquareSum
    + rightSquareSum
    + (difference * difference * left.count * right.count) / count
  return {
    count,
    average,
    variance: count < 2 ? null : squareSum / (count - 1),
  }
}

function mergeUnitAggregates(left: UnitAggregateRow, right: UnitAggregateRow): UnitAggregateRow {
  const mergeMetric = (leftCount: number, leftAverage: number | null, leftVariance: number | null, rightCount: number, rightAverage: number | null, rightVariance: number | null) => mergeMonitorNumericAggregates(
    numericAggregateOf(leftCount, leftAverage, leftVariance),
    numericAggregateOf(rightCount, rightAverage, rightVariance),
  )
  const mimicaiService = mergeMetric(
    left.mimicaiServiceCount,
    left.mimicaiServiceAverage,
    left.mimicaiServiceVariance,
    right.mimicaiServiceCount,
    right.mimicaiServiceAverage,
    right.mimicaiServiceVariance,
  )
  const gatewayEmpty = mergeMetric(
    left.gatewayEmptyCount,
    left.gatewayEmptyAverage,
    left.gatewayEmptyVariance,
    right.gatewayEmptyCount,
    right.gatewayEmptyAverage,
    right.gatewayEmptyVariance,
  )
  const gatewayPayload = mergeMetric(
    left.gatewayPayloadCount,
    left.gatewayPayloadAverage,
    left.gatewayPayloadVariance,
    right.gatewayPayloadCount,
    right.gatewayPayloadAverage,
    right.gatewayPayloadVariance,
  )
  const gatewayLatency = mergeMetric(
    left.gatewayLatencyCount,
    left.gatewayLatencyAverage,
    left.gatewayLatencyVariance,
    right.gatewayLatencyCount,
    right.gatewayLatencyAverage,
    right.gatewayLatencyVariance,
  )
  const gatewayDuration = mergeMetric(
    left.gatewayDurationCount,
    left.gatewayDurationAverage,
    left.gatewayDurationVariance,
    right.gatewayDurationCount,
    right.gatewayDurationAverage,
    right.gatewayDurationVariance,
  )
  const generationSpeed = mergeMetric(
    left.generationSpeedCount,
    left.generationSpeedAverage,
    left.generationSpeedVariance,
    right.generationSpeedCount,
    right.generationSpeedAverage,
    right.generationSpeedVariance,
  )
  const throughputSpeed = mergeMetric(
    left.throughputSpeedCount,
    left.throughputSpeedAverage,
    left.throughputSpeedVariance,
    right.throughputSpeedCount,
    right.throughputSpeedAverage,
    right.throughputSpeedVariance,
  )
  return {
    ...left,
    bucketIndex: -1,
    comparisonGroupIds: [...new Set([
      ...left.comparisonGroupIds,
      ...right.comparisonGroupIds,
    ])].sort(),
    startedTime: new Date(Math.min(left.startedTime.getTime(), right.startedTime.getTime())),
    finishedTime: new Date(Math.max(left.finishedTime.getTime(), right.finishedTime.getTime())),
    formalTotal: left.formalTotal + right.formalTotal,
    formalSuccessful: left.formalSuccessful + right.formalSuccessful,
    formalUsable: left.formalUsable + right.formalUsable,
    comparisonComplete: left.comparisonComplete + right.comparisonComplete,
    gatewayProbeTotal: left.gatewayProbeTotal + right.gatewayProbeTotal,
    gatewayProbeSuccessful: left.gatewayProbeSuccessful + right.gatewayProbeSuccessful,
    gatewayProbeFailed: left.gatewayProbeFailed + right.gatewayProbeFailed,
    mimicaiProbeTotal: left.mimicaiProbeTotal + right.mimicaiProbeTotal,
    mimicaiProbeSuccessful: left.mimicaiProbeSuccessful + right.mimicaiProbeSuccessful,
    mimicaiProbeFailed: left.mimicaiProbeFailed + right.mimicaiProbeFailed,
    mimicaiServiceCount: mimicaiService.count,
    mimicaiServiceAverage: mimicaiService.average,
    mimicaiServiceVariance: mimicaiService.variance,
    gatewayEmptyCount: gatewayEmpty.count,
    gatewayEmptyAverage: gatewayEmpty.average,
    gatewayEmptyVariance: gatewayEmpty.variance,
    gatewayPayloadCount: gatewayPayload.count,
    gatewayPayloadAverage: gatewayPayload.average,
    gatewayPayloadVariance: gatewayPayload.variance,
    gatewayLatencyCount: gatewayLatency.count,
    gatewayLatencyAverage: gatewayLatency.average,
    gatewayLatencyVariance: gatewayLatency.variance,
    gatewayDurationCount: gatewayDuration.count,
    gatewayDurationAverage: gatewayDuration.average,
    gatewayDurationVariance: gatewayDuration.variance,
    generationSpeedCount: generationSpeed.count,
    generationSpeedAverage: generationSpeed.average,
    generationSpeedVariance: generationSpeed.variance,
    throughputSpeedCount: throughputSpeed.count,
    throughputSpeedAverage: throughputSpeed.average,
    throughputSpeedVariance: throughputSpeed.variance,
    requiresGenerationSpeed: left.requiresGenerationSpeed || right.requiresGenerationSpeed,
    requiresThroughputSpeed: left.requiresThroughputSpeed || right.requiresThroughputSpeed,
  }
}

export function mergeMonitorBucketAggregates(
  aggregates: readonly MonitorBucketAggregate[],
): MonitorBucketAggregate | null {
  if (aggregates.length === 0) return null

  let total = 0
  let success = 0
  let inputUnits = 0
  let outputUnits = 0
  let requestBytes = 0
  let responseBytes = 0
  let scheduledCount = 0
  let manualCount = 0
  let availability = emptyAvailability()
  let gatewayProbeCount = 0
  let gatewayProbeSuccess = 0
  let mimicaiProbeCount = 0
  let mimicaiProbeSuccess = 0
  let latencyMilliseconds = numericAggregateOf(0, null, null)
  let totalDurationMilliseconds = numericAggregateOf(0, null, null)
  let generationSpeed = numericAggregateOf(0, null, null)
  let throughputSpeed = numericAggregateOf(0, null, null)
  const errorCounts = new Map<string, number>()
  const units = new Map<string, UnitAggregateRow>()
  const reasons = new Map<string, ReasonAggregateRow>()

  for (const aggregate of aggregates) {
    total += aggregate.total
    success += aggregate.success
    inputUnits += aggregate.inputUnits
    outputUnits += aggregate.outputUnits
    requestBytes += aggregate.requestBytes
    responseBytes += aggregate.responseBytes
    scheduledCount += aggregate.scheduledCount
    manualCount += aggregate.manualCount
    availability = mergeAvailabilityCounts(availability, aggregate.availability)
    gatewayProbeCount += aggregate.gatewayProbeCount
    gatewayProbeSuccess += aggregate.gatewayProbeSuccess
    mimicaiProbeCount += aggregate.mimicaiProbeCount
    mimicaiProbeSuccess += aggregate.mimicaiProbeSuccess
    latencyMilliseconds = mergeMonitorNumericAggregates(
      latencyMilliseconds,
      aggregate.latencyMilliseconds,
    )
    totalDurationMilliseconds = mergeMonitorNumericAggregates(
      totalDurationMilliseconds,
      aggregate.totalDurationMilliseconds,
    )
    generationSpeed = mergeMonitorNumericAggregates(
      generationSpeed,
      aggregate.generationSpeed,
    )
    throughputSpeed = mergeMonitorNumericAggregates(
      throughputSpeed,
      aggregate.throughputSpeed,
    )
    for (const error of aggregate.errors) {
      errorCounts.set(error.code, (errorCounts.get(error.code) ?? 0) + error.count)
    }
    for (const unit of aggregate.units) {
      const existing = units.get(unit.unitKey)
      units.set(unit.unitKey, existing === undefined
        ? unit
        : mergeUnitAggregates(existing, unit))
    }
    for (const reason of aggregate.reasons) {
      reasons.set(
        `${reason.unitKey}:${reason.severity}:${reason.code}:${reason.message}`,
        reason,
      )
    }
  }

  return {
    total,
    success,
    failed: total - success,
    inputUnits,
    outputUnits,
    requestBytes,
    responseBytes,
    scheduledCount,
    manualCount,
    availability,
    gatewayProbeCount,
    gatewayProbeSuccess,
    mimicaiProbeCount,
    mimicaiProbeSuccess,
    latencyMilliseconds,
    totalDurationMilliseconds,
    generationSpeed,
    throughputSpeed,
    errors: [...errorCounts]
      .map(([code, count]) => ({ code, count }))
      .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
    units: [...units.values()].sort((left, right) => left.unitKey.localeCompare(right.unitKey)),
    reasons: [...reasons.values()].sort((left, right) => (
      left.unitKey.localeCompare(right.unitKey)
      || left.code.localeCompare(right.code)
      || left.message.localeCompare(right.message)
    )),
  }
}

function summarizeSampleAggregates(aggregates: SampleAggregates, windows: ReturnType<typeof monitorBucketWindows>): MonitorWindowAggregate {
  const probeMetrics = probeMetricsOfRows(
    aggregates.probes.filter((row) => row.bucketIndex === -1),
  )
  const bucketProbeRows = new Map<number, ProbeBucketRow[]>()
  for (const row of aggregates.probes) {
    if (row.bucketIndex < 0 || row.bucketIndex >= windows.length) continue
    const rows = bucketProbeRows.get(row.bucketIndex) ?? []
    rows.push(row)
    bucketProbeRows.set(row.bucketIndex, rows)
  }
  const bucketProbeMetrics = new Map([...bucketProbeRows].map(([bucketIndex, rows]) => [
    bucketIndex,
    probeMetricsOfRows(rows),
  ]))

  const metricsByBucket = new Map(aggregates.metrics.map((row) => [Number(row.bucketIndex), row]))
  const unitAggregatesByBucket = new Map<number, UnitAggregateRow[]>()
  for (const row of aggregates.units) {
    const bucketIndex = Number(row.bucketIndex)
    const rows = unitAggregatesByBucket.get(bucketIndex) ?? []
    rows.push(row)
    unitAggregatesByBucket.set(bucketIndex, rows)
  }
  const reasonsByBucket = new Map<number, ReasonAggregateRow[]>()
  for (const row of aggregates.reasons) {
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
          ? instrumentHealthOfAggregate(aggregate, aggregates.instruments)
          : evaluateInstrumentHealth([]),
      )
    })
  )

  const summary = summaryMetricsOf(
    metricsByBucket.get(-1) ?? emptyMetricAggregate(-1),
    unitsOf(-1),
    probeMetrics,
  )
  const bucketAggregateOf = (index: number): MonitorBucketAggregate => {
    const metric = metricsByBucket.get(index) ?? emptyMetricAggregate(index)
    const bucketProbes = bucketProbeMetrics.get(index)
    const formalAvailability = availabilityCountsOf([
      { outcome: 'available', count: metric.availableCount },
      { outcome: 'gateway_failed', count: metric.gatewayFailedCount },
      { outcome: 'simulator_unavailable', count: metric.simulatorUnavailableCount },
      { outcome: 'measurement_invalid', count: metric.measurementInvalidCount },
      { outcome: 'not_sent', count: metric.notSentCount },
      { outcome: 'interrupted', count: metric.interruptedCount },
      { outcome: 'inconclusive', count: metric.inconclusiveCount },
    ])
    const availability = bucketProbes?.availability === undefined
      ? formalAvailability
      : mergeAvailabilityCounts(formalAvailability, bucketProbes.availability)
    const coverage = aggregates.coverageBuckets.find((row) => row.bucketIndex === index)
    return {
      total: metric.formalTotal,
      success: metric.success,
      failed: metric.formalTotal - metric.success,
      inputUnits: metric.inputUnits,
      outputUnits: metric.outputUnits,
      requestBytes: metric.requestBytes,
      responseBytes: metric.responseBytes,
      scheduledCount: Number(coverage?.scheduled ?? 0),
      manualCount: Number(coverage?.manual ?? 0),
      availability,
      gatewayProbeCount: bucketProbes?.gatewayProbeCount ?? 0,
      gatewayProbeSuccess: bucketProbes?.gatewayProbeSuccess ?? 0,
      mimicaiProbeCount: bucketProbes?.mimicaiProbeCount ?? 0,
      mimicaiProbeSuccess: bucketProbes?.mimicaiProbeSuccess ?? 0,
      latencyMilliseconds: numericAggregateOf(
        metric.latencyCount,
        metric.latencyAverage,
        metric.latencyVariance,
      ),
      totalDurationMilliseconds: numericAggregateOf(
        metric.durationCount,
        metric.durationAverage,
        metric.durationVariance,
      ),
      generationSpeed: numericAggregateOf(
        metric.generationCount,
        metric.generationAverage,
        metric.generationVariance,
      ),
      throughputSpeed: numericAggregateOf(
        metric.throughputCount,
        metric.throughputAverage,
        metric.throughputVariance,
      ),
      errors: aggregates.errors
        .filter((row) => row.bucketIndex === index)
        .map((row) => ({ code: row.code, count: row.count })),
      units: unitAggregatesByBucket.get(index) ?? [],
      reasons: (reasonsByBucket.get(index) ?? []).map((row) => ({
        ...row,
        bucketIndex: index,
      })),
    }
  }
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
    bucketAggregates: windows.map((_, index) => bucketAggregateOf(index)),
    errors: aggregates.errors
      .filter((row) => row.bucketIndex === -1)
      .map((row) => ({ code: row.code, count: row.count })),
    coverageCounts: aggregates.coverageCounts,
  }
}

async function aggregateMonitorWindowFromFacts(db: Database, monitorId: string, windowDays: number, now: Date): Promise<MonitorWindowAggregate> {
  const end = now
  const start = new Date(end.getTime() - windowDays * 86_400_000)
  const windows = monitorBucketWindows(start, end)
  const aggregates = await loadSampleAggregates(db, monitorId, start, end, windows)
  return summarizeSampleAggregates(aggregates, windows)
}

async function loadSingleBucket(db: Database, monitorId: string, window: ReturnType<typeof monitorBucketWindows>[number], requestedStart: Date): Promise<{
  readonly aggregate: MonitorBucketAggregate
  readonly bucket: MonitorBucketMetrics
}> {
  const queryStart = new Date(Math.max(
    requestedStart.getTime(),
    window.startTime.getTime(),
  ))
  const queryWindow = {
    startTime: queryStart,
    endTime: window.endTime,
  }
  const aggregates = await loadSampleAggregates(
    db,
    monitorId,
    queryStart,
    window.endTime,
    [queryWindow],
  )
  const result = summarizeSampleAggregates(aggregates, [queryWindow])
  const aggregate = result.bucketAggregates[0]
  const bucket = result.buckets[0]
  if (aggregate === undefined || bucket === undefined) {
    throw new Error(`Missing monitor bucket aggregate for ${window.startTime.toISOString()}`)
  }
  return {
    aggregate,
    bucket: {
      ...bucket,
      startTime: window.startTime.toISOString(),
      endTime: window.endTime.toISOString(),
    },
  }
}

async function aggregateMonitorWindowIncrementally(db: Database, monitorId: string, windowDays: number, now: Date, cache: MonitorWindowAggregateCache): Promise<MonitorWindowAggregate | null> {
  const end = now
  const start = new Date(end.getTime() - windowDays * 86_400_000)
  const windows = monitorBucketWindows(start, end)
  const [overall, changedRange] = await Promise.all([
    loadSampleAggregates(
      db,
      monitorId,
      start,
      end,
      windows,
      { overallOnly: true },
    ),
    changedObservationRange(db, monitorId, cache.computedTime),
  ])
  const rawMetric = overall.metrics.find((row) => Number(row.bucketIndex) === -1)
    ?? emptyMetricAggregate(-1)
  const rawProbeMetrics = probeMetricsOfRows(
    overall.probes.filter((row) => Number(row.bucketIndex) === -1),
  )
  const aggregateByBucketStart = new Map(cache.bucketSnapshots.map((snapshot) => [
    snapshot.bucketStartTime.getTime(),
    snapshot,
  ]))
  const bucketByStart = new Map(cache.buckets.map((bucket) => [
    new Date(bucket.startTime).getTime(),
    bucket,
  ]))
  const standardBucketMilliseconds = monitorBucketSizeMilliseconds(
    Math.max(1, end.getTime() - start.getTime()),
  )
  const overallEmpty = rawMetric.formalTotal === 0
    && rawProbeMetrics.gatewayProbeCount === 0
    && rawProbeMetrics.mimicaiProbeCount === 0

  const resolved: Array<{
    readonly aggregate: MonitorBucketAggregate
    readonly bucket: MonitorBucketMetrics
  } | undefined> = new Array(windows.length)
  const pending: Array<{
    readonly index: number
    readonly window: ReturnType<typeof monitorBucketWindows>[number]
  }> = []

  for (const [index, window] of windows.entries()) {
    const previousAggregate = aggregateByBucketStart.get(window.startTime.getTime())
    const previousBucket = bucketByStart.get(window.startTime.getTime())
    const previousBucketMatchesBounds = previousBucket !== undefined
      && previousBucket.startTime === window.startTime.toISOString()
      && previousBucket.endTime === window.endTime.toISOString()
    const isStableBucket = window.startTime.getTime() >= start.getTime()
      && window.endTime.getTime() < end.getTime()
    const overlapsChangedRange = changedRange !== null
      && changedRange.startTime.getTime() < window.endTime.getTime()
      && changedRange.endTime.getTime() >= window.startTime.getTime()
    const canReuse = previousAggregate !== undefined
      && previousAggregate.snapshotVersion === MONITOR_BUCKET_SNAPSHOT_VERSION
      && previousAggregate.bucketMilliseconds === standardBucketMilliseconds
      && previousBucket !== undefined
      && !overlapsChangedRange
      && (
        (isStableBucket && previousBucketMatchesBounds)
        || overallEmpty
      )
    if (canReuse) {
      resolved[index] = {
        aggregate: previousAggregate.aggregate,
        bucket: {
          ...previousBucket,
          startTime: window.startTime.toISOString(),
          endTime: window.endTime.toISOString(),
        },
      }
      continue
    }
    pending.push({ index, window })
  }

  if (pending.length > Math.max(12, Math.floor(windows.length / 2))) {
    return null
  }
  const freshBuckets = await Promise.all(pending.map(({ window }) => (
    loadSingleBucket(db, monitorId, window, start)
  )))
  for (const [freshIndex, loaded] of freshBuckets.entries()) {
    const target = pending[freshIndex]
    if (target !== undefined) resolved[target.index] = loaded
  }

  const bucketAggregates: MonitorBucketAggregate[] = []
  const buckets: MonitorBucketMetrics[] = []
  for (const item of resolved) {
    if (item === undefined) return null
    bucketAggregates.push(item.aggregate)
    buckets.push(item.bucket)
  }
  const merged = mergeMonitorBucketAggregates(bucketAggregates)
  if (merged === null) return null
  if (
    merged.total !== rawMetric.formalTotal
    || merged.success !== rawMetric.success
    || merged.gatewayProbeCount !== rawProbeMetrics.gatewayProbeCount
    || merged.gatewayProbeSuccess !== rawProbeMetrics.gatewayProbeSuccess
    || merged.mimicaiProbeCount !== rawProbeMetrics.mimicaiProbeCount
    || merged.mimicaiProbeSuccess !== rawProbeMetrics.mimicaiProbeSuccess
  ) {
    return null
  }

  const units = merged.units.map((aggregate) => unitOfAggregate(
    aggregate,
    merged.reasons.filter((reason) => reason.unitKey === aggregate.unitKey),
    instrumentHealthOfAggregate(aggregate, overall.instruments),
  ))
  return {
    summary: summaryMetricsOf(rawMetric, units, rawProbeMetrics),
    buckets,
    bucketAggregates,
    errors: merged.errors,
    coverageCounts: overall.coverageCounts,
  }
}

export async function aggregateMonitorWindow(db: Database, monitorId: string, windowDays: number, now = new Date(), cache?: MonitorWindowAggregateCache): Promise<MonitorWindowAggregate> {
  if (cache !== undefined) {
    const incremental = await aggregateMonitorWindowIncrementally(
      db,
      monitorId,
      windowDays,
      now,
      cache,
    )
    if (incremental !== null) return incremental
  }
  return aggregateMonitorWindowFromFacts(db, monitorId, windowDays, now)
}
