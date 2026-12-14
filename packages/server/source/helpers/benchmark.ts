import { average, percentile, round } from './stats'

export interface RunRequestMetricRow {
  readonly phase: string
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly totalMs: number
  readonly outputTokens: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly startedTime: Date
  readonly finishedTime: Date
}

export interface RunSummaryMetrics {
  total: number
  success: number
  failed: number
  errorRate: number
  durationMs: number
  requestsPerSecond: number
  outputTokens: number
  expectedLatencyMs: number
  expectedGenerationSpeed: number
  baselineP50Ms: number | null
  baselineP95Ms: number | null
  baselineErrorRate: number | null
  latencyAvgMs: number | null
  latencyP50Ms: number | null
  latencyP90Ms: number | null
  latencyP95Ms: number | null
  latencyP99Ms: number | null
  latencyMaxMs: number | null
  gatewayLatencyAvgMs: number | null
  gatewayLatencyP50Ms: number | null
  gatewayLatencyP95Ms: number | null
  totalP50Ms: number | null
  totalP95Ms: number | null
  totalP99Ms: number | null
  generationSpeedAvg: number | null
  generationSpeedP50: number | null
  throughputSpeedAvg: number | null
  throughputSpeedP50: number | null
}

function numericValues(
  rows: readonly RunRequestMetricRow[],
  pick: (row: RunRequestMetricRow) => number | null,
): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

export function summarizeRunRequests(
  rows: readonly RunRequestMetricRow[],
  expected: {
    readonly latencyMs: number
    readonly generationSpeed: number
  },
): RunSummaryMetrics {
  const formal = rows.filter((row) => row.phase === 'test')
  const baseline = rows.filter((row) => row.phase === 'baseline')
  const successful = formal.filter((row) => row.ok)
  const successfulBaseline = baseline.filter((row) => row.ok)
  const latencies = numericValues(successful, (row) => row.latencyMs)
  const gatewayLatencies = numericValues(successful, (row) => row.gatewayLatencyMs)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const totals = successful.map((row) => row.totalMs)
  const baselineDurations = successfulBaseline.map((row) => row.totalMs)
  const sortedFormal = [...formal].sort((left, right) => left.startedTime.getTime() - right.startedTime.getTime())
  const durationMs = sortedFormal.length === 0
    ? 0
    : Math.max(0, Math.round(
        Math.max(...sortedFormal.map((row) => row.finishedTime.getTime()))
        - Math.min(...sortedFormal.map((row) => row.startedTime.getTime())),
      ))
  const failed = formal.length - successful.length
  const baselineFailed = baseline.length - successfulBaseline.length

  return {
    total: formal.length,
    success: successful.length,
    failed,
    errorRate: formal.length === 0 ? 0 : failed / formal.length,
    durationMs,
    requestsPerSecond: durationMs <= 0 ? 0 : round(formal.length / (durationMs / 1000), 2) ?? 0,
    outputTokens: successful.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0),
    expectedLatencyMs: expected.latencyMs,
    expectedGenerationSpeed: expected.generationSpeed,
    baselineP50Ms: percentile(baselineDurations, 0.5),
    baselineP95Ms: percentile(baselineDurations, 0.95),
    baselineErrorRate: baseline.length === 0 ? null : baselineFailed / baseline.length,
    latencyAvgMs: round(average(latencies)),
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP90Ms: percentile(latencies, 0.9),
    latencyP95Ms: percentile(latencies, 0.95),
    latencyP99Ms: percentile(latencies, 0.99),
    latencyMaxMs: latencies.length === 0 ? null : Math.max(...latencies),
    gatewayLatencyAvgMs: round(average(gatewayLatencies)),
    gatewayLatencyP50Ms: percentile(gatewayLatencies, 0.5),
    gatewayLatencyP95Ms: percentile(gatewayLatencies, 0.95),
    totalP50Ms: percentile(totals, 0.5),
    totalP95Ms: percentile(totals, 0.95),
    totalP99Ms: percentile(totals, 0.99),
    generationSpeedAvg: round(average(generationSpeeds), 3),
    generationSpeedP50: round(percentile(generationSpeeds, 0.5), 3),
    throughputSpeedAvg: round(average(throughputSpeeds), 3),
    throughputSpeedP50: round(percentile(throughputSpeeds, 0.5), 3),
  }
}
