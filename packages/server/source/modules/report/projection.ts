import {
  type ExperimentExecutionConfiguration,
  ExperimentExecutionConfigurationSchema,
} from '@modules/experiment'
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
  loadRunObservationFactsBatch,
  observationLatencyMilliseconds,
  refreshRunAnalysesFromFacts,
} from '@modules/observation'
import type {
  RunRequestMetricRow,
  RunRequestPhase,
  RunSummaryMetrics,
} from '@modules/report/summary'
import { summarizeRunRequests } from '@modules/report/summary'
import type { RunTurboOutcome } from '@modules/runner/schema'
import type { Database } from '@root/stores/database'
import { ReadThroughCache } from '@shared/cache'

export interface RunListSnapshot {
  readonly conclusion: AttributionConclusion
  readonly turbo: RunTurboOutcome | null
  readonly requestCount: number
  readonly formalRequestCount: number
  readonly probeRequestCount: number
}

export interface RunListSnapshotSource {
  readonly id: string
  readonly status: 'Pending' | 'Running' | 'Success' | 'Failed' | 'Cancelled'
  readonly finishedTime: Date | null
  readonly experimentSpecification: {
    readonly executionConfiguration: unknown
  }
}

const RUN_LIST_SNAPSHOT_VERSION = 'run-list-v1'
const runListSnapshotCaches = new WeakMap<Database, ReadThroughCache<string, RunListSnapshot>>()

function runListSnapshotCache(db: Database): ReadThroughCache<string, RunListSnapshot> {
  let cache = runListSnapshotCaches.get(db)
  if (cache === undefined) {
    cache = new ReadThroughCache(500, 30 * 60_000)
    runListSnapshotCaches.set(db, cache)
  }
  return cache
}

function isImmutableRun(run: Pick<RunListSnapshotSource, 'status'>): boolean {
  return run.status === 'Success' || run.status === 'Failed' || run.status === 'Cancelled'
}

async function loadRunFactVersions(db: Database, runIds: readonly string[]): Promise<Map<string, string>> {
  const uniqueRunIds = [...new Set(runIds)]
  if (uniqueRunIds.length === 0) return new Map()
  const [observationGroups, instrumentGroups] = await Promise.all([
    db.observation.groupBy({
      by: ['runId'],
      where: {
        runId: { in: uniqueRunIds },
        phase: { in: ['Probe', 'Formal'] },
      },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
    db.instrumentSample.groupBy({
      by: ['runId'],
      where: { runId: { in: uniqueRunIds } },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
  ])
  const versions = new Map<string, { observationCount: number; observationTime: number; instrumentCount: number; instrumentTime: number }>()
  const versionOf = (runId: string) => {
    let version = versions.get(runId)
    if (version === undefined) {
      version = {
        observationCount: 0,
        observationTime: 0,
        instrumentCount: 0,
        instrumentTime: 0,
      }
      versions.set(runId, version)
    }
    return version
  }
  for (const group of observationGroups) {
    if (group.runId === null) continue
    const version = versionOf(group.runId)
    version.observationCount = group._count._all
    version.observationTime = group._max.createdTime?.getTime() ?? 0
  }
  for (const group of instrumentGroups) {
    if (group.runId === null) continue
    const version = versionOf(group.runId)
    version.instrumentCount = group._count._all
    version.instrumentTime = group._max.createdTime?.getTime() ?? 0
  }
  return new Map([...versions].map(([runId, version]) => [
    runId,
    [
      version.observationCount,
      version.observationTime,
      version.instrumentCount,
      version.instrumentTime,
    ].join(':'),
  ]))
}

function runListCacheKey(run: RunListSnapshotSource, factVersion: string): string {
  return [
    RUN_LIST_SNAPSHOT_VERSION,
    DEFAULT_ATTRIBUTION_POLICY.version,
    run.id,
    run.status,
    run.finishedTime?.getTime() ?? 'none',
    factVersion,
  ].join(':')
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

export async function buildRunListSnapshot(db: Database, runId: string): Promise<RunListSnapshot> {
  const run = await db.experimentRun.findUniqueOrThrow({
    where: { id: runId },
    select: {
      id: true,
      status: true,
      finishedTime: true,
      experimentSpecification: {
        select: { executionConfiguration: true },
      },
    },
  })
  const snapshots = await loadRunListSnapshots(db, [run])
  const snapshot = snapshots.get(run.id)
  if (snapshot === undefined) throw new Error(`Missing list snapshot for run ${run.id}`)
  return snapshot
}

export async function loadRunListSnapshots(db: Database, runs: readonly RunListSnapshotSource[]): Promise<Map<string, RunListSnapshot>> {
  const cache = runListSnapshotCache(db)
  const snapshots = new Map<string, RunListSnapshot>()
  const pendingRuns: RunListSnapshotSource[] = []
  const immutableRunIds = runs
    .filter((run) => isImmutableRun(run))
    .map((run) => run.id)
  const factVersions = await loadRunFactVersions(db, immutableRunIds)
  for (const run of runs) {
    if (isImmutableRun(run)) {
      const cached = cache.get(runListCacheKey(run, factVersions.get(run.id) ?? ''))
      if (cached !== undefined) {
        snapshots.set(run.id, cached)
        continue
      }
    }
    pendingRuns.push(run)
  }
  if (pendingRuns.length === 0) return snapshots

  const runById = new Map(pendingRuns.map((run) => [run.id, run]))
  const factsByRun = await loadRunObservationFactsBatch(
    db,
    pendingRuns.map((run) => run.id),
  )
  const analysisByRun = await refreshRunAnalysesFromFacts(db, factsByRun)
  for (const facts of factsByRun) {
    const run = runById.get(facts.runId)
    if (run === undefined) continue
    const configuration = ExperimentExecutionConfigurationSchema.parse(
      run.experimentSpecification.executionConfiguration,
    )
    const analysis = analysisByRun.get(run.id)
    if (analysis === undefined) {
      throw new Error(`Missing run analysis for ${run.id}`)
    }
    const rows = metricRowsByRun(facts.facts).get(run.id) ?? []
    const summary = summarizeRunMetrics(configuration, rows, analysis)
    const snapshot: RunListSnapshot = {
      conclusion: summary.attribution.conclusion,
      turbo: turboOutcomeOf(summary.turbo),
      ...countsOf(rows),
    }
    snapshots.set(run.id, snapshot)
    if (isImmutableRun(run)) {
      cache.set(runListCacheKey(run, factVersions.get(run.id) ?? ''), snapshot)
    }
  }
  return snapshots
}

export async function loadRunListSnapshot(db: Database, runId: string): Promise<RunListSnapshot> {
  return buildRunListSnapshot(db, runId)
}
