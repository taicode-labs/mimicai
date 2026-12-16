import type {
  RunRequestMetricRow,
  RunRequestPhase,
  RunSummaryMetrics,
} from '@helpers/benchmark'
import { summarizeRunRequests } from '@helpers/benchmark'
import {
  type ExperimentExecutionConfiguration,
  ExperimentExecutionConfigurationSchema,
} from '@modules/experiment'
import type {
  AttributionConclusion,
  ObservationAnalysis,
} from '@modules/measurement'
import { summarizeObservationAnalysis } from '@modules/measurement'
import { refreshRunAnalysis } from '@modules/observation'
import type { RunTurboOutcome } from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

export const RUN_METRIC_OBSERVATION_SELECT = {
  id: true,
  runId: true,
  phase: true,
  protocol: true,
  streaming: true,
  succeeded: true,
  concurrency: true,
  startedTime: true,
  finishedTime: true,
  timing: {
    select: {
      latencyMilliseconds: true,
      totalDurationMilliseconds: true,
    },
  },
  usage: {
    select: {
      inputUnits: true,
      outputUnits: true,
      generationSpeed: true,
      throughputSpeed: true,
    },
  },
} as const satisfies Prisma.ObservationSelect

type RunMetricObservation = Prisma.ObservationGetPayload<{
  select: typeof RUN_METRIC_OBSERVATION_SELECT
}>

export interface RunListProjectionData {
  readonly conclusion: AttributionConclusion
  readonly turbo: RunTurboOutcome | null
  readonly requestCount: number
  readonly formalRequestCount: number
  readonly baselineRequestCount: number
  readonly warmupRequestCount: number
}

function runRequestPhaseOf(phase: RunMetricObservation['phase']): RunRequestPhase {
  if (phase === 'Baseline') return 'baseline'
  if (phase === 'Warmup') return 'warmup'
  if (phase === 'Formal') return 'formal'
  throw new Error(`Run observation cannot have ${phase} phase`)
}

export function runMetricRowOf(row: RunMetricObservation, phase: RunRequestPhase): RunRequestMetricRow {
  return {
    id: row.id,
    phase,
    protocol: row.protocol,
    streaming: row.streaming,
    succeeded: row.succeeded,
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    concurrency: row.concurrency,
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
  }
}

export function metricRowsByRun(observations: readonly RunMetricObservation[]): Map<string, RunRequestMetricRow[]> {
  const grouped = new Map<string, RunRequestMetricRow[]>()
  for (const row of observations) {
    if (row.runId === null) continue
    const phase = runRequestPhaseOf(row.phase)
    const list = grouped.get(row.runId) ?? []
    list.push(runMetricRowOf(row, phase))
    grouped.set(row.runId, list)
  }
  return grouped
}

export async function metricRowsForRuns(db: Database, runIds: string[]): Promise<Map<string, RunRequestMetricRow[]>> {
  if (runIds.length === 0) return new Map()
  const observations = await db.observation.findMany({
    where: { runId: { in: runIds } },
    select: RUN_METRIC_OBSERVATION_SELECT,
  })
  return metricRowsByRun(observations)
}

export function summarizeRunMetrics(configuration: ExperimentExecutionConfiguration, rows: readonly RunRequestMetricRow[], analysis: ObservationAnalysis): RunSummaryMetrics {
  return summarizeRunRequests(rows, {
    turbo: configuration.turbo,
    turboRequestsPerStage: configuration.requestsPerStage,
    attribution: summarizeObservationAnalysis(analysis),
  })
}

function turboOutcomeOf(turbo: RunSummaryMetrics['turbo']): RunTurboOutcome | null {
  if (turbo === null || !turbo.enabled) return null
  return {
    enabled: true,
    maxStableConcurrency: turbo.maxStableConcurrency,
    peakThroughputSpeed: turbo.peakThroughputSpeed,
    stopReason: turbo.stopReason,
  }
}

function countsOf(rows: readonly RunRequestMetricRow[]) {
  const baselineRequestCount = rows.filter((row) => row.phase === 'baseline').length
  const warmupRequestCount = rows.filter((row) => row.phase === 'warmup').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: baselineRequestCount + warmupRequestCount + formalRequestCount,
    formalRequestCount,
    baselineRequestCount,
    warmupRequestCount,
  }
}

export async function rebuildRunListProjection(db: Database, runId: string): Promise<RunListProjectionData> {
  const run = await db.experimentRun.findUniqueOrThrow({
    where: { id: runId },
    select: {
      id: true,
      experimentSpecification: {
        select: { executionConfiguration: true },
      },
    },
  })
  const configuration = ExperimentExecutionConfigurationSchema.parse(
    run.experimentSpecification.executionConfiguration,
  )
  const [observations, analysis] = await Promise.all([
    db.observation.findMany({
      where: { runId },
      select: RUN_METRIC_OBSERVATION_SELECT,
    }),
    refreshRunAnalysis(db, runId),
  ])
  const rows = metricRowsByRun(observations).get(runId) ?? []
  const summary = summarizeRunMetrics(configuration, rows, analysis)
  return {
    conclusion: summary.attribution.conclusion,
    turbo: turboOutcomeOf(summary.turbo),
    ...countsOf(rows),
  }
}

export async function writeRunListProjection(db: Database, runId: string, data: RunListProjectionData): Promise<void> {
  const computedTime = new Date()
  await db.runListProjection.upsert({
    where: { runId },
    create: {
      runId,
      conclusion: data.conclusion as unknown as Prisma.InputJsonValue,
      turbo: data.turbo as unknown as Prisma.InputJsonValue,
      requestCount: data.requestCount,
      formalRequestCount: data.formalRequestCount,
      baselineRequestCount: data.baselineRequestCount,
      warmupRequestCount: data.warmupRequestCount,
      computedTime,
    },
    update: {
      conclusion: data.conclusion as unknown as Prisma.InputJsonValue,
      turbo: data.turbo as unknown as Prisma.InputJsonValue,
      requestCount: data.requestCount,
      formalRequestCount: data.formalRequestCount,
      baselineRequestCount: data.baselineRequestCount,
      warmupRequestCount: data.warmupRequestCount,
      computedTime,
    },
  })
}

export async function refreshRunListProjection(db: Database, runId: string): Promise<RunListProjectionData> {
  const data = await rebuildRunListProjection(db, runId)
  await writeRunListProjection(db, runId, data)
  return data
}
