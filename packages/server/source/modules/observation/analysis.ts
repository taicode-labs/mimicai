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
  loadExecutionObservationFactsForExecutions,
  loadObservationDetails,
} from './query'
import type { ObservationDetailsRow } from './view'

const EXECUTION_ANALYSIS_CACHE_CAPACITY = 128

interface ExecutionAnalysisSnapshot {
  readonly facts: readonly ObservationFactRow[]
  readonly instrumentRows: readonly InstrumentSampleRow[]
}

interface ExecutionAnalysisFlight {
  readonly snapshotDigest: string
  readonly promise: Promise<ObservationAnalysis>
}

const executionAnalysisCache = new WeakMap<Database, Map<string, ExecutionAnalysisFlight>>()

export type ObservationFactRow = ObservationDetailsRow

interface InstrumentSampleRow {
  readonly role: string
  readonly executionId: string | null
  readonly monitorId: string | null
  readonly comparisonGroupId: string | null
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
      executionId: sample.executionId,
      monitorId: sample.monitorId,
      comparisonGroupId: sample.comparisonGroupId,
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
    executionId: row.executionId,
    monitorId: row.monitorId,
    comparisonGroupId: row.comparisonGroupId,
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

function executionAnalysisSnapshotDigest(snapshot: ExecutionAnalysisSnapshot): string {
  return digestOf({
    methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
    rows: analysisDigestRows(analysisRowsOf(snapshot.facts)),
    instrumentSamples: instrumentDigestRows(snapshot.instrumentRows.map(instrumentFactsOf)),
  })
}

function cacheOf(db: Database): Map<string, ExecutionAnalysisFlight> {
  let cache = executionAnalysisCache.get(db)
  if (cache === undefined) {
    cache = new Map()
    executionAnalysisCache.set(db, cache)
  }
  return cache
}

function computeExecutionAnalysis(snapshot: ExecutionAnalysisSnapshot): ObservationAnalysis {
  return analyzeObservations(analysisRowsOf(snapshot.facts), {
    instrumentSamples: snapshot.instrumentRows.map(instrumentFactsOf),
  })
}

export async function loadExecutionObservationFacts(db: Database, executionId: string): Promise<ObservationFactRow[]> {
  return loadObservationDetails(db, {
    executionId,
    phase: { in: ['Probe', 'Formal'] },
  })
}

function refreshExecutionAnalysisSnapshot(db: Database, executionId: string, snapshot: ExecutionAnalysisSnapshot): Promise<ObservationAnalysis> {
  const snapshotDigest = executionAnalysisSnapshotDigest(snapshot)
  const cache = cacheOf(db)
  const existing = cache.get(executionId)
  if (existing?.snapshotDigest === snapshotDigest) {
    cache.delete(executionId)
    cache.set(executionId, existing)
    return existing.promise
  }

  const tracked = Promise.resolve()
    .then(() => computeExecutionAnalysis(snapshot))
    .catch((error: unknown) => {
      if (cache.get(executionId)?.promise === tracked) cache.delete(executionId)
      throw error
    })
  cache.set(executionId, { snapshotDigest, promise: tracked })
  while (cache.size > EXECUTION_ANALYSIS_CACHE_CAPACITY) {
    const oldestExecutionId = cache.keys().next().value as string | undefined
    if (oldestExecutionId === undefined) break
    cache.delete(oldestExecutionId)
  }
  return tracked
}

export interface ExecutionObservationFacts {
  readonly executionId: string
  readonly facts: readonly ObservationFactRow[]
}

export async function refreshExecutionAnalysesFromFacts(db: Database, entries: readonly ExecutionObservationFacts[]): Promise<Map<string, ObservationAnalysis>> {
  if (entries.length === 0) return new Map()
  const executionIds = [...new Set(entries.map((entry) => entry.executionId))]
  const instrumentRows = await db.instrumentSample.findMany({
    where: { executionId: { in: executionIds } },
  })
  const instrumentsByExecution = new Map<string, InstrumentSampleRow[]>()
  for (const row of instrumentRows) {
    if (row.executionId === null) continue
    const rows = instrumentsByExecution.get(row.executionId) ?? []
    rows.push(row)
    instrumentsByExecution.set(row.executionId, rows)
  }

  const analysisByExecution = new Map<string, ObservationAnalysis>()
  for (const entry of entries) {
    const analysis = await refreshExecutionAnalysisSnapshot(db, entry.executionId, {
      facts: entry.facts,
      instrumentRows: instrumentsByExecution.get(entry.executionId) ?? [],
    })
    analysisByExecution.set(entry.executionId, analysis)
  }
  return analysisByExecution
}

export async function refreshExecutionAnalysisFromFacts(db: Database, executionId: string, facts: readonly ObservationFactRow[]): Promise<ObservationAnalysis> {
  const analyses = await refreshExecutionAnalysesFromFacts(db, [{ executionId, facts }])
  const analysis = analyses.get(executionId)
  if (analysis === undefined) throw new Error(`Missing execution analysis for ${executionId}`)
  return analysis
}

export async function refreshExecutionAnalysis(db: Database, executionId: string): Promise<ObservationAnalysis> {
  const facts = await loadExecutionObservationFacts(db, executionId)
  return refreshExecutionAnalysisFromFacts(db, executionId, facts)
}

export async function loadExecutionObservationFactsBatch(db: Database, executionIds: readonly string[]): Promise<ExecutionObservationFacts[]> {
  const rows = await loadExecutionObservationFactsForExecutions(db, executionIds)
  const factsByExecution = new Map<string, ObservationFactRow[]>()
  for (const row of rows) {
    if (row.executionId === null) continue
    const facts = factsByExecution.get(row.executionId) ?? []
    facts.push(row)
    factsByExecution.set(row.executionId, facts)
  }
  return executionIds.map((executionId) => ({
    executionId,
    facts: factsByExecution.get(executionId) ?? [],
  }))
}
