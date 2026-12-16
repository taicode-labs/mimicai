import {
  analyzeObservations,
  type AttributedObservation,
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
import { digestJson as digestOf } from '@modules/simulation'
import type {
  AnalysisSubjectKind,
  AnalysisValidity,
  IssueSeverity,
  Prisma,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { issuesOf } from './facts'
import { observationDetailsInclude } from './view'

const DEFAULT_METHODOLOGY_VERSION = 'mimicai-attribution-v1'

const observationFactInclude = {
  ...observationDetailsInclude,
  unit: { select: { phase: true } },
} as const satisfies Prisma.ObservationInclude

export type ObservationFactRow = Prisma.ObservationGetPayload<{
  include: typeof observationFactInclude
}>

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
  readonly gatewayLatency: DurationEstimate | null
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
    protocol: row.plan.protocol,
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
    succeeded: row.succeeded,
    protocol: row.protocol,
    streaming: row.streaming,
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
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
      succeeded: row.succeeded,
      protocol: row.protocol,
      streaming: row.streaming,
      latencyMilliseconds: row.latencyMilliseconds,
      totalDurationMilliseconds: row.totalDurationMilliseconds,
      generationSpeed: row.generationSpeed,
      throughputSpeed: row.throughputSpeed,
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
    gatewayLatency: result.gatewayLatency,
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
  const latency = primary?.gatewayLatency ?? null
  const generation = primary?.generationSpeedLoss ?? null
  const throughput = primary?.throughputSpeedLoss ?? null
  const methodologyVersion = summary.methodologyVersion ?? DEFAULT_METHODOLOGY_VERSION
  return {
    ...subject,
    methodologyVersion,
    validity: validityOf(conclusion.validity),
    validityReasons: [...conclusion.validityReasons],
    gatewayLatency: latency,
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

async function persistAnalysisResults(db: Database, stored: readonly StoredAnalysisInput[]): Promise<void> {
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
    const gatewayLatencyData: Prisma.GatewayLatencyAnalysisCreateManyInput[] = []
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
      if (input.gatewayLatency !== null) {
        const latency = input.gatewayLatency
        gatewayLatencyData.push({
          analysisResultId: analysisResult.id,
          estimateMilliseconds: latency.estimateMilliseconds,
          lowerMilliseconds: latency.lowerMilliseconds,
          upperMilliseconds: latency.upperMilliseconds,
          standardErrorMilliseconds: latency.standardErrorMilliseconds,
          confidenceLevel: latency.confidenceLevel,
          formalSampleSize: latency.sampleSize,
          baselineSampleSize: latency.baselineSampleSize,
          baselineMeanMilliseconds: latency.baselineMeanMilliseconds,
          baselineDispersionMilliseconds: latency.baselineDispersionMilliseconds,
          degreesOfFreedom: latency.degreesOfFreedom,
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

export async function refreshRunAnalysis(db: Database, runId: string): Promise<ObservationAnalysis> {
  const [facts, units, instrumentRows] = await Promise.all([
    db.observation.findMany({
      where: {
        runId,
        phase: { in: ['Baseline', 'Formal'] },
      },
      include: observationFactInclude,
    }),
    db.experimentUnit.findMany({
      where: { runId },
      select: { id: true, key: true },
    }),
    db.instrumentSample.findMany({
      where: { runId },
    }),
  ])
  const rows = analysisRowsOf(facts)
  const instrumentSamples = instrumentRows.map(instrumentFactsOf)
  const analysis = analyzeObservations(rows, { instrumentSamples })
  const unitIds = new Map(units.map((unit) => [unit.key, unit.id]))
  const stored: StoredAnalysisInput[] = []

  for (const unit of analysis.units) {
    const unitRows = rows.filter((row) => rowUnitKey(row) === unit.key)
    const unitSamples = instrumentSamplesForScope(instrumentSamples, {
      unitKey: unit.key,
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

export async function refreshMonitorAnalysis(db: Database, monitorId: string, windowDays: number, windowStart: Date, windowEnd: Date): Promise<ObservationAnalysis> {
  const [facts, instrumentRows] = await Promise.all([
    db.observation.findMany({
      where: {
        monitorId,
        phase: { in: ['Baseline', 'Monitor'] },
        startedTime: { gte: windowStart, lte: windowEnd },
      },
      include: observationFactInclude,
    }),
    db.instrumentSample.findMany({
      where: {
        monitorId,
        recordedTime: { gte: windowStart, lte: windowEnd },
      },
    }),
  ])
  const rows = analysisRowsOf(facts)
  const instrumentSamples = instrumentRows.map(instrumentFactsOf)
  const analysis = analyzeObservations(rows, { instrumentSamples })
  const methodologyVersion = analysis.units[0]?.result.methodologyVersion
    ?? DEFAULT_METHODOLOGY_VERSION
  const subject = {
    subjectKind: 'MonitorWindow' as const,
    subjectId: monitorId,
    runId: null,
    unitId: null,
    monitorId,
    windowDays,
    windowStart,
    windowEnd,
    inputDigest: inputDigestOf(
      'MonitorWindow',
      monitorId,
      methodologyVersion,
      rows,
      instrumentSamples,
    ),
  }
  const stored = aggregateInput(subject, analysis)

  await persistAnalysisResults(db, [stored])
  return analysis
}
