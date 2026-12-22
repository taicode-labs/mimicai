import {
  analyzeObservations,
  DEFAULT_ATTRIBUTION_POLICY,
  type InstrumentSampleFacts,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationContextFact,
  type ObservationPlanFact,
} from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson as digestOf } from '@shared/canonical-json'

import { issuesOf } from './facts'
import {
  observationLatencyMilliseconds,
  observationPlanTiming,
} from './metrics'
import {
  loadObservationDetails,
  loadRunObservationFactsForRuns,
} from './query'
import type { ObservationDetailsRow } from './view'

const RUN_ANALYSIS_CACHE_CAPACITY = 128

interface RunAnalysisSnapshot {
  readonly facts: readonly ObservationFactRow[]
  readonly instrumentRows: readonly InstrumentSampleRow[]
}

interface RunAnalysisFlight {
  readonly snapshotDigest: string
  readonly promise: Promise<ObservationAnalysis>
}

const runAnalysisCache = new WeakMap<Database, Map<string, RunAnalysisFlight>>()

export type ObservationFactRow = ObservationDetailsRow

interface InstrumentSampleRow {
  readonly role: string
  readonly runId: string | null
  readonly monitorId: string | null
  readonly recordedTime: Date
  readonly eventLoopDelayMilliseconds: number | null
  readonly timerDriftMilliseconds: number | null
  readonly queueDepth: number | null
  readonly writeLatencyMilliseconds: number | null
  readonly metadata: Prisma.JsonValue | null
}

function planOf(row: ObservationFactRow): ObservationPlanFact | null {
  if (row.plan === null) return null
  return {
    source: row.plan.source,
    requestProtocol: row.plan.requestProtocol,
    expectedResponseProtocol: row.plan.expectedResponseProtocol,
    responseProtocol: row.plan.responseProtocol,
    streaming: row.plan.streaming,
    associationValid: row.plan.associationValid,
    timing: observationPlanTiming(row.plan),
  }
}

function contextOf(row: ObservationFactRow): ObservationContextFact | null {
  let phase: ObservationContextFact['phase']
  if (row.phase === 'Monitor' || (row.phase === 'Probe' && row.monitorId !== null)) {
    phase = 'monitor'
  } else if (row.phase === 'Probe' || row.phase === 'Formal') {
    phase = 'formal'
  } else {
    return null
  }
  return {
    phase,
    batchId: row.batchId,
    stage: row.stage,
    concurrency: row.concurrency,
    connectionMode: row.connectionMode,
    protocol: row.protocol,
    method: row.method,
    path: row.path,
    streaming: row.streaming,
    requestDigest: row.requestDigest,
  }
}

export function observationAnalysisRow(row: ObservationFactRow): ObservationAnalysisRow | null {
  return {
    id: row.id,
    kind: row.phase === 'Probe' ? 'probe' : 'formal',
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint === 'TargetGateway'
      ? 'gateway'
      : row.probeEndpoint === 'MimicaiService'
        ? 'mimicai'
        : null,
    succeeded: row.succeeded,
    protocol: row.protocol,
    model: row.model,
    streaming: row.streaming,
    latencyMilliseconds: row.timing === null
      ? null
      : observationLatencyMilliseconds({
          streaming: row.streaming,
          latencySource: row.timing.latencySource,
          firstByteMilliseconds: row.timing.firstByteMilliseconds,
          firstContentMilliseconds: row.timing.firstContentMilliseconds,
          totalDurationMilliseconds: row.timing.totalDurationMilliseconds,
        }),
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    context: contextOf(row),
    plan: planOf(row),
    issues: issuesOf(row.issues),
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
  }
}

function analysisDigestRows(rows: readonly ObservationAnalysisRow[]) {
  return [...rows]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      comparisonGroupId: row.comparisonGroupId,
      probeEndpoint: row.probeEndpoint,
      succeeded: row.succeeded,
      protocol: row.protocol,
      model: row.model,
      streaming: row.streaming,
      latencyMilliseconds: row.latencyMilliseconds,
      totalDurationMilliseconds: row.totalDurationMilliseconds,
      inputUnits: row.inputUnits,
      outputUnits: row.outputUnits,
      context: row.context,
      plan: row.plan,
      issues: row.issues,
      startedTime: row.startedTime?.toISOString() ?? null,
      finishedTime: row.finishedTime?.toISOString() ?? null,
    }))
}

function instrumentDigestRows(samples: readonly InstrumentSampleFacts[]) {
  return [...samples]
    .sort((left, right) => (
      left.recordedTime.getTime() - right.recordedTime.getTime()
      || left.role.localeCompare(right.role)
    ))
    .map((sample) => ({
      role: sample.role,
      runId: sample.runId,
      monitorId: sample.monitorId,
      recordedTime: sample.recordedTime.toISOString(),
      eventLoopDelayMilliseconds: sample.eventLoopDelayMilliseconds,
      timerDriftMilliseconds: sample.timerDriftMilliseconds,
      queueDepth: sample.queueDepth,
      writeLatencyMilliseconds: sample.writeLatencyMilliseconds,
      metadata: sample.metadata,
    }))
}

