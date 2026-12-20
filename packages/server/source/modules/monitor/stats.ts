import {
  analyzeObservations,
  type AttributionSummary,
  average,
  type GatewayAvailabilityCounts,
  type MeasurementIssue,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationContextFact,
  type ObservationPlanFact,
  percentile,
  type StoredGatewayAvailabilityOutcome,
  summarizeGatewayAvailability,
  summarizeObservationAnalysis,
} from '@modules/measurement'

export const MONITOR_SAMPLE_PHASES = ['probe', 'monitor'] as const

export type MonitorSamplePhase = (typeof MONITOR_SAMPLE_PHASES)[number]

export interface MonitorSampleMetricRow {
  readonly id: string
  readonly phase: MonitorSamplePhase
  readonly comparisonGroupId: string | null
  readonly probeEndpoint: 'gateway' | 'mimicai' | null
  readonly protocol: string
  readonly model: string
  readonly streaming: boolean
  readonly succeeded: boolean
  readonly gatewayAvailability: StoredGatewayAvailabilityOutcome
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly requestBytes: number
  readonly responseBytes: number
  readonly errorCode: string | null
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly context: ObservationContextFact | null
  readonly plan: ObservationPlanFact | null
  readonly issues: readonly MeasurementIssue[]
}

export interface MonitorSummaryMetrics {
  total: number
  success: number
  failed: number
  successRate: number
  availability: MonitorAvailabilityMetrics
  gatewayProbeCount: number
  gatewayProbeSuccess: number
  mimicaiProbeCount: number
  mimicaiProbeSuccess: number
  latencyAverageMilliseconds: number | null
  latencyP50Milliseconds: number | null
  latencyP95Milliseconds: number | null
  totalDurationAverageMilliseconds: number | null
  totalDurationP50Milliseconds: number | null
  totalDurationP95Milliseconds: number | null
  generationSpeedAverage: number | null
  generationSpeedP50: number | null
  throughputSpeedAverage: number | null
  throughputSpeedP50: number | null
  inputUnits: number
  outputUnits: number
  totalUnits: number
  requestBytes: number
  responseBytes: number
  attribution: AttributionSummary
}

export type MonitorAvailabilityMetrics = GatewayAvailabilityCounts

export interface MonitorProbeMetrics {
  readonly gatewayProbeCount: number
  readonly gatewayProbeSuccess: number
  readonly mimicaiProbeCount: number
  readonly mimicaiProbeSuccess: number
  readonly availability?: GatewayAvailabilityCounts
}

export interface MonitorBucketWindow {
  readonly startTime: Date
  readonly endTime: Date
}

export interface MonitorBucketMetrics {
  startTime: string
  endTime: string
  total: number
  success: number
  failed: number
  successRate: number
  availability: MonitorAvailabilityMetrics
  gatewayProbeCount: number
  gatewayProbeSuccess: number
  mimicaiProbeCount: number
  mimicaiProbeSuccess: number
  latencyAverageMilliseconds: number | null
  generationSpeedAverage: number | null
  throughputSpeedAverage: number | null
  attribution: AttributionSummary
}

const MINUTE_MILLISECONDS = 60_000
const HOUR_MILLISECONDS = 60 * MINUTE_MILLISECONDS
const DAY_MILLISECONDS = 86_400_000
const TARGET_BUCKET_COUNT = 96
const MAX_BUCKET_COUNT = 120
const BUCKET_SIZES = [
  5 * MINUTE_MILLISECONDS,
  15 * MINUTE_MILLISECONDS,
  30 * MINUTE_MILLISECONDS,
  HOUR_MILLISECONDS,
  2 * HOUR_MILLISECONDS,
  3 * HOUR_MILLISECONDS,
  6 * HOUR_MILLISECONDS,
  12 * HOUR_MILLISECONDS,
  DAY_MILLISECONDS,
  3 * DAY_MILLISECONDS,
  7 * DAY_MILLISECONDS,
] as const

function numericValues(rows: readonly MonitorSampleMetricRow[], pick: (row: MonitorSampleMetricRow) => number | null): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

