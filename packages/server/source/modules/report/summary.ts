import {
  type AttributionSummary,
  average,
  type GatewayAvailabilityCounts,
  type GatewayAvailabilityOutcome,
  percentile,
  summarizeGatewayAvailability,
} from '@modules/measurement'
import {
  advanceTurboTrend,
  assessTurboStage,
  type TurboTrendState,
} from '@modules/runner/benchmark'

export const TEST_EXECUTION_REQUEST_PHASES = ['probe', 'formal'] as const

export type TestExecutionRequestPhase = (typeof TEST_EXECUTION_REQUEST_PHASES)[number]

export interface TestExecutionRequestMetricRow {
  readonly id: string
  readonly phase: TestExecutionRequestPhase
  readonly targetGateway: boolean
  readonly protocol: string | null
  readonly streaming: boolean
  readonly succeeded: boolean
  readonly gatewayAvailability: GatewayAvailabilityOutcome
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

export type TestExecutionAvailabilityMetrics = GatewayAvailabilityCounts

export interface TestExecutionSummaryMetrics {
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
  availability: TestExecutionAvailabilityMetrics
  attribution: AttributionSummary
  turbo: TurboSummaryMetrics | null
}

interface SummarizeTurboStagesExpectations {
  readonly enabled: boolean
  readonly requestsPerStage: number
}

interface SummarizeExecutionRequestsExpectations {
  readonly turbo: boolean
  readonly turboRequestsPerStage: number
  readonly attribution: AttributionSummary
}

function numericValues(rows: readonly TestExecutionRequestMetricRow[], pick: (row: TestExecutionRequestMetricRow) => number | null): number[] {
  return rows.map(pick).filter((value): value is number => value !== null)
}

function summarizeTurboStages(rows: readonly TestExecutionRequestMetricRow[], expected: SummarizeTurboStagesExpectations): TurboSummaryMetrics | null {
  if (!expected.enabled) return null

  const grouped = new Map<number, TestExecutionRequestMetricRow[]>()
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

export function summarizeExecutionRequests(rows: readonly TestExecutionRequestMetricRow[], expected: SummarizeExecutionRequestsExpectations): TestExecutionSummaryMetrics {
  const formal = rows.filter((row) => row.phase === 'formal')
  const successful = formal.filter((row) => row.succeeded)
  const targetGateway = rows.filter((row) => row.targetGateway)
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
    availability: summarizeGatewayAvailability(
      targetGateway.map((row) => row.gatewayAvailability),
    ),
    attribution: expected.attribution,
    turbo: summarizeTurboStages(rows, {
      enabled: expected.turbo,
      requestsPerStage: expected.turboRequestsPerStage,
    }),
  }
}
