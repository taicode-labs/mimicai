import {
  analysisValidityOf,
  analyzeObservations,
  type AttributedObservation,
  experimentUnitKey,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationAttributionUnit,
  type ObservationContextFact,
  type ObservationPlanFact,
  type ObservationPlanTiming,
} from '@modules/measurement'
import { digestJson as digestOf } from '@modules/simulation'
import type {
  AnalysisSubjectKind,
  AnalysisValidity,
  ExperimentUnitPhase,
  ObservationPhase,
  Prisma,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { issuesOf } from './facts'

const DEFAULT_METHODOLOGY_VERSION = 'mimicai-attribution-v1'

export interface ObservationFactRow {
  readonly id: string
  readonly phase: ObservationPhase
  readonly unit: { readonly phase: ExperimentUnitPhase } | null
  readonly monitorId: string | null
  readonly batchId: string
  readonly stage: string
  readonly concurrency: number | null
  readonly connectionMode: string
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestShapeDigest: string
  readonly requestDigest: string
  readonly planProtocol: string | null
  readonly planStreaming: boolean | null
  readonly planAssociationValid: boolean | null
  readonly planTiming: Prisma.JsonValue | null
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly totalDurationMs: number
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly issues: Prisma.JsonValue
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
  readonly validityReasons: Prisma.InputJsonValue
  readonly gatewayLatencyMs: number | null
  readonly gatewayLatencyLowerMs: number | null
  readonly gatewayLatencyUpperMs: number | null
  readonly gatewayLatencyStandardErrorMs: number | null
  readonly gatewayLatencyConfidenceLevel: number | null
  readonly formalSampleSize: number | null
  readonly baselineSampleSize: number | null
  readonly baselineMeanMs: number | null
  readonly baselineDispersionMs: number | null
  readonly generationSpeedLoss: number | null
  readonly generationSpeedLossLower: number | null
  readonly generationSpeedLossUpper: number | null
  readonly throughputSpeedLoss: number | null
  readonly throughputSpeedLossLower: number | null
  readonly throughputSpeedLossUpper: number | null
  readonly counts: Prisma.InputJsonValue
  readonly result: Prisma.InputJsonValue
  readonly computedAt: Date
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function nonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function nullableNonNegative(value: unknown): number | null | undefined {
  if (value === null) return null
  return nonNegative(value) ?? undefined
}

function parsePlanTiming(value: Prisma.JsonValue | null): ObservationPlanTiming | null {
  const timing = record(value)
  if (timing === null) return null
  const latencyMs = nonNegative(timing.latencyMs)
  const generationSpeed = timing.generationSpeed
  const generationDurationMs = nonNegative(timing.generationDurationMs)
  const totalDurationMs = nonNegative(timing.totalDurationMs)
  const inputUnits = nullableNonNegative(timing.inputUnits)
  const outputUnits = nonNegative(timing.outputUnits)
  if (
    latencyMs === null
    || typeof generationSpeed !== 'number'
    || !Number.isFinite(generationSpeed)
    || generationSpeed <= 0
    || generationDurationMs === null
    || totalDurationMs === null
    || inputUnits === undefined
    || outputUnits === null
    || !Number.isInteger(inputUnits)
    || !Number.isInteger(outputUnits)
  ) {
    return null
  }
  return {
    latencyMs,
    generationSpeed,
    generationDurationMs,
    totalDurationMs,
    inputUnits,
    outputUnits,
  }
}

function planOf(row: ObservationFactRow): ObservationPlanFact | null {
  const timing = parsePlanTiming(row.planTiming)
  if (
    timing === null
    || row.planProtocol === null
    || row.planStreaming === null
    || row.planAssociationValid === null
  ) {
    return null
  }
  return {
    protocol: row.planProtocol,
    streaming: row.planStreaming,
    associationValid: row.planAssociationValid,
    timing,
  }
}

function contextOf(row: ObservationFactRow): ObservationContextFact | null {
  let phase: ObservationContextFact['phase']
  if (row.phase === 'Monitor' || (row.phase === 'Baseline' && row.monitorId !== null)) {
    phase = 'monitor'
  } else if (row.unit !== null) {
    phase = row.unit.phase === 'Warmup' ? 'warmup' : 'formal'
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
    requestShapeDigest: row.requestShapeDigest,
    requestDigest: row.requestDigest,
  }
}

export function observationAnalysisRow(row: ObservationFactRow): ObservationAnalysisRow | null {
  if (row.phase === 'Warmup') return null
  return {
    id: row.id,
    kind: row.phase === 'Baseline' ? 'baseline' : 'formal',
    ok: row.ok,
    protocol: row.protocol,
    streaming: row.streaming,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalDurationMs,
    generationSpeed: row.generationSpeed,
    throughputSpeed: row.throughputSpeed,
    inputUnits: row.inputUnits,
    outputUnits: row.outputUnits,
    context: contextOf(row),
    plan: planOf(row),
    issues: issuesOf(row.issues),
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
      ok: row.ok,
      protocol: row.protocol,
      streaming: row.streaming,
      latencyMs: row.latencyMs,
      totalDurationMs: row.totalDurationMs,
      generationSpeed: row.generationSpeed,
      throughputSpeed: row.throughputSpeed,
      inputUnits: row.inputUnits,
      outputUnits: row.outputUnits,
      context: row.context,
      plan: row.plan,
      issues: row.issues,
    }))
}