function analysisOf(rows: readonly MonitorSampleMetricRow[]) {
  const observations: ObservationAnalysisRow[] = rows.map((row) => ({
    id: row.id,
    kind: row.phase === 'probe' ? 'probe' : 'formal',
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint,
    succeeded: row.succeeded,
    protocol: row.protocol,
    model: row.model,
    streaming: row.streaming,
    latencyMilliseconds: row.latencyMilliseconds,
    totalDurationMilliseconds: row.totalDurationMilliseconds,
    generationSpeed: row.generationSpeed,
    throughputSpeed: row.throughputSpeed,
    inputUnits: row.inputUnits,
    outputUnits: row.outputUnits,
    context: row.context,
    plan: row.plan,
    issues: row.issues,
  }))
  return analyzeObservations(observations)
}

export function mergeAvailabilityCounts(left: GatewayAvailabilityCounts, right: GatewayAvailabilityCounts): GatewayAvailabilityCounts {
  const evaluated = left.evaluated + right.evaluated
  const success = left.success + right.success
  const failed = left.failed + right.failed
  const simulatorUnavailable = left.excludedByOutcome.simulatorUnavailable
    + right.excludedByOutcome.simulatorUnavailable
  const measurementInvalid = left.excludedByOutcome.measurementInvalid
    + right.excludedByOutcome.measurementInvalid
  const notSent = left.excludedByOutcome.notSent + right.excludedByOutcome.notSent
  const interrupted = left.excludedByOutcome.interrupted
    + right.excludedByOutcome.interrupted
  const inconclusive = left.excludedByOutcome.inconclusive
    + right.excludedByOutcome.inconclusive
  return {
    total: left.total + right.total,
    evaluated,
    success,
    failed,
    excluded: left.excluded + right.excluded,
    successRate: evaluated === 0 ? null : success / evaluated,
    excludedByOutcome: {
      simulatorUnavailable,
      measurementInvalid,
      notSent,
      interrupted,
      inconclusive,
    },
  }
}

export function summarizeMonitorSamples(rows: readonly MonitorSampleMetricRow[], analysis?: ObservationAnalysis, probeMetrics?: MonitorProbeMetrics): MonitorSummaryMetrics {
  const formal = rows.filter((row) => row.phase === 'monitor')
  const gatewayProbes = rows.filter((row) => (
    row.phase === 'probe' && row.probeEndpoint === 'gateway'
  ))
  const mimicaiProbes = rows.filter((row) => (
    row.phase === 'probe' && row.probeEndpoint === 'mimicai'
  ))
  const successful = formal.filter((row) => row.succeeded)
  const successfulGatewayProbes = gatewayProbes.filter((row) => row.succeeded)
  const successfulMimicaiProbes = mimicaiProbes.filter((row) => row.succeeded)
  const latencies = numericValues(successful, (row) => row.latencyMilliseconds)
  const totals = successful.map((row) => row.totalDurationMilliseconds)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const failed = formal.length - successful.length
  const gatewayRequests = rows.filter((row) => (
    row.phase === 'monitor'
    || (row.phase === 'probe' && row.probeEndpoint === 'gateway')
  ))
  const formalAvailability = summarizeGatewayAvailability(
    formal.map((row) => row.gatewayAvailability),
  )
  const inputUnits = successful.reduce((sum, row) => sum + (row.inputUnits ?? 0), 0)
  const outputUnits = successful.reduce((sum, row) => sum + (row.outputUnits ?? 0), 0)
  const resolvedAnalysis = analysis ?? analysisOf(rows)

  return {
    total: formal.length,
    success: successful.length,
    failed,
    successRate: formal.length === 0 ? 0 : successful.length / formal.length,
    availability: probeMetrics?.availability === undefined
      ? summarizeGatewayAvailability(
          gatewayRequests.map((row) => row.gatewayAvailability),
        )
      : mergeAvailabilityCounts(formalAvailability, probeMetrics.availability),
    gatewayProbeCount: probeMetrics?.gatewayProbeCount ?? gatewayProbes.length,
    gatewayProbeSuccess: probeMetrics?.gatewayProbeSuccess ?? successfulGatewayProbes.length,
    mimicaiProbeCount: probeMetrics?.mimicaiProbeCount ?? mimicaiProbes.length,
    mimicaiProbeSuccess: probeMetrics?.mimicaiProbeSuccess ?? successfulMimicaiProbes.length,
    latencyAverageMilliseconds: average(latencies),
    latencyP50Milliseconds: percentile(latencies, 0.5),
    latencyP95Milliseconds: percentile(latencies, 0.95),
    totalDurationAverageMilliseconds: average(totals),
    totalDurationP50Milliseconds: percentile(totals, 0.5),
    totalDurationP95Milliseconds: percentile(totals, 0.95),
    generationSpeedAverage: average(generationSpeeds),
    generationSpeedP50: percentile(generationSpeeds, 0.5),
    throughputSpeedAverage: average(throughputSpeeds),
    throughputSpeedP50: percentile(throughputSpeeds, 0.5),
    inputUnits,
    outputUnits,
    totalUnits: inputUnits + outputUnits,
    requestBytes: formal.reduce((sum, row) => sum + row.requestBytes, 0),
    responseBytes: formal.reduce((sum, row) => sum + row.responseBytes, 0),
    attribution: summarizeObservationAnalysis(resolvedAnalysis),
  }
}

