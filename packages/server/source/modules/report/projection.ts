import {
  type AttributionConclusion,
  DEFAULT_ATTRIBUTION_POLICY,
  type ObservationAnalysis,
} from '@modules/measurement'
import {
  observationSpeeds,
  summarizeObservationAnalysis,
} from '@modules/measurement'
import type { ObservationFactRow } from '@modules/observation'
import {
  gatewayAvailabilityOfObservation,
  loadExecutionObservationFactsBatch,
  observationLatencyMilliseconds,
  refreshExecutionAnalysesFromFacts,
} from '@modules/observation'
import type {
  TestExecutionRequestMetricRow,
  TestExecutionRequestPhase,
  TestExecutionSummaryMetrics,
} from '@modules/report/summary'
import { summarizeExecutionRequests } from '@modules/report/summary'
import type { TestExecutionTurboOutcome } from '@modules/runner/schema'
import {
  type TestExecutionConfiguration,
  TestExecutionConfigurationSchema,
} from '@modules/specification'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'

export interface TestAnalysisSnapshotPayload {
  readonly conclusion: AttributionConclusion
  readonly turbo: TestExecutionTurboOutcome | null
  readonly requestCount: number
  readonly formalRequestCount: number
  readonly probeRequestCount: number
}

export interface TestExecutionAnalysisSource {
  readonly id: string
  readonly status: 'Pending' | 'Running' | 'Success' | 'Failed' | 'Cancelled'
  readonly finishedTime: Date | null
  readonly testSpecification: {
    readonly digest: string
    readonly executionConfiguration: unknown
  }
}

const TEST_ANALYSIS_SNAPSHOT_VERSION = `test-analysis-v1:${DEFAULT_ATTRIBUTION_POLICY.version}`

function isTerminalExecution(execution: Pick<TestExecutionAnalysisSource, 'status'>): boolean {
  return execution.status === 'Success'
    || execution.status === 'Failed'
    || execution.status === 'Cancelled'
}