function inputDigestOf(subjectKind: AnalysisSubjectKind, subjectId: string, methodologyVersion: string, rows: readonly ObservationAnalysisRow[]): string {
  return digestOf({
    schemaVersion: 1,
    subjectKind,
    subjectId,
    methodologyVersion,
    rows: analysisDigestRows(rows),
  })
}

function validityOf(value: AttributedObservation['validity']): AnalysisValidity {
  if (value === 'valid') return 'Valid'
  if (value === 'degraded') return 'Degraded'
  return 'Invalid'
}

function aggregateValidity(analysis: ObservationAnalysis, formalIds: readonly string[]): AnalysisValidity {
  return validityOf(analysisValidityOf(analysis, formalIds))
}

function resultInput(subject: AnalysisSubject, result: AttributionResultInput): StoredAnalysisInput {
  const latency = result.gatewayLatency
  const generation = result.speedLoss.generation
  const throughput = result.speedLoss.throughput
  return {
    ...subject,
    methodologyVersion: result.methodologyVersion,
    validity: validityOf(result.validity),
    validityReasons: [...result.validityReasons] as unknown as Prisma.InputJsonValue,
    gatewayLatencyMs: latency?.estimateMs ?? null,
    gatewayLatencyLowerMs: latency?.lowerMs ?? null,
    gatewayLatencyUpperMs: latency?.upperMs ?? null,
    gatewayLatencyStandardErrorMs: latency?.standardErrorMs ?? null,
    gatewayLatencyConfidenceLevel: latency?.confidenceLevel ?? null,
    formalSampleSize: latency?.sampleSize ?? result.counts.formalUsable,
    baselineSampleSize: latency?.baselineSampleSize ?? result.counts.baselineUsable,
    baselineMeanMs: latency?.baselineMeanMs ?? null,
    baselineDispersionMs: latency?.baselineDispersionMs ?? null,
    generationSpeedLoss: generation?.estimate ?? null,
    generationSpeedLossLower: generation?.lower ?? null,
    generationSpeedLossUpper: generation?.upper ?? null,
    throughputSpeedLoss: throughput?.estimate ?? null,
    throughputSpeedLossLower: throughput?.lower ?? null,
    throughputSpeedLossUpper: throughput?.upper ?? null,
    counts: { ...result.counts } as unknown as Prisma.InputJsonValue,
    result: result as unknown as Prisma.InputJsonValue,
    computedAt: new Date(result.computedAt),
  }
}

type AttributionResultInput = ObservationAttributionUnit['result']

