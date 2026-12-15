import {
  analyzeObservations,
  type MeasurementIssue,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationAttributionUnit,
  type ObservationContextFact,
  type ObservationPlanFact,
} from '@modules/measurement'

import { average, percentile } from './stats'

export interface MonitorSampleMetricRow {
  readonly id: string
  readonly kind: 'baseline' | 'test'
  readonly protocol: string
  readonly streaming: boolean
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly totalDurationMs: number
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
  baselineP50Ms: number | null
  baselineP95Ms: number | null
  latencyAvgMs: number | null
  latencyP50Ms: number | null
  latencyP95Ms: number | null
  totalDurationAvgMs: number | null
  totalDurationP50Ms: number | null
  totalDurationP95Ms: number | null
  generationSpeedAvg: number | null
  generationSpeedP50: number | null
  throughputSpeedAvg: number | null
  throughputSpeedP50: number | null
  inputUnits: number
  outputUnits: number
  totalUnits: number
  requestBytes: number
  responseBytes: number
  attribution: {
    readonly units: readonly ObservationAttributionUnit[]
  }
}

export interface MonitorBucketMetrics {
  startTime: string
  endTime: string
  total: number
  success: number
  failed: number
  successRate: number
  baselineCount: number
  baselineP50Ms: number | null
  latencyAvgMs: number | null
  generationSpeedAvg: number | null
  throughputSpeedAvg: number | null
  attribution: {
    readonly units: readonly ObservationAttributionUnit[]
  }
}

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const BUCKET_SIZES = [
  HOUR_MS,
  3 * HOUR_MS,
  6 * HOUR_MS,
  12 * HOUR_MS,
  DAY_MS,
  3 * DAY_MS,
  7 * DAY_MS,
] as const

function numericValues(rows: readonly MonitorSampleMetricRow[], pick: (row: MonitorSampleMetricRow) => number | null): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

function analysisOf(rows: readonly MonitorSampleMetricRow[]) {
  const observations: ObservationAnalysisRow[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind === 'baseline' ? 'baseline' : 'formal',
    ok: row.ok,
    protocol: row.protocol,
    streaming: row.streaming,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalDurationMs,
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
  const formal = rows.filter((row) => row.kind === 'test')
  const baseline = rows.filter((row) => row.kind === 'baseline')
  const successful = formal.filter((row) => row.ok)
  const successfulBaseline = baseline.filter((row) => row.ok)
  const latencies = numericValues(successful, (row) => row.latencyMs)
  const totals = successful.map((row) => row.totalDurationMs)
  const baselineDurations = successfulBaseline.map((row) => row.totalDurationMs)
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
    baselineP50Ms: percentile(baselineDurations, 0.5),
    baselineP95Ms: percentile(baselineDurations, 0.95),
    latencyAvgMs: average(latencies),
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP95Ms: percentile(latencies, 0.95),
    totalDurationAvgMs: average(totals),
    totalDurationP50Ms: percentile(totals, 0.5),
    totalDurationP95Ms: percentile(totals, 0.95),
    generationSpeedAvg: average(generationSpeeds),
    generationSpeedP50: percentile(generationSpeeds, 0.5),
    throughputSpeedAvg: average(throughputSpeeds),
    throughputSpeedP50: percentile(throughputSpeeds, 0.5),
    inputUnits,
    outputUnits,
    totalUnits: inputUnits + outputUnits,
    requestBytes: formal.reduce((sum, row) => sum + row.requestBytes, 0),
    responseBytes: formal.reduce((sum, row) => sum + row.responseBytes, 0),
    attribution: {
      units: resolvedAnalysis.units,
    },
  }
}

export function monitorBucketSizeMs(windowMs: number): number {
  const targetSize = Math.max(HOUR_MS, windowMs / 48)
  return BUCKET_SIZES.find((size) => size >= targetSize) ?? BUCKET_SIZES[BUCKET_SIZES.length - 1]
}

export function buildMonitorBuckets(rows: readonly MonitorSampleMetricRow[], windowStart: Date, windowEnd: Date): MonitorBucketMetrics[] {
  const windowMs = Math.max(1, windowEnd.getTime() - windowStart.getTime())
  const bucketMs = monitorBucketSizeMs(windowMs)
  let cursor = Math.floor(windowStart.getTime() / bucketMs) * bucketMs
  const buckets: MonitorBucketMetrics[] = []

  while (cursor < windowEnd.getTime() && buckets.length < 60) {
    const bucketStart = cursor
    const bucketEnd = Math.min(cursor + bucketMs, windowEnd.getTime())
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
      baselineP50Ms: summary.baselineP50Ms,
      latencyAvgMs: summary.latencyAvgMs,
      generationSpeedAvg: summary.generationSpeedAvg,
      throughputSpeedAvg: summary.throughputSpeedAvg,
      attribution: summary.attribution,
    })
    cursor += bucketMs
  }

  return buckets
}