function instrumentFactsOf(row: InstrumentSampleRow): InstrumentSampleFacts {
  return {
    role: row.role,
    runId: row.runId,
    monitorId: row.monitorId,
    recordedTime: row.recordedTime,
    eventLoopDelayMilliseconds: row.eventLoopDelayMilliseconds,
    timerDriftMilliseconds: row.timerDriftMilliseconds,
    queueDepth: row.queueDepth,
    writeLatencyMilliseconds: row.writeLatencyMilliseconds,
    metadata: typeof row.metadata === 'object'
      && row.metadata !== null
      && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : null,
  }
}

function analysisRowsOf(
  facts: readonly ObservationFactRow[],
): ObservationAnalysisRow[] {
  return facts
    .map(observationAnalysisRow)
    .filter((row): row is ObservationAnalysisRow => row !== null)
}

function runAnalysisSnapshotDigest(snapshot: RunAnalysisSnapshot): string {
  return digestOf({
    methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
    rows: analysisDigestRows(analysisRowsOf(snapshot.facts)),
    instrumentSamples: instrumentDigestRows(snapshot.instrumentRows.map(instrumentFactsOf)),
  })
}

function cacheOf(db: Database): Map<string, RunAnalysisFlight> {
  let cache = runAnalysisCache.get(db)
  if (cache === undefined) {
    cache = new Map()
    runAnalysisCache.set(db, cache)
  }
  return cache
}

function computeRunAnalysis(snapshot: RunAnalysisSnapshot): ObservationAnalysis {
  return analyzeObservations(analysisRowsOf(snapshot.facts), {
    instrumentSamples: snapshot.instrumentRows.map(instrumentFactsOf),
  })
}

export async function loadRunObservationFacts(db: Database, runId: string): Promise<ObservationFactRow[]> {
  return loadObservationDetails(db, {
    runId,
    phase: { in: ['Probe', 'Formal'] },
  })
}

function refreshRunAnalysisSnapshot(db: Database, runId: string, snapshot: RunAnalysisSnapshot): Promise<ObservationAnalysis> {
  const snapshotDigest = runAnalysisSnapshotDigest(snapshot)
  const cache = cacheOf(db)
  const existing = cache.get(runId)
  if (existing?.snapshotDigest === snapshotDigest) {
    cache.delete(runId)
    cache.set(runId, existing)
    return existing.promise
  }

  const tracked = Promise.resolve()
    .then(() => computeRunAnalysis(snapshot))
    .catch((error: unknown) => {
      if (cache.get(runId)?.promise === tracked) cache.delete(runId)
      throw error
    })
  cache.set(runId, { snapshotDigest, promise: tracked })
  while (cache.size > RUN_ANALYSIS_CACHE_CAPACITY) {
    const oldestRunId = cache.keys().next().value as string | undefined
    if (oldestRunId === undefined) break
    cache.delete(oldestRunId)
  }
  return tracked
}

export interface RunObservationFacts {
  readonly runId: string
  readonly facts: readonly ObservationFactRow[]
}

export async function refreshRunAnalysesFromFacts(db: Database, entries: readonly RunObservationFacts[]): Promise<Map<string, ObservationAnalysis>> {
  if (entries.length === 0) return new Map()
  const runIds = [...new Set(entries.map((entry) => entry.runId))]
  const instrumentRows = await db.instrumentSample.findMany({
    where: { runId: { in: runIds } },
  })
  const instrumentsByRun = new Map<string, InstrumentSampleRow[]>()
  for (const row of instrumentRows) {
    if (row.runId === null) continue
    const rows = instrumentsByRun.get(row.runId) ?? []
    rows.push(row)
    instrumentsByRun.set(row.runId, rows)
  }

  const analysisByRun = new Map<string, ObservationAnalysis>()
  for (const entry of entries) {
    const analysis = await refreshRunAnalysisSnapshot(db, entry.runId, {
      facts: entry.facts,
      instrumentRows: instrumentsByRun.get(entry.runId) ?? [],
    })
    analysisByRun.set(entry.runId, analysis)
  }
  return analysisByRun
}

export async function refreshRunAnalysisFromFacts(db: Database, runId: string, facts: readonly ObservationFactRow[]): Promise<ObservationAnalysis> {
  const analyses = await refreshRunAnalysesFromFacts(db, [{ runId, facts }])
  const analysis = analyses.get(runId)
  if (analysis === undefined) throw new Error(`Missing run analysis for ${runId}`)
  return analysis
}

export async function refreshRunAnalysis(db: Database, runId: string): Promise<ObservationAnalysis> {
  const facts = await loadRunObservationFacts(db, runId)
  return refreshRunAnalysisFromFacts(db, runId, facts)
}

export async function loadRunObservationFactsBatch(db: Database, runIds: readonly string[]): Promise<RunObservationFacts[]> {
  const rows = await loadRunObservationFactsForRuns(db, runIds)
  const factsByRun = new Map<string, ObservationFactRow[]>()
  for (const row of rows) {
    if (row.runId === null) continue
    const facts = factsByRun.get(row.runId) ?? []
    facts.push(row)
    factsByRun.set(row.runId, facts)
  }
  return runIds.map((runId) => ({
    runId,
    facts: factsByRun.get(runId) ?? [],
  }))
}
