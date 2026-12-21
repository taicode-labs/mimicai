import {
  analyzeObservations,
  type AttributedObservation,
  DEFAULT_ATTRIBUTION_POLICY,
  type DurationEstimate,
  experimentUnitKey,
  type InstrumentSampleFacts,
  instrumentSamplesForScope,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationAttributionUnit,
  type ObservationContextFact,
  type ObservationPlanFact,
  type RatioEstimate,
  summarizeObservationAnalysis,
  type ValidityReason,
} from '@modules/measurement'
import type {
  AnalysisSubjectKind,
  AnalysisValidity,
  IssueSeverity,
  Prisma,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson as digestOf } from '@shared/canonical-json'

import { issuesOf } from './facts'
import { loadObservationDetails } from './query'
import type { ObservationDetailsRow } from './view'

const DEFAULT_METHODOLOGY_VERSION = DEFAULT_ATTRIBUTION_POLICY.version
const ANALYSIS_WRITE_CHUNK_SIZE = 100

interface RunAnalysisSnapshot {
  readonly facts: readonly ObservationFactRow[]
  readonly units: readonly {
    readonly id: string
    readonly key: string
  }[]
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

interface AnalysisSubject {
  readonly subjectKind: AnalysisSubjectKind
  readonly subjectId: string
  readonly runId: string | null
  readonly unitId: string | null
  readonly monitorId: string | null
  readonly windowDays: number
  readonly windowStart: Date | null
  readonly windowEnd: Date | null
  readonly inputDigest: string
}

interface StoredAnalysisInput extends AnalysisSubject {
  readonly methodologyVersion: string
  readonly validity: AnalysisValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly mimicaiServiceLatency: DurationEstimate | null
  readonly gatewayEmptyLatency: DurationEstimate | null
  readonly gatewayPayloadLatency: DurationEstimate | null
  readonly gatewayLatency: DurationEstimate | null
  readonly gatewayDuration: DurationEstimate | null
  readonly generationSpeedLoss: RatioEstimate | null
  readonly throughputSpeedLoss: RatioEstimate | null
  readonly result: Prisma.InputJsonValue
  readonly computedTime: Date
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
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
    timing: {
      latencyMilliseconds: row.plan.latencyMilliseconds,
      generationSpeed: row.plan.generationSpeed,
      generationDurationMilliseconds: row.plan.generationDurationMilliseconds,
      totalDurationMilliseconds: row.plan.totalDurationMilliseconds,
      inputUnits: row.plan.inputUnits,
      outputUnits: row.plan.outputUnits,
    },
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
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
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

function rowUnitKey(row: ObservationAnalysisRow): string {
  if (row.context === null) return `unscoped:${row.kind}:${row.id}`
  return experimentUnitKey(row.context)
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

function inputDigestOf(subjectKind: AnalysisSubjectKind, subjectId: string, methodologyVersion: string, rows: readonly ObservationAnalysisRow[], instrumentSamples: readonly InstrumentSampleFacts[] = []): string {
  return digestOf({
    schemaVersion: 1,
    subjectKind,
    subjectId,
    methodologyVersion,
    rows: analysisDigestRows(rows),
    instrumentSamples: instrumentDigestRows(instrumentSamples),
  })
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
    metadata: record(row.metadata),
  }
}

function validityOf(value: AttributedObservation['validity']): AnalysisValidity {
  if (value === 'valid') return 'Valid'
  if (value === 'degraded') return 'Degraded'
  return 'Invalid'
}

function resultInput(subject: AnalysisSubject, result: AttributionResultInput): StoredAnalysisInput {
  return {
    ...subject,
    methodologyVersion: result.methodologyVersion,
    validity: validityOf(result.validity),
    validityReasons: [...result.validityReasons],
    mimicaiServiceLatency: result.mimicaiServiceLatency,
    gatewayEmptyLatency: result.gatewayEmptyLatency,
    gatewayPayloadLatency: result.gatewayPayloadLatency,
    gatewayLatency: result.gatewayLatency,
    gatewayDuration: result.gatewayDuration,
    generationSpeedLoss: result.speedLoss.generation,
    throughputSpeedLoss: result.speedLoss.throughput,
    result: result as unknown as Prisma.InputJsonValue,
    computedTime: new Date(result.computedTime),
  }
}

type AttributionResultInput = ObservationAttributionUnit['result']

function aggregateInput(subject: AnalysisSubject, analysis: ObservationAnalysis): StoredAnalysisInput {
  const summary = summarizeObservationAnalysis(analysis)
  const conclusion = summary.conclusion
  const primary = conclusion.primaryUnit
  const mimicaiServiceLatency = primary?.mimicaiServiceLatency ?? null
  const gatewayEmptyLatency = primary?.gatewayEmptyLatency ?? null
  const gatewayPayloadLatency = primary?.gatewayPayloadLatency ?? null
  const gatewayLatency = primary?.gatewayLatency ?? null
  const gatewayDuration = primary?.gatewayDuration ?? null
  const generation = primary?.generationSpeedLoss ?? null
  const throughput = primary?.throughputSpeedLoss ?? null
  const methodologyVersion = summary.methodologyVersion ?? DEFAULT_METHODOLOGY_VERSION
  return {
    ...subject,
    methodologyVersion,
    validity: validityOf(conclusion.validity),
    validityReasons: [...conclusion.validityReasons],
    mimicaiServiceLatency,
    gatewayEmptyLatency,
    gatewayPayloadLatency,
    gatewayLatency,
    gatewayDuration,
    generationSpeedLoss: generation,
    throughputSpeedLoss: throughput,
    result: summary as unknown as Prisma.InputJsonValue,
    computedTime: new Date(),
  }
}

function analysisRowsOf(
  facts: readonly ObservationFactRow[],
): ObservationAnalysisRow[] {
  return facts
    .map(observationAnalysisRow)
    .filter((row): row is ObservationAnalysisRow => row !== null)
}

function analysisInputKey(input: Pick<
  StoredAnalysisInput,
  'subjectKind' | 'subjectId' | 'windowDays' | 'methodologyVersion' | 'inputDigest'
>): string {
  return [
    input.subjectKind,
    input.subjectId,
    input.windowDays,
    input.methodologyVersion,
    input.inputDigest,
  ].join('\u0000')
}

function issueSeverityOf(severity: 'warning' | 'error'): IssueSeverity {
  return severity === 'error' ? 'Error' : 'Warning'
}

async function persistAnalysisResultChunk(db: Database, stored: readonly StoredAnalysisInput[]): Promise<void> {
  if (stored.length === 0) return
  await db.$transaction(async (tx) => {
    await tx.analysisResult.createMany({
      data: stored.map((input) => ({
        subjectKind: input.subjectKind,
        subjectId: input.subjectId,
        runId: input.runId,
        unitId: input.unitId,
        monitorId: input.monitorId,
        windowDays: input.windowDays,
        windowStart: input.windowStart,
        windowEnd: input.windowEnd,
        methodologyVersion: input.methodologyVersion,
        inputDigest: input.inputDigest,
        validity: input.validity,
        result: input.result,
        computedTime: input.computedTime,
      })),
      skipDuplicates: true,
    })
    const rows = await tx.analysisResult.findMany({
      where: {
        OR: stored.map((input) => ({
          subjectKind: input.subjectKind,
          subjectId: input.subjectId,
          windowDays: input.windowDays,
          methodologyVersion: input.methodologyVersion,
          inputDigest: input.inputDigest,
        })),
      },
      select: {
        id: true,
        subjectKind: true,
        subjectId: true,
        windowDays: true,
        methodologyVersion: true,
        inputDigest: true,
      },
    })
    const byInput = new Map(rows.map((row) => [analysisInputKey(row), row]))
    const validityReasonData: Prisma.AnalysisValidityReasonCreateManyInput[] = []
    const mimicaiServiceLatencyData: Prisma.MimicaiServiceLatencyAnalysisCreateManyInput[] = []
    const gatewayEmptyLatencyData: Prisma.GatewayEmptyLatencyAnalysisCreateManyInput[] = []
    const gatewayPayloadLatencyData: Prisma.GatewayPayloadLatencyAnalysisCreateManyInput[] = []
    const gatewayLatencyData: Prisma.GatewayLatencyAnalysisCreateManyInput[] = []
    const gatewayDurationData: Prisma.GatewayDurationAnalysisCreateManyInput[] = []
    const generationSpeedLossData: Prisma.GenerationSpeedLossAnalysisCreateManyInput[] = []
    const throughputSpeedLossData: Prisma.ThroughputSpeedLossAnalysisCreateManyInput[] = []

    for (const input of stored) {
      const analysisResult = byInput.get(analysisInputKey(input))
      if (analysisResult === undefined) {
        throw new Error(`Analysis result was not persisted for ${input.subjectKind}:${input.subjectId}`)
      }
      for (const [sequence, reason] of input.validityReasons.entries()) {
        validityReasonData.push({
          analysisResultId: analysisResult.id,
          sequence,
          code: reason.code,
          severity: issueSeverityOf(reason.severity),
          message: reason.message,
        })
      }
      if (input.mimicaiServiceLatency !== null) {
        const latency = input.mimicaiServiceLatency
        mimicaiServiceLatencyData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: latency.estimateMilliseconds,
          lowerMilliseconds: latency.lowerMilliseconds,
          upperMilliseconds: latency.upperMilliseconds,
          standardErrorMilliseconds: latency.standardErrorMilliseconds,
          confidenceLevel: latency.confidenceLevel,
          sampleSize: latency.sampleSize,
          degreesOfFreedom: latency.degreesOfFreedom,
        })
      }
      if (input.gatewayEmptyLatency !== null) {
        const latency = input.gatewayEmptyLatency
        gatewayEmptyLatencyData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: latency.estimateMilliseconds,
          lowerMilliseconds: latency.lowerMilliseconds,
          upperMilliseconds: latency.upperMilliseconds,
          standardErrorMilliseconds: latency.standardErrorMilliseconds,
          confidenceLevel: latency.confidenceLevel,
          sampleSize: latency.sampleSize,
          degreesOfFreedom: latency.degreesOfFreedom,
        })
      }
      if (input.gatewayPayloadLatency !== null) {
        const latency = input.gatewayPayloadLatency
        gatewayPayloadLatencyData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: latency.estimateMilliseconds,
          lowerMilliseconds: latency.lowerMilliseconds,
          upperMilliseconds: latency.upperMilliseconds,
          standardErrorMilliseconds: latency.standardErrorMilliseconds,
          confidenceLevel: latency.confidenceLevel,
          sampleSize: latency.sampleSize,
          degreesOfFreedom: latency.degreesOfFreedom,
        })
      }
      if (input.gatewayLatency !== null) {
        const latency = input.gatewayLatency
        gatewayLatencyData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: latency.estimateMilliseconds,
          lowerMilliseconds: latency.lowerMilliseconds,
          upperMilliseconds: latency.upperMilliseconds,
          standardErrorMilliseconds: latency.standardErrorMilliseconds,
          confidenceLevel: latency.confidenceLevel,
          sampleSize: latency.sampleSize,
          degreesOfFreedom: latency.degreesOfFreedom,
        })
      }
      if (input.gatewayDuration !== null) {
        const duration = input.gatewayDuration
        gatewayDurationData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: duration.estimateMilliseconds,
          lowerMilliseconds: duration.lowerMilliseconds,
          upperMilliseconds: duration.upperMilliseconds,
          standardErrorMilliseconds: duration.standardErrorMilliseconds,
          confidenceLevel: duration.confidenceLevel,
          sampleSize: duration.sampleSize,
          degreesOfFreedom: duration.degreesOfFreedom,
        })
      }
      if (input.generationSpeedLoss !== null) {
        const loss = input.generationSpeedLoss
        generationSpeedLossData.push({
          analysisResultId: analysisResult.id,
          estimateRatio: loss.estimate,
          lowerRatio: loss.lower,
          upperRatio: loss.upper,
          standardErrorRatio: loss.standardError,
          confidenceLevel: loss.confidenceLevel,
          sampleSize: loss.sampleSize,
          degreesOfFreedom: loss.degreesOfFreedom,
        })
      }
      if (input.throughputSpeedLoss !== null) {
        const loss = input.throughputSpeedLoss
        throughputSpeedLossData.push({
          analysisResultId: analysisResult.id,
          estimateRatio: loss.estimate,
          lowerRatio: loss.lower,
          upperRatio: loss.upper,
          standardErrorRatio: loss.standardError,
          confidenceLevel: loss.confidenceLevel,
          sampleSize: loss.sampleSize,
          degreesOfFreedom: loss.degreesOfFreedom,
        })
      }
    }

    if (validityReasonData.length > 0) {
      await tx.analysisValidityReason.createMany({
        data: validityReasonData,
        skipDuplicates: true,
      })
    }
    if (gatewayLatencyData.length > 0) {
      await tx.gatewayLatencyAnalysis.createMany({
        data: gatewayLatencyData,
        skipDuplicates: true,
      })
    }
    if (gatewayDurationData.length > 0) {
      await tx.gatewayDurationAnalysis.createMany({
        data: gatewayDurationData,
        skipDuplicates: true,
      })
    }
    if (mimicaiServiceLatencyData.length > 0) {
      await tx.mimicaiServiceLatencyAnalysis.createMany({
        data: mimicaiServiceLatencyData,
        skipDuplicates: true,
      })
    }
    if (gatewayEmptyLatencyData.length > 0) {
      await tx.gatewayEmptyLatencyAnalysis.createMany({
        data: gatewayEmptyLatencyData,
        skipDuplicates: true,
      })
    }
    if (gatewayPayloadLatencyData.length > 0) {
      await tx.gatewayPayloadLatencyAnalysis.createMany({
        data: gatewayPayloadLatencyData,
        skipDuplicates: true,
      })
    }
    if (generationSpeedLossData.length > 0) {
      await tx.generationSpeedLossAnalysis.createMany({
        data: generationSpeedLossData,
        skipDuplicates: true,
      })
    }
    if (throughputSpeedLossData.length > 0) {
      await tx.throughputSpeedLossAnalysis.createMany({
        data: throughputSpeedLossData,
        skipDuplicates: true,
      })
    }
  })
}

