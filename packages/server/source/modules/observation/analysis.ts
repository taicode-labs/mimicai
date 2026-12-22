import {
  analyzeObservations,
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
import { loadObservationDetails } from './query'
import type { ObservationDetailsRow } from './view'

interface RunAnalysisSnapshot {
  readonly facts: readonly ObservationFactRow[]
  readonly instrumentRows: readonly InstrumentSampleRow[]
}

interface RunAnalysisFlight {
  readonly snapshotDigest: string
  readonly promise: Promise<ObservationAnalysis>
}

const runAnalysisInFlight = new WeakMap<Database, Map<string, RunAnalysisFlight>>()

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
    rows: analysisDigestRows(analysisRowsOf(snapshot.facts)),
    instrumentSamples: instrumentDigestRows(snapshot.instrumentRows.map(instrumentFactsOf)),
  })
}

async function loadRunAnalysisSnapshot(db: Database, runId: string, facts: readonly ObservationFactRow[]): Promise<RunAnalysisSnapshot> {
  const instrumentRows = await db.instrumentSample.findMany({
    where: { runId },
  })
  return { facts, instrumentRows }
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

export async function refreshRunAnalysisFromFacts(db: Database, runId: string, facts: readonly ObservationFactRow[]): Promise<ObservationAnalysis> {
  const snapshot = await loadRunAnalysisSnapshot(db, runId, facts)
  const snapshotDigest = runAnalysisSnapshotDigest(snapshot)
  let inFlight = runAnalysisInFlight.get(db)
  if (inFlight === undefined) {
    inFlight = new Map()
    runAnalysisInFlight.set(db, inFlight)
  }
  const existing = inFlight.get(runId)
  if (existing?.snapshotDigest === snapshotDigest) return existing.promise

  const tracked = Promise.resolve(computeRunAnalysis(snapshot)).finally(() => {
    if (inFlight.get(runId)?.promise === tracked) inFlight.delete(runId)
  })
  inFlight.set(runId, { snapshotDigest, promise: tracked })
  return tracked
}

export async function refreshRunAnalysis(db: Database, runId: string): Promise<ObservationAnalysis> {
  const facts = await loadRunObservationFacts(db, runId)
  return refreshRunAnalysisFromFacts(db, runId, facts)
}
