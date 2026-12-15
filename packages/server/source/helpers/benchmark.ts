import { average, percentile, round } from './stats'

export interface RunRequestMetricRow {
  readonly phase: string
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly totalMs: number
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly concurrency: number | null
  readonly startedTime: Date
  readonly finishedTime: Date
}

export interface TurboStageMetrics {
  concurrency: number
  total: number
  success: number
  failed: number
  complete: boolean
  durationMs: number
  requestsPerSecond: number
  throughputSpeedAvg: number | null
  generationSpeedAvg: number | null
}

export interface TurboSummaryMetrics {
  enabled: boolean
  maxStableConcurrency: number | null
  peakThroughputSpeed: number | null
  stopReason: 'request_failure' | 'throughput_drop' | 'concurrency_limit' | null
  stages: TurboStageMetrics[]
}

export interface RunSummaryMetrics {
  total: number
  success: number
  failed: number
  errorRate: number
  durationMs: number
  requestsPerSecond: number
  inputUnits: number
  outputUnits: number
  totalUnits: number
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
  turbo: TurboSummaryMetrics | null
}

interface SummarizeTurboStagesExpectations {
  readonly enabled: boolean
  readonly requestsPerStage: number
}

interface SummarizeRunRequestsExpectations {
  readonly latencyMs: number
  readonly generationSpeed: number
  readonly turbo: boolean
  readonly turboRequestsPerStage: number
}

function numericValues(rows: readonly RunRequestMetricRow[], pick: (row: RunRequestMetricRow) => number | null): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

function summarizeTurboStages(rows: readonly RunRequestMetricRow[], expected: SummarizeTurboStagesExpectations): TurboSummaryMetrics | null {
  if (!expected.enabled) return null

  const grouped = new Map<number, RunRequestMetricRow[]>()
  for (const row of rows) {
    if (row.phase !== 'test' || row.concurrency === null) continue
    const group = grouped.get(row.concurrency) ?? []
    group.push(row)
    grouped.set(row.concurrency, group)
  }

  const stages = [...grouped.entries()]
    .sort(([left], [right]) => left - right)
    .map(([concurrency, stageRows]): TurboStageMetrics => {
      const successful = stageRows.filter((row) => row.ok)
      const started = Math.min(...stageRows.map((row) => row.startedTime.getTime()))
      const finished = Math.max(...stageRows.map((row) => row.finishedTime.getTime()))
      const durationMs = Math.max(0, Math.round(finished - started))
      return {
        concurrency,
        total: stageRows.length,
        success: successful.length,
        failed: stageRows.length - successful.length,
        complete: stageRows.length >= Math.max(1, expected.requestsPerStage),
        durationMs,
        requestsPerSecond: durationMs === 0
          ? 0
          : round(stageRows.length / (durationMs / 1000), 2) ?? 0,
        throughputSpeedAvg: round(average(numericValues(successful, (row) => row.throughputSpeed)), 3),
        generationSpeedAvg: round(average(numericValues(successful, (row) => row.generationSpeed)), 3),
      }
    })

  let maxStableConcurrency: number | null = null
  let peakThroughputSpeed: number | null = null
  let previousScore: number | null = null
  for (const stage of stages) {
    if (!stage.complete) continue
    const score = stage.throughputSpeedAvg ?? stage.requestsPerSecond
    const declined = stage.failed > 0 || (
      previousScore !== null && score < previousScore
    )
    if (declined) break
    maxStableConcurrency = stage.concurrency
    if (stage.throughputSpeedAvg !== null) {
      peakThroughputSpeed = Math.max(peakThroughputSpeed ?? stage.throughputSpeedAvg, stage.throughputSpeedAvg)
    }
    previousScore = score
  }

  const completeStages = stages.filter((stage) => stage.complete)
  const allComplete = stages.length > 0 && completeStages.length === stages.length
  const last = allComplete ? completeStages[completeStages.length - 1] ?? null : null
  let stopReason: TurboSummaryMetrics['stopReason'] = null
  if (last !== null) {
    const previous = completeStages.length > 1 ? completeStages[completeStages.length - 2] : null
    const previousScore = previous === null
      ? null
      : previous.throughputSpeedAvg ?? previous.requestsPerSecond
    const currentScore = last.throughputSpeedAvg ?? last.requestsPerSecond
    const concurrencyLimit = Math.min(200, Math.max(1, expected.requestsPerStage))
    if (last.failed > 0) {
      stopReason = 'request_failure'
    } else if (previousScore !== null && currentScore < previousScore) {
      stopReason = 'throughput_drop'
    } else if (last.concurrency >= concurrencyLimit) {
      stopReason = 'concurrency_limit'
    }
  }

  return {
    enabled: true,
    maxStableConcurrency,
    peakThroughputSpeed,
    stopReason,
    stages,
  }
}

export function summarizeRunRequests(rows: readonly RunRequestMetricRow[], expected: SummarizeRunRequestsExpectations): RunSummaryMetrics {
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
  const inputUnits = successful.reduce((sum, row) => sum + (row.inputUnits ?? 0), 0)
  const outputUnits = successful.reduce((sum, row) => sum + (row.outputUnits ?? 0), 0)

  return {
    total: formal.length,
    success: successful.length,
    failed,
    errorRate: formal.length === 0 ? 0 : failed / formal.length,
    durationMs,
    requestsPerSecond: durationMs <= 0 ? 0 : round(formal.length / (durationMs / 1000), 2) ?? 0,
    inputUnits,
    outputUnits,
    totalUnits: inputUnits + outputUnits,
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
    turbo: summarizeTurboStages(rows, {
      enabled: expected.turbo,
      requestsPerStage: expected.turboRequestsPerStage,
    }),
  }
}
