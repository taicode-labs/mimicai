import {
  type AttributionSummary,
  average,
  percentile,
} from '@modules/measurement'

export const RUN_REQUEST_PHASES = ['baseline', 'warmup', 'formal'] as const

export type RunRequestPhase = (typeof RUN_REQUEST_PHASES)[number]

export interface RunRequestMetricRow {
  readonly id: string
  readonly phase: RunRequestPhase
  readonly protocol: string | null
  readonly streaming: boolean
  readonly succeeded: boolean
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number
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
  durationMilliseconds: number
  requestsPerSecond: number
  throughputSpeedAverage: number | null
  generationSpeedAverage: number | null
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
  durationMilliseconds: number
  requestsPerSecond: number
  inputUnits: number
  outputUnits: number
  totalUnits: number
  baselineP50Milliseconds: number | null
  baselineP95Milliseconds: number | null
  baselineErrorRate: number | null
  latencyAverageMilliseconds: number | null
  latencyP50Milliseconds: number | null
  latencyP90Milliseconds: number | null
  latencyP95Milliseconds: number | null
  latencyP99Milliseconds: number | null
  latencyMaxMilliseconds: number | null
  totalDurationP50Milliseconds: number | null
  totalDurationP95Milliseconds: number | null
  totalDurationP99Milliseconds: number | null
  generationSpeedAverage: number | null
  generationSpeedP50: number | null
  throughputSpeedAverage: number | null
  throughputSpeedP50: number | null
  attribution: AttributionSummary
  turbo: TurboSummaryMetrics | null
}

interface SummarizeTurboStagesExpectations {
  readonly enabled: boolean
  readonly requestsPerStage: number
}

interface SummarizeRunRequestsExpectations {
  readonly turbo: boolean
  readonly turboRequestsPerStage: number
  readonly attribution: AttributionSummary
}

function numericValues(rows: readonly RunRequestMetricRow[], pick: (row: RunRequestMetricRow) => number | null): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

function summarizeTurboStages(rows: readonly RunRequestMetricRow[], expected: SummarizeTurboStagesExpectations): TurboSummaryMetrics | null {
  if (!expected.enabled) return null

  const grouped = new Map<number, RunRequestMetricRow[]>()
  for (const row of rows) {
    if (row.phase !== 'formal' || row.concurrency === null) continue
    const group = grouped.get(row.concurrency) ?? []
    group.push(row)
    grouped.set(row.concurrency, group)
  }

  const stages = [...grouped.entries()]
    .sort(([left], [right]) => left - right)
    .map(([concurrency, stageRows]): TurboStageMetrics => {
      const successful = stageRows.filter((row) => row.succeeded)
      const started = Math.min(...stageRows.map((row) => row.startedTime.getTime()))
      const finished = Math.max(...stageRows.map((row) => row.finishedTime.getTime()))
      const durationMilliseconds = Math.max(0, finished - started)
      return {
        concurrency,
        total: stageRows.length,
        success: successful.length,
        failed: stageRows.length - successful.length,
        complete: stageRows.length >= Math.max(1, expected.requestsPerStage),
        durationMilliseconds,
        requestsPerSecond: durationMilliseconds === 0
          ? 0
          : stageRows.length / (durationMilliseconds / 1000),
        throughputSpeedAverage: average(numericValues(successful, (row) => row.throughputSpeed)),
        generationSpeedAverage: average(numericValues(successful, (row) => row.generationSpeed)),
      }
    })

  let maxStableConcurrency: number | null = null
  let peakThroughputSpeed: number | null = null
  let previousScore: number | null = null
  for (const stage of stages) {
    if (!stage.complete) continue
    const score = stage.throughputSpeedAverage ?? stage.requestsPerSecond
    const declined = stage.failed > 0 || (
      previousScore !== null && score < previousScore
    )
    if (declined) break
    maxStableConcurrency = stage.concurrency
    if (stage.throughputSpeedAverage !== null) {
      peakThroughputSpeed = Math.max(peakThroughputSpeed ?? stage.throughputSpeedAverage, stage.throughputSpeedAverage)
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
      : previous.throughputSpeedAverage ?? previous.requestsPerSecond
    const currentScore = last.throughputSpeedAverage ?? last.requestsPerSecond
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
  const formal = rows.filter((row) => row.phase === 'formal')
  const baseline = rows.filter((row) => row.phase === 'baseline')
  const successful = formal.filter((row) => row.succeeded)
  const successfulBaseline = baseline.filter((row) => row.succeeded)
  const latencies = numericValues(successful, (row) => row.latencyMilliseconds)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const totals = successful.map((row) => row.totalDurationMilliseconds)
  const baselineDurations = successfulBaseline.map((row) => row.totalDurationMilliseconds)
  const sortedFormal = [...formal].sort(
    (left, right) => left.startedTime.getTime() - right.startedTime.getTime(),
  )
  const durationMilliseconds = sortedFormal.length === 0
    ? 0
    : Math.max(0,
        Math.max(...sortedFormal.map((row) => row.finishedTime.getTime()))
        - Math.min(...sortedFormal.map((row) => row.startedTime.getTime())),
      )
  const failed = formal.length - successful.length
  const baselineFailed = baseline.length - successfulBaseline.length
  const inputUnits = successful.reduce((sum, row) => sum + (row.inputUnits ?? 0), 0)
  const outputUnits = successful.reduce((sum, row) => sum + (row.outputUnits ?? 0), 0)

  return {
    total: formal.length,
    success: successful.length,
    failed,
    errorRate: formal.length === 0 ? 0 : failed / formal.length,
    durationMilliseconds,
    requestsPerSecond: durationMilliseconds <= 0 ? 0 : formal.length / (durationMilliseconds / 1000),
    inputUnits,
    outputUnits,
    totalUnits: inputUnits + outputUnits,
    baselineP50Milliseconds: percentile(baselineDurations, 0.5),
    baselineP95Milliseconds: percentile(baselineDurations, 0.95),
    baselineErrorRate: baseline.length === 0 ? null : baselineFailed / baseline.length,
    latencyAverageMilliseconds: average(latencies),
    latencyP50Milliseconds: percentile(latencies, 0.5),
    latencyP90Milliseconds: percentile(latencies, 0.9),
    latencyP95Milliseconds: percentile(latencies, 0.95),
    latencyP99Milliseconds: percentile(latencies, 0.99),
    latencyMaxMilliseconds: latencies.length === 0 ? null : Math.max(...latencies),
    totalDurationP50Milliseconds: percentile(totals, 0.5),
    totalDurationP95Milliseconds: percentile(totals, 0.95),
    totalDurationP99Milliseconds: percentile(totals, 0.99),
    generationSpeedAverage: average(generationSpeeds),
    generationSpeedP50: percentile(generationSpeeds, 0.5),
    throughputSpeedAverage: average(throughputSpeeds),
    throughputSpeedP50: percentile(throughputSpeeds, 0.5),
    attribution: expected.attribution,
    turbo: summarizeTurboStages(rows, {
      enabled: expected.turbo,
      requestsPerStage: expected.turboRequestsPerStage,
    }),
  }
}