export function monitorBucketSizeMilliseconds(windowMilliseconds: number): number {
  const targetSize = Math.max(
    BUCKET_SIZES[0],
    windowMilliseconds / TARGET_BUCKET_COUNT,
  )
  return BUCKET_SIZES.find((size) => size >= targetSize) ?? BUCKET_SIZES[BUCKET_SIZES.length - 1]
}

export function monitorBucketWindows(windowStart: Date, windowEnd: Date): MonitorBucketWindow[] {
  const windowMilliseconds = Math.max(1, windowEnd.getTime() - windowStart.getTime())
  const bucketMilliseconds = monitorBucketSizeMilliseconds(windowMilliseconds)
  let cursor = Math.floor(windowStart.getTime() / bucketMilliseconds) * bucketMilliseconds
  const bucketCount = Math.min(
    MAX_BUCKET_COUNT,
    Math.ceil((windowEnd.getTime() - cursor) / bucketMilliseconds),
  )
  return Array.from({ length: bucketCount }, () => {
    const startTime = new Date(cursor)
    const endTime = new Date(Math.min(cursor + bucketMilliseconds, windowEnd.getTime()))
    cursor += bucketMilliseconds
    return { startTime, endTime }
  })
}

export function buildMonitorBuckets(rows: readonly MonitorSampleMetricRow[], windowStart: Date, windowEnd: Date): MonitorBucketMetrics[] {
  const windowMilliseconds = Math.max(1, windowEnd.getTime() - windowStart.getTime())
  const bucketMilliseconds = monitorBucketSizeMilliseconds(windowMilliseconds)
  const windows = monitorBucketWindows(windowStart, windowEnd)
  const cursor = windows[0]?.startTime.getTime()
    ?? windowStart.getTime()
  const rowsByBucket: MonitorSampleMetricRow[][] = Array.from(
    { length: windows.length },
    () => [],
  )

  for (const row of rows) {
    const time = row.startedTime.getTime()
    const index = Math.floor((time - cursor) / bucketMilliseconds)
    if (index < 0 || index >= windows.length || time >= windowEnd.getTime()) continue
    rowsByBucket[index]?.push(row)
  }

  const buckets: MonitorBucketMetrics[] = []
  for (let index = 0; index < windows.length; index += 1) {
    const window = windows[index]!
    const bucketRows = rowsByBucket[index] ?? []
    const summary = summarizeMonitorSamples(bucketRows)
    buckets.push({
      startTime: window.startTime.toISOString(),
      endTime: window.endTime.toISOString(),
      total: summary.total,
      success: summary.success,
      failed: summary.failed,
      successRate: summary.successRate,
      availability: summary.availability,
      gatewayProbeCount: summary.gatewayProbeCount,
      gatewayProbeSuccess: summary.gatewayProbeSuccess,
      mimicaiProbeCount: summary.mimicaiProbeCount,
      mimicaiProbeSuccess: summary.mimicaiProbeSuccess,
      latencyAverageMilliseconds: summary.latencyAverageMilliseconds,
      generationSpeedAverage: summary.generationSpeedAverage,
      throughputSpeedAverage: summary.throughputSpeedAverage,
      attribution: summary.attribution,
    })
  }

  return buckets
}