function aggregateInput(subject: AnalysisSubject, analysis: ObservationAnalysis, rows: readonly ObservationAnalysisRow[]): StoredAnalysisInput {
  const methodologyVersion = analysis.units[0]?.result.methodologyVersion ?? DEFAULT_METHODOLOGY_VERSION
  const validity = aggregateValidity(
    analysis,
    rows.filter((row) => row.kind === 'formal').map((row) => row.id),
  )
  return {
    ...subject,
    methodologyVersion,
    validity,
    validityReasons: analysis.units.flatMap((unit) => unit.result.validityReasons) as unknown as Prisma.InputJsonValue,
    gatewayLatencyMs: null,
    gatewayLatencyLowerMs: null,
    gatewayLatencyUpperMs: null,
    gatewayLatencyStandardErrorMs: null,
    gatewayLatencyConfidenceLevel: null,
    formalSampleSize: rows.filter((row) => row.kind === 'formal').length,
    baselineSampleSize: rows.filter((row) => row.kind === 'baseline').length,
    baselineMeanMs: null,
    baselineDispersionMs: null,
    generationSpeedLoss: null,
    generationSpeedLossLower: null,
    generationSpeedLossUpper: null,
    throughputSpeedLoss: null,
    throughputSpeedLossLower: null,
    throughputSpeedLossUpper: null,
    counts: {
      formalTotal: rows.filter((row) => row.kind === 'formal').length,
      baselineTotal: rows.filter((row) => row.kind === 'baseline').length,
      units: analysis.units.length,
    } as unknown as Prisma.InputJsonValue,
    result: {
      units: analysis.units.map((unit) => ({
        key: unit.key,
        context: unit.context,
        result: unit.result,
      })),
    } as unknown as Prisma.InputJsonValue,
    computedAt: new Date(),
  }
}

const observationFactInclude = {
  unit: { select: { phase: true } },
} as const

function analysisRowsOf(
  facts: readonly ObservationFactRow[],
): ObservationAnalysisRow[] {
  return facts
    .map(observationAnalysisRow)
    .filter((row): row is ObservationAnalysisRow => row !== null)
}

export async function refreshRunAnalysis(db: Database, runId: string): Promise<ObservationAnalysis> {
  const facts = await db.observation.findMany({
    where: {
      runId,
      phase: { in: ['Baseline', 'Formal'] },
    },
    include: observationFactInclude,
  })
  const rows = analysisRowsOf(facts)
  const analysis = analyzeObservations(rows)
  const units = await db.experimentUnit.findMany({
    where: { runId },
    select: { id: true, key: true },
  })
  const unitIds = new Map(units.map((unit) => [unit.key, unit.id]))
  const stored: StoredAnalysisInput[] = []

  for (const unit of analysis.units) {
    const unitRows = rows.filter((row) => rowUnitKey(row) === unit.key)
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
      inputDigest: inputDigestOf('Unit', unitId, unit.result.methodologyVersion, unitRows),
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
    ),
  }, analysis, rows))

  await db.analysisResult.createMany({
    data: stored,
    skipDuplicates: true,
  })
  return analysis
}

export async function refreshMonitorAnalysis(db: Database, monitorId: string, windowDays: number, windowStart: Date, windowEnd: Date): Promise<ObservationAnalysis> {
  const facts = await db.observation.findMany({
    where: {
      monitorId,
      phase: { in: ['Baseline', 'Monitor'] },
      startedTime: { gte: windowStart, lte: windowEnd },
    },
    include: observationFactInclude,
  })
  const rows = analysisRowsOf(facts)
  const analysis = analyzeObservations(rows)
  const methodologyVersion = analysis.units[0]?.result.methodologyVersion
    ?? DEFAULT_METHODOLOGY_VERSION
  const single = analysis.units.length === 1 ? analysis.units[0] : undefined
  const subject = {
    subjectKind: 'MonitorWindow' as const,
    subjectId: monitorId,
    runId: null,
    unitId: null,
    monitorId,
    windowDays,
    windowStart,
    windowEnd,
    inputDigest: inputDigestOf('MonitorWindow', monitorId, methodologyVersion, rows),
  }
  const stored = single === undefined
    ? aggregateInput(subject, analysis, rows)
    : resultInput(subject, single.result)

  await db.analysisResult.createMany({
    data: [stored],
    skipDuplicates: true,
  })
  return analysis
}
