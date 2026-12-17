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

export interface TurboStageSample {
  readonly succeeded: boolean
  readonly throughputSpeed: number | null
  readonly startedTime: Date
  readonly finishedTime: Date
}

export interface TurboStageAssessment {
  readonly durationMilliseconds: number
  readonly requestsPerSecond: number
  readonly throughputSpeedAverage: number | null
  readonly score: number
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

/**
 * 按正式请求自身的起止时间评估一个 Turbo 并发阶段。
 *
 * 正式阶段之前、之后的启动基线与穿插探测不属于该阶段，不能计入阶段耗时。
 */
export function assessTurboStage(samples: readonly TurboStageSample[]): TurboStageAssessment {
  const successful = samples.filter((sample) => sample.succeeded)
  const throughputSpeedAverage = average(successful.map((sample) => sample.throughputSpeed).filter(
    (value): value is number => value !== null,
  ))
  const durationMilliseconds = samples.length === 0
    ? 0
    : Math.max(0,
        Math.max(...samples.map((sample) => sample.finishedTime.getTime()))
        - Math.min(...samples.map((sample) => sample.startedTime.getTime())),
      )
  const requestsPerSecond = durationMilliseconds === 0
    ? 0
    : samples.length / (durationMilliseconds / 1000)
  return {
    durationMilliseconds,
    requestsPerSecond,
    throughputSpeedAverage,
    score: throughputSpeedAverage ?? requestsPerSecond,
  }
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

  const evaluatedStages = [...grouped.entries()]
    .sort(([left], [right]) => left - right)
    .map(([concurrency, stageRows]) => {
      const successful = stageRows.filter((row) => row.succeeded)
      const assessment = assessTurboStage(stageRows)
      return {
        score: assessment.score,
        metrics: {
          concurrency,
          total: stageRows.length,
          success: successful.length,
          failed: stageRows.length - successful.length,
          complete: stageRows.length >= Math.max(1, expected.requestsPerStage),
          durationMilliseconds: assessment.durationMilliseconds,
          requestsPerSecond: assessment.requestsPerSecond,
          throughputSpeedAverage: assessment.throughputSpeedAverage,
          generationSpeedAverage: average(numericValues(successful, (row) => row.generationSpeed)),
        } satisfies TurboStageMetrics,
      }
    })
  const stages = evaluatedStages.map((stage) => stage.metrics)

  let maxStableConcurrency: number | null = null
  let peakThroughputSpeed: number | null = null
  let previousScore: number | null = null
  for (const { metrics: stage, score } of evaluatedStages) {
    if (!stage.complete) continue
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
  const last = allComplete ? evaluatedStages[evaluatedStages.length - 1] ?? null : null
  let stopReason: TurboSummaryMetrics['stopReason'] = null
  if (last !== null) {
    const previous = evaluatedStages.length > 1
      ? evaluatedStages[evaluatedStages.length - 2] ?? null
      : null
    const concurrencyLimit = Math.min(200, Math.max(1, expected.requestsPerStage))
    if (last.metrics.failed > 0) {
      stopReason = 'request_failure'
    } else if (previous !== null && last.score < previous.score) {
      stopReason = 'throughput_drop'
    } else if (last.metrics.concurrency >= concurrencyLimit) {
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
