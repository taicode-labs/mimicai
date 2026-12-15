import { average, percentile, round } from './stats'

export interface MonitorSampleMetricRow {
  readonly kind: string
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly totalMs: number
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly requestBytes: number
  readonly responseBytes: number
  readonly errorCode: string | null
  readonly startedTime: Date
  readonly finishedTime: Date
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
  gatewayLatencyAvgMs: number | null
  gatewayLatencyP50Ms: number | null
  gatewayLatencyP95Ms: number | null
  totalAvgMs: number | null
  totalP50Ms: number | null
  totalP95Ms: number | null
  generationSpeedAvg: number | null
  generationSpeedP50: number | null
  throughputSpeedAvg: number | null
  throughputSpeedP50: number | null
  inputTokens: number
  outputTokens: number
  totalTokens: number
  requestBytes: number
  responseBytes: number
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
  gatewayLatencyAvgMs: number | null
  generationSpeedAvg: number | null
  throughputSpeedAvg: number | null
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

function numericValues(
  rows: readonly MonitorSampleMetricRow[],
  pick: (row: MonitorSampleMetricRow) => number | null,
): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

export function summarizeMonitorSamples(
  rows: readonly MonitorSampleMetricRow[],
): MonitorSummaryMetrics {
  const formal = rows.filter((row) => row.kind === 'test')
  const baseline = rows.filter((row) => row.kind === 'baseline')
  const successful = formal.filter((row) => row.ok)
  const successfulBaseline = baseline.filter((row) => row.ok)
  const latencies = numericValues(successful, (row) => row.latencyMs)
  const gatewayLatencies = numericValues(successful, (row) => row.gatewayLatencyMs)
  const totals = successful.map((row) => row.totalMs)
  const baselineDurations = successfulBaseline.map((row) => row.totalMs)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const failed = formal.length - successful.length
  const inputTokens = successful.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0)
  const outputTokens = successful.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0)

  return {
    total: formal.length,
    success: successful.length,
    failed,
    successRate: formal.length === 0 ? 0 : round(successful.length / formal.length, 4) ?? 0,
    baselineCount: baseline.length,
    baselineSuccess: successfulBaseline.length,
    baselineP50Ms: percentile(baselineDurations, 0.5),
    baselineP95Ms: percentile(baselineDurations, 0.95),
    latencyAvgMs: round(average(latencies)),
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP95Ms: percentile(latencies, 0.95),
    gatewayLatencyAvgMs: round(average(gatewayLatencies)),
    gatewayLatencyP50Ms: percentile(gatewayLatencies, 0.5),
    gatewayLatencyP95Ms: percentile(gatewayLatencies, 0.95),
    totalAvgMs: round(average(totals)),
    totalP50Ms: percentile(totals, 0.5),
    totalP95Ms: percentile(totals, 0.95),
    generationSpeedAvg: round(average(generationSpeeds), 3),
    generationSpeedP50: round(percentile(generationSpeeds, 0.5), 3),
    throughputSpeedAvg: round(average(throughputSpeeds), 3),
    throughputSpeedP50: round(percentile(throughputSpeeds, 0.5), 3),
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    requestBytes: formal.reduce((sum, row) => sum + row.requestBytes, 0),
    responseBytes: formal.reduce((sum, row) => sum + row.responseBytes, 0),
  }
}

export function monitorBucketSizeMs(windowMs: number): number {
  const targetSize = Math.max(HOUR_MS, windowMs / 48)
  return BUCKET_SIZES.find((size) => size >= targetSize) ?? BUCKET_SIZES[BUCKET_SIZES.length - 1]
}

export function buildMonitorBuckets(
  rows: readonly MonitorSampleMetricRow[],
  windowStart: Date,
  windowEnd: Date,
): MonitorBucketMetrics[] {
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
      gatewayLatencyAvgMs: summary.gatewayLatencyAvgMs,
      generationSpeedAvg: summary.generationSpeedAvg,
      throughputSpeedAvg: summary.throughputSpeedAvg,
    })
    cursor += bucketMs
  }

  return buckets
}
