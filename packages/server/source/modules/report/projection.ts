import {
  type ExperimentExecutionConfiguration,
  ExperimentExecutionConfigurationSchema,
} from '@modules/experiment'
import type {
  AttributionConclusion,
  ObservationAnalysis,
} from '@modules/measurement'
import {
  observationSpeeds,
  storedGatewayAvailabilityOf,
  summarizeObservationAnalysis,
} from '@modules/measurement'
import type { ObservationFactRow } from '@modules/observation'
import {
  loadRunObservationFacts,
  refreshRunAnalysisFromFacts,
} from '@modules/observation'
import type {
  RunRequestMetricRow,
  RunRequestPhase,
  RunSummaryMetrics,
} from '@modules/report/summary'
import { summarizeRunRequests } from '@modules/report/summary'
import type { RunTurboOutcome } from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

export interface RunListProjectionData {
  readonly conclusion: AttributionConclusion
  readonly turbo: RunTurboOutcome | null
  readonly requestCount: number
  readonly formalRequestCount: number
  readonly probeRequestCount: number
}

function runRequestPhaseOf(phase: ObservationFactRow['phase']): RunRequestPhase {
  if (phase === 'Probe') return 'probe'
  if (phase === 'Formal') return 'formal'
  throw new Error(`Run observation cannot have ${phase} phase`)
}

export function runMetricRowOf(row: ObservationFactRow, phase: RunRequestPhase): RunRequestMetricRow {
  const inputUnits = row.usage?.inputUnits ?? null
  const outputUnits = row.usage?.outputUnits ?? null
  const speeds = observationSpeeds({
    protocol: row.protocol,
    succeeded: row.succeeded,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    inputUnits,
    outputUnits,
    plan: row.plan === null
      ? null
      : {
          source: row.plan.source,
          requestProtocol: row.plan.requestProtocol,
          expectedResponseProtocol: row.plan.expectedResponseProtocol,
          responseProtocol: row.plan.responseProtocol,
          associationValid: row.plan.associationValid,
          inputUnits: row.plan.inputUnits,
          outputUnits: row.plan.outputUnits,
        },
  })
  return {
    id: row.id,
    phase,
    targetGateway: phase === 'formal' || row.probeEndpoint === 'TargetGateway',
    protocol: row.protocol,
    streaming: row.streaming,
    succeeded: row.succeeded,
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits,
    outputUnits,
    generationSpeed: speeds.generationSpeed,
    throughputSpeed: speeds.throughputSpeed,
    concurrency: row.concurrency,
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
  }
}

export function metricRowsByRun(observations: readonly ObservationFactRow[]): Map<string, RunRequestMetricRow[]> {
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
  const probeRequestCount = rows.filter((row) => row.phase === 'probe').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: probeRequestCount + formalRequestCount,
    formalRequestCount,
    probeRequestCount,
  }
}

export async function rebuildRunListProjection(db: Database, runId: string): Promise<RunListProjectionData> {
  const [run, observations] = await Promise.all([
    db.experimentRun.findUniqueOrThrow({
      where: { id: runId },
      select: {
        id: true,
        experimentSpecification: {
          select: { executionConfiguration: true },
        },
      },
    }),
    loadRunObservationFacts(db, runId),
  ])
  const configuration = ExperimentExecutionConfigurationSchema.parse(
    run.experimentSpecification.executionConfiguration,
  )
  const analysis = await refreshRunAnalysisFromFacts(db, runId, observations)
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
      probeRequestCount: data.probeRequestCount,
      computedTime,
    },
    update: {
      conclusion: data.conclusion as unknown as Prisma.InputJsonValue,
      turbo: data.turbo as unknown as Prisma.InputJsonValue,
      requestCount: data.requestCount,
      formalRequestCount: data.formalRequestCount,
      probeRequestCount: data.probeRequestCount,
      computedTime,
    },
  })
}

export async function refreshRunListProjection(db: Database, runId: string): Promise<RunListProjectionData> {
  const data = await rebuildRunListProjection(db, runId)
  await writeRunListProjection(db, runId, data)
  return data
}