async function persistAnalysisResults(db: Database, stored: readonly StoredAnalysisInput[]): Promise<void> {
  for (let offset = 0; offset < stored.length; offset += ANALYSIS_WRITE_CHUNK_SIZE) {
    await persistAnalysisResultChunk(
      db,
      stored.slice(offset, offset + ANALYSIS_WRITE_CHUNK_SIZE),
    )
  }
}

function runAnalysisSnapshotDigest(snapshot: RunAnalysisSnapshot): string {
  return digestOf({
    units: [...snapshot.units]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((unit) => ({ id: unit.id, key: unit.key })),
    rows: analysisDigestRows(analysisRowsOf(snapshot.facts)),
    instrumentSamples: instrumentDigestRows(snapshot.instrumentRows.map(instrumentFactsOf)),
  })
}

async function computeAndPersistRunAnalysis(db: Database, runId: string, snapshot: RunAnalysisSnapshot): Promise<ObservationAnalysis> {
  const { facts, units, instrumentRows } = snapshot
  const rows = analysisRowsOf(facts)
  const instrumentSamples = instrumentRows.map(instrumentFactsOf)
  const analysis = analyzeObservations(rows, { instrumentSamples })
  const unitIds = new Map(units.map((unit) => [unit.key, unit.id]))
  const stored: StoredAnalysisInput[] = []

  for (const unit of analysis.units) {
    const formalUnitRows = rows.filter((row) => (
      row.kind === 'formal' && rowUnitKey(row) === unit.key
    ))
    const comparisonGroupIds = new Set(
      formalUnitRows.flatMap((row) => (
        row.comparisonGroupId === null ? [] : [row.comparisonGroupId]
      )),
    )
    const linkedProbeRows = rows.filter((row) => (
      row.kind === 'probe'
      && row.comparisonGroupId !== null
      && comparisonGroupIds.has(row.comparisonGroupId)
    ))
    const unitRows = [...new Map(
      [...formalUnitRows, ...linkedProbeRows].map((row) => [row.id, row] as const),
    ).values()]
    const unitSamples = instrumentSamplesForScope(instrumentSamples, {
      unitKey: unit.key,
      comparisonGroupIds: [...new Set(unitRows.flatMap((row) => (
        row.comparisonGroupId === null ? [] : [row.comparisonGroupId]
      )))],
      stage: unit.context?.stage ?? null,
      concurrency: unit.context?.concurrency ?? null,
      connectionMode: unit.context?.connectionMode ?? null,
    })
    const unitId = unitIds.get(unit.key)
    if (unitId === undefined) continue
    stored.push(resultInput({
      subjectKind: 'Unit',
      subjectId: unitId,
      runId,
      unitId,
      monitorId: null,
      windowDays: 0,
      windowStart: null,
      windowEnd: null,
      inputDigest: inputDigestOf(
        'Unit',
        unitId,
        unit.result.methodologyVersion,
        unitRows,
        unitSamples,
      ),
    }, unit.result))
  }

  stored.push(aggregateInput({
    subjectKind: 'Run',
    subjectId: runId,
    runId,
    unitId: null,
    monitorId: null,
    windowDays: 0,
    windowStart: null,
    windowEnd: null,
    inputDigest: inputDigestOf(
      'Run',
      runId,
      analysis.units[0]?.result.methodologyVersion ?? DEFAULT_METHODOLOGY_VERSION,
      rows,
      instrumentSamples,
    ),
  }, analysis))

  await persistAnalysisResults(db, stored)
  return analysis
}