async function loadExecutionFactVersions(db: Database, executionIds: readonly string[]): Promise<Map<string, string>> {
  const uniqueExecutionIds = [...new Set(executionIds)]
  if (uniqueExecutionIds.length === 0) return new Map()
  const [observationGroups, instrumentGroups] = await Promise.all([
    db.observation.groupBy({
      by: ['executionId'],
      where: {
        executionId: { in: uniqueExecutionIds },
        phase: { in: ['Probe', 'Formal'] },
      },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
    db.instrumentSample.groupBy({
      by: ['executionId'],
      where: { executionId: { in: uniqueExecutionIds } },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
  ])
  const versions = new Map<string, {
    observationCount: number
    observationTime: number
    instrumentCount: number
    instrumentTime: number
  }>()
  const versionOf = (executionId: string) => {
    let version = versions.get(executionId)
    if (version === undefined) {
      version = {
        observationCount: 0,
        observationTime: 0,
        instrumentCount: 0,
        instrumentTime: 0,
      }
      versions.set(executionId, version)
    }
    return version
  }
  for (const group of observationGroups) {
    if (group.executionId === null) continue
    const version = versionOf(group.executionId)
    version.observationCount = group._count._all
    version.observationTime = group._max.createdTime?.getTime() ?? 0
  }
  for (const group of instrumentGroups) {
    if (group.executionId === null) continue
    const version = versionOf(group.executionId)
    version.instrumentCount = group._count._all
    version.instrumentTime = group._max.createdTime?.getTime() ?? 0
  }
  return new Map([...versions].map(([executionId, version]) => [
    executionId,
    [
      version.observationCount,
      version.observationTime,
      version.instrumentCount,
      version.instrumentTime,
    ].join(':'),
  ]))
}

function executionSourceVersionOf(execution: TestExecutionAnalysisSource, factVersion: string): string {
  return digestJson({
    status: execution.status,
    finishedTime: execution.finishedTime?.toISOString() ?? null,
    testSpecificationDigest: execution.testSpecification.digest,
    factVersion,
  })
}

function executionRequestPhaseOf(phase: ObservationFactRow['phase']): TestExecutionRequestPhase {
  if (phase === 'Probe') return 'probe'
  if (phase === 'Formal') return 'formal'
  throw new Error(`Run observation cannot have ${phase} phase`)
}

export function executionMetricRowOf(row: ObservationFactRow, phase: TestExecutionRequestPhase): TestExecutionRequestMetricRow {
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
    gatewayAvailability: gatewayAvailabilityOfObservation({
      targetGateway: phase === 'formal' || row.probeEndpoint === 'TargetGateway',
      succeeded: row.succeeded,
      errorCode: row.errorCode,
      planAssociationValid: row.plan?.associationValid ?? null,
      metadata: row.metadata,
    }),
    latencyMilliseconds: row.timing === null
      ? null
      : observationLatencyMilliseconds({
          streaming: row.streaming,
          latencySource: row.timing.latencySource,
          firstByteMilliseconds: row.timing.firstByteMilliseconds,
          firstContentMilliseconds: row.timing.firstContentMilliseconds,
          totalDurationMilliseconds: row.timing.totalDurationMilliseconds,
        }),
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

export function metricRowsByExecution(observations: readonly ObservationFactRow[]): Map<string, TestExecutionRequestMetricRow[]> {
  const grouped = new Map<string, TestExecutionRequestMetricRow[]>()
  for (const row of observations) {
    if (row.executionId === null) continue
    const phase = executionRequestPhaseOf(row.phase)
    const list = grouped.get(row.executionId) ?? []
    list.push(executionMetricRowOf(row, phase))
    grouped.set(row.executionId, list)
  }
  return grouped
}

export function summarizeExecutionMetrics(configuration: TestExecutionConfiguration, rows: readonly TestExecutionRequestMetricRow[], analysis: ObservationAnalysis): TestExecutionSummaryMetrics {
  return summarizeExecutionRequests(rows, {
    turbo: configuration.turbo,
    turboRequestsPerStage: configuration.requestsPerStage,
    attribution: summarizeObservationAnalysis(analysis),
  })
}

function turboOutcomeOf(turbo: TestExecutionSummaryMetrics['turbo']): TestExecutionTurboOutcome | null {
  if (turbo === null || !turbo.enabled) return null
  return {
    enabled: true,
    maxStableConcurrency: turbo.maxStableConcurrency,
    peakThroughputSpeed: turbo.peakThroughputSpeed,
    stopReason: turbo.stopReason,
  }
}

function countsOf(rows: readonly TestExecutionRequestMetricRow[]) {
  const probeRequestCount = rows.filter((row) => row.phase === 'probe').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: probeRequestCount + formalRequestCount,
    formalRequestCount,
    probeRequestCount,
  }
}

export async function loadTestAnalysisSnapshot(db: Database, executionId: string): Promise<TestAnalysisSnapshotPayload> {
  const execution = await db.testExecution.findUniqueOrThrow({
    where: { id: executionId },
    select: {
      id: true,
      status: true,
      finishedTime: true,
      testSpecification: {
        select: {
          digest: true,
          executionConfiguration: true,
        },
      },
    },
  })
  const snapshots = await loadTestAnalysisSnapshots(db, [execution])
  const snapshot = snapshots.get(execution.id)
  if (snapshot === undefined) {
    throw new Error(`Missing test analysis snapshot for execution ${execution.id}`)
  }
  return snapshot
}

export async function loadTestAnalysisSnapshots(db: Database, executions: readonly TestExecutionAnalysisSource[]): Promise<Map<string, TestAnalysisSnapshotPayload>> {
  const snapshots = new Map<string, TestAnalysisSnapshotPayload>()
  const terminalExecutions = executions.filter(isTerminalExecution)
  const factVersions = await loadExecutionFactVersions(
    db,
    terminalExecutions.map((execution) => execution.id),
  )
  const sourceVersions = new Map(terminalExecutions.map((execution) => [
    execution.id,
    executionSourceVersionOf(execution, factVersions.get(execution.id) ?? ''),
  ]))
  const persisted = terminalExecutions.length === 0
    ? []
    : await db.testAnalysisSnapshot.findMany({
        where: {
          executionId: { in: terminalExecutions.map((execution) => execution.id) },
        },
        select: {
          executionId: true,
          sourceVersion: true,
          snapshotVersion: true,
          payload: true,
        },
      })
  const persistedByExecutionId = new Map(persisted.map((row) => [row.executionId, row]))
  const pendingExecutions: TestExecutionAnalysisSource[] = []
  for (const execution of executions) {
    if (!isTerminalExecution(execution)) {
      pendingExecutions.push(execution)
      continue
    }
    const row = persistedByExecutionId.get(execution.id)
    if (
      row !== undefined
      && row.snapshotVersion === TEST_ANALYSIS_SNAPSHOT_VERSION
      && row.sourceVersion === sourceVersions.get(execution.id)
    ) {
      snapshots.set(
        execution.id,
        row.payload as unknown as TestAnalysisSnapshotPayload,
      )
      continue
    }
    pendingExecutions.push(execution)
  }
  if (pendingExecutions.length === 0) return snapshots

  const executionById = new Map(pendingExecutions.map((execution) => [execution.id, execution]))
  const factsByExecution = await loadExecutionObservationFactsBatch(
    db,
    pendingExecutions.map((execution) => execution.id),
  )
  const analysisByExecution = await refreshExecutionAnalysesFromFacts(db, factsByExecution)
  for (const facts of factsByExecution) {
    const execution = executionById.get(facts.executionId)
    if (execution === undefined) continue
    const configuration = TestExecutionConfigurationSchema.parse(
      execution.testSpecification.executionConfiguration,
    )
    const analysis = analysisByExecution.get(execution.id)
    if (analysis === undefined) {
      throw new Error(`Missing test analysis for execution ${execution.id}`)
    }
    const rows = metricRowsByExecution(facts.facts).get(execution.id) ?? []
    const summary = summarizeExecutionMetrics(configuration, rows, analysis)
    const snapshot: TestAnalysisSnapshotPayload = {
      conclusion: summary.attribution.conclusion,
      turbo: turboOutcomeOf(summary.turbo),
      ...countsOf(rows),
    }
    snapshots.set(execution.id, snapshot)
    if (isTerminalExecution(execution)) {
      const sourceVersion = sourceVersions.get(execution.id)
      if (sourceVersion === undefined) {
        throw new Error(`Missing source version for execution ${execution.id}`)
      }
      await db.testAnalysisSnapshot.upsert({
        where: { executionId: execution.id },
        create: {
          executionId: execution.id,
          sourceVersion,
          snapshotVersion: TEST_ANALYSIS_SNAPSHOT_VERSION,
          payload: snapshot as unknown as Prisma.InputJsonValue,
          computedTime: new Date(),
        },
        update: {
          sourceVersion,
          snapshotVersion: TEST_ANALYSIS_SNAPSHOT_VERSION,
          payload: snapshot as unknown as Prisma.InputJsonValue,
          computedTime: new Date(),
        },
      })
    }
  }
  return snapshots
}
