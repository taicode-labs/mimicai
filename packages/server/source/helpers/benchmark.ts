import {
  type AttributionSummary,
  average,
  percentile,
} from '@modules/measurement'

export const RUN_REQUEST_PHASES = ['probe', 'formal'] as const

export type RunRequestPhase = (typeof RUN_REQUEST_PHASES)[number]

export interface RunRequestMetricRow {
  readonly id: string
  readonly phase: RunRequestPhase
  readonly targetGateway: boolean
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
  readonly throughputSpeedP50: number | null
  readonly score: number
}

export const TURBO_CONFIRMED_DECLINE_STAGES = 2

export interface TurboTrendState {
  readonly previousScore: number | null
  readonly consecutiveDeclines: number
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
  throughputSpeedP50: number | null
  generationSpeedAverage: number | null
}

export interface TurboSummaryMetrics {
  enabled: boolean
  maxStableConcurrency: number | null
  peakThroughputSpeed: number | null
  stopReason: 'request_failure' | 'throughput_drop' | 'concurrency_limit' | null
  stages: TurboStageMetrics[]
}

export interface RunAvailabilityMetrics {
  total: number
  success: number
  failed: number
  successRate: number | null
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
  availability: RunAvailabilityMetrics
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

export function advanceTurboTrend(state: TurboTrendState, score: number): {
  readonly state: TurboTrendState
  readonly confirmedDecline: boolean
} {
  if (state.previousScore !== null && score < state.previousScore) {
    const consecutiveDeclines = state.consecutiveDeclines + 1
    return {
      state: { previousScore: score, consecutiveDeclines },
      confirmedDecline: consecutiveDeclines >= TURBO_CONFIRMED_DECLINE_STAGES,
    }
  }
  return {
    state: { previousScore: score, consecutiveDeclines: 0 },
    confirmedDecline: false,
  }
}

/**
 * 按正式请求自身的起止时间评估一个 Turbo 并发阶段。
 *
 * 正式阶段前后的空任务探测属于对照证据，不计入阶段耗时。
 */
export function assessTurboStage(samples: readonly TurboStageSample[]): TurboStageAssessment {
  const successful = samples.filter((sample) => sample.succeeded)
  const throughputSpeeds = successful.map((sample) => sample.throughputSpeed).filter(
    (value): value is number => value !== null,
  )
  const throughputSpeedAverage = average(throughputSpeeds)
  const throughputSpeedP50 = percentile(throughputSpeeds, 0.5)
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
    throughputSpeedP50,
    score: throughputSpeedP50 ?? requestsPerSecond,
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
          throughputSpeedP50: assessment.throughputSpeedP50,
          generationSpeedAverage: average(numericValues(successful, (row) => row.generationSpeed)),
        } satisfies TurboStageMetrics,
      }
    })
  const stages = evaluatedStages.map((stage) => stage.metrics)
  const concurrencyLimit = Math.min(200, Math.max(1, expected.requestsPerStage))

  let maxStableConcurrency: number | null = null
  let peakThroughputSpeed: number | null = null
  let trend: TurboTrendState = { previousScore: null, consecutiveDeclines: 0 }
  let stopReason: TurboSummaryMetrics['stopReason'] = null
  for (const { metrics: stage, score } of evaluatedStages) {
    if (!stage.complete) break
    if (stage.failed > 0) {
      stopReason = 'request_failure'
      break
    }
    const declined = trend.previousScore !== null && score < trend.previousScore
    const atConcurrencyLimit = stage.concurrency >= concurrencyLimit
    const nextTrend = advanceTurboTrend(trend, score)
    if (nextTrend.confirmedDecline) {
      stopReason = 'throughput_drop'
      break
    }
    trend = nextTrend.state
    if (!declined) {
      maxStableConcurrency = stage.concurrency
      if (stage.throughputSpeedP50 !== null) {
        peakThroughputSpeed = Math.max(peakThroughputSpeed ?? stage.throughputSpeedP50, stage.throughputSpeedP50)
      }
    }
    if (atConcurrencyLimit) {
      stopReason = 'concurrency_limit'
      break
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
  const successful = formal.filter((row) => row.succeeded)
  const targetGateway = rows.filter((row) => row.targetGateway)
  const availabilitySuccess = targetGateway.filter((row) => row.succeeded).length
  const latencies = numericValues(successful, (row) => row.latencyMilliseconds)
  const generationSpeeds = numericValues(successful, (row) => row.generationSpeed)
  const throughputSpeeds = numericValues(successful, (row) => row.throughputSpeed)
  const totals = successful.map((row) => row.totalDurationMilliseconds)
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
    availability: {
      total: targetGateway.length,
      success: availabilitySuccess,
      failed: targetGateway.length - availabilitySuccess,
      successRate: targetGateway.length === 0
        ? null
        : availabilitySuccess / targetGateway.length,
    },
    attribution: expected.attribution,
    turbo: summarizeTurboStages(rows, {
      enabled: expected.turbo,
      requestsPerStage: expected.turboRequestsPerStage,
    }),
  }
}
