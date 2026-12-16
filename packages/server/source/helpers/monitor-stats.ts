import {
  analyzeObservations,
  type AttributionSummary,
  average,
  type MeasurementIssue,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationContextFact,
  type ObservationPlanFact,
  percentile,
  summarizeObservationAnalysis,
} from '@modules/measurement'

export const MONITOR_SAMPLE_PHASES = ['baseline', 'monitor'] as const

export type MonitorSamplePhase = (typeof MONITOR_SAMPLE_PHASES)[number]

export interface MonitorSampleMetricRow {
  readonly id: string
  readonly phase: MonitorSamplePhase
  readonly protocol: string
  readonly streaming: boolean
  readonly succeeded: boolean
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
  baselineCount: number
  baselineSuccess: number
  baselineP50Milliseconds: number | null
  baselineP95Milliseconds: number | null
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

export interface MonitorBucketMetrics {
  startTime: string
  endTime: string
  total: number
  success: number
  failed: number
  successRate: number
  baselineCount: number
  baselineP50Milliseconds: number | null
  latencyAverageMilliseconds: number | null
  generationSpeedAverage: number | null
  throughputSpeedAverage: number | null
  attribution: AttributionSummary
}

const HOUR_MILLISECONDS = 3_600_000
const DAY_MILLISECONDS = 86_400_000
const BUCKET_SIZES = [
  HOUR_MILLISECONDS,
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
    kind: row.phase === 'baseline' ? 'baseline' : 'formal',
    succeeded: row.succeeded,
    protocol: row.protocol,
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

export function summarizeMonitorSamples(rows: readonly MonitorSampleMetricRow[], analysis?: ObservationAnalysis): MonitorSummaryMetrics {
  const formal = rows.filter((row) => row.phase === 'monitor')
  const baseline = rows.filter((row) => row.phase === 'baseline')
  const successful = formal.filter((row) => row.succeeded)
  const successfulBaseline = baseline.filter((row) => row.succeeded)
  const latencies = numericValues(successful, (row) => row.latencyMilliseconds)
  const totals = successful.map((row) => row.totalDurationMilliseconds)
  const baselineDurations = successfulBaseline.map((row) => row.totalDurationMilliseconds)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const failed = formal.length - successful.length
  const inputUnits = successful.reduce((sum, row) => sum + (row.inputUnits ?? 0), 0)
  const outputUnits = successful.reduce((sum, row) => sum + (row.outputUnits ?? 0), 0)
  const resolvedAnalysis = analysis ?? analysisOf(rows)

  return {
    total: formal.length,
    success: successful.length,
    failed,
    successRate: formal.length === 0 ? 0 : successful.length / formal.length,
    baselineCount: baseline.length,
    baselineSuccess: successfulBaseline.length,
    baselineP50Milliseconds: percentile(baselineDurations, 0.5),
    baselineP95Milliseconds: percentile(baselineDurations, 0.95),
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
  const targetSize = Math.max(HOUR_MILLISECONDS, windowMilliseconds / 48)
  return BUCKET_SIZES.find((size) => size >= targetSize) ?? BUCKET_SIZES[BUCKET_SIZES.length - 1]
}

export function buildMonitorBuckets(rows: readonly MonitorSampleMetricRow[], windowStart: Date, windowEnd: Date): MonitorBucketMetrics[] {
  const windowMilliseconds = Math.max(1, windowEnd.getTime() - windowStart.getTime())
  const bucketMilliseconds = monitorBucketSizeMilliseconds(windowMilliseconds)
  let cursor = Math.floor(windowStart.getTime() / bucketMilliseconds) * bucketMilliseconds
  const buckets: MonitorBucketMetrics[] = []

  while (cursor < windowEnd.getTime() && buckets.length < 60) {
    const bucketStart = cursor
    const bucketEnd = Math.min(cursor + bucketMilliseconds, windowEnd.getTime())
    const bucketRows = rows.filter((row) => {
      const time = row.startedTime.getTime()
      return time >= bucketStart && time < bucketEnd
    })
    const summary = summarizeMonitorSamples(bucketRows)
    buckets.push({
      startTime: new Date(bucketStart).toISOString(),
      endTime: new Date(bucketEnd).toISOString(),
      total: summary.total,
      success: summary.success,
      failed: summary.failed,
      successRate: summary.successRate,
      baselineCount: summary.baselineCount,
      baselineP50Milliseconds: summary.baselineP50Milliseconds,
      latencyAverageMilliseconds: summary.latencyAverageMilliseconds,
      generationSpeedAverage: summary.generationSpeedAverage,
      throughputSpeedAverage: summary.throughputSpeedAverage,
      attribution: summary.attribution,
    })
    cursor += bucketMilliseconds
  }

  return buckets
}