export async function loadRunObservationFacts(db: Database, runId: string): Promise<ObservationFactRow[]> {
  return loadObservationDetails(db, {
    runId,
    phase: { in: ['Probe', 'Formal'] },
  })
}

export async function refreshRunAnalysisFromFacts(db: Database, runId: string, facts: readonly ObservationFactRow[]): Promise<ObservationAnalysis> {
  const [units, instrumentRows] = await Promise.all([
    db.experimentUnit.findMany({
      where: { runId },
      select: { id: true, key: true },
    }),
    db.instrumentSample.findMany({
      where: { runId },
    }),
  ])
  const snapshot: RunAnalysisSnapshot = { facts, units, instrumentRows }
  const snapshotDigest = runAnalysisSnapshotDigest(snapshot)
  let inFlight = runAnalysisInFlight.get(db)
  if (inFlight === undefined) {
    inFlight = new Map()
    runAnalysisInFlight.set(db, inFlight)
  }
  const existing = inFlight.get(runId)
  if (existing?.snapshotDigest === snapshotDigest) return existing.promise

  const tracked = computeAndPersistRunAnalysis(db, runId, snapshot).finally(() => {
    if (inFlight.get(runId)?.promise === tracked) inFlight.delete(runId)
  })
  inFlight.set(runId, { snapshotDigest, promise: tracked })
  return tracked
}

export async function refreshRunAnalysis(db: Database, runId: string): Promise<ObservationAnalysis> {
  const facts = await loadRunObservationFacts(db, runId)
  return refreshRunAnalysisFromFacts(db, runId, facts)
}
