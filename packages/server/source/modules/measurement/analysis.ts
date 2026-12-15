import { digestJson } from '@modules/simulation'

import { attributeMeasurement } from './attribution'
import type {
  AttributionResult,
  BaselineObservation,
  FormalObservation,
  MeasurementIssue,
  MeasurementValidity,
  SpeedMetric,
  ValidityReason,
} from './types'

const OBSERVATION_PHASES = new Set(['warmup', 'formal', 'monitor'])

export interface StoredObservationContext {
  readonly phase: 'warmup' | 'formal' | 'monitor'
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
}

export interface ExperimentUnitContext {
  readonly phase: 'warmup' | 'formal' | 'monitor'
  readonly stage: string
  readonly concurrency: number | null
  readonly connectionMode: string
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestShapeDigest: string
}

export interface StoredSimulationTiming {
  readonly latencyMs: number
  readonly generationSpeed: number
  readonly generationDurationMs: number
  readonly totalDurationMs: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface StoredSimulationPlan {
  readonly protocol: string
  readonly streaming: boolean
  readonly associationValid: boolean
  readonly timing: StoredSimulationTiming
}

export interface ObservationAnalysisRow {
  readonly id: string
  readonly kind: 'baseline' | 'formal'
  readonly ok: boolean
  readonly protocol: string | null
  readonly streaming: boolean
  readonly latencyMs: number | null
  readonly totalDurationMs: number
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly details: unknown
}

export interface AttributedObservation {
  readonly unitKey: string
  readonly plannedLatencyMs: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly baselineMeanMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly planAssociationValid: boolean
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string
}

export interface ObservationAttributionUnit {
  readonly key: string
  readonly context: ExperimentUnitContext | null
  readonly result: AttributionResult
}

export interface ObservationAnalysis {
  readonly units: readonly ObservationAttributionUnit[]
  readonly observations: ReadonlyMap<string, AttributedObservation>
}

interface ParsedObservationDetails {
  readonly context: StoredObservationContext | null
  readonly plan: StoredSimulationPlan | null
  readonly issues: readonly MeasurementIssue[]
}

interface PreparedFormalObservation {
  readonly row: ObservationAnalysisRow
  readonly input: FormalObservation
  readonly plannedLatencyMs: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly planAssociationValid: boolean
}

interface AnalysisGroup {
  readonly key: string
  readonly context: ExperimentUnitContext | null
  readonly baselineRows: ObservationAnalysisRow[]
  readonly formalRows: ObservationAnalysisRow[]
}

interface AnalyzeObservationsOptions {
  readonly computedAt?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nullableFiniteNumber(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return undefined
}

function parseIssue(value: unknown): MeasurementIssue | null {
  if (!isRecord(value)) return null
  if (typeof value.code !== 'string' || value.code.trim() === '') return null
  if (value.severity !== 'warning' && value.severity !== 'error') return null
  return {
    code: value.code,
    severity: value.severity,
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
  }
}

function parseObservationContext(value: unknown): StoredObservationContext | null {
  if (!isRecord(value)) return null
  if (
    typeof value.phase !== 'string'
    || !OBSERVATION_PHASES.has(value.phase)
    || typeof value.batchId !== 'string'
    || typeof value.stage !== 'string'
    || (value.concurrency !== null && finiteNumber(value.concurrency) === null)
    || typeof value.connectionMode !== 'string'
    || typeof value.protocol !== 'string'
    || typeof value.method !== 'string'
    || typeof value.path !== 'string'
    || typeof value.streaming !== 'boolean'
    || typeof value.requestShapeDigest !== 'string'
    || typeof value.requestDigest !== 'string'
  ) {
    return null
  }
  return {
    phase: value.phase as StoredObservationContext['phase'],
    batchId: value.batchId,
    stage: value.stage,
    concurrency: value.concurrency === null ? null : finiteNumber(value.concurrency),
    connectionMode: value.connectionMode,
    protocol: value.protocol,
    method: value.method,
    path: value.path,
    streaming: value.streaming,
    requestShapeDigest: value.requestShapeDigest,
    requestDigest: value.requestDigest,
  }
}

function parseSimulationTiming(value: unknown): StoredSimulationTiming | null {
  if (!isRecord(value)) return null
  const latencyMs = finiteNumber(value.latencyMs)
  const generationSpeed = finiteNumber(value.generationSpeed)
  const generationDurationMs = finiteNumber(value.generationDurationMs)
  const totalDurationMs = finiteNumber(value.totalDurationMs)
  const outputUnits = finiteNumber(value.outputUnits)
  const inputUnits = nullableFiniteNumber(value.inputUnits)
  if (
    latencyMs === null
    || generationSpeed === null
    || generationDurationMs === null
    || totalDurationMs === null
    || outputUnits === null
    || inputUnits === undefined
    || latencyMs < 0
    || generationSpeed <= 0
    || generationDurationMs < 0
    || totalDurationMs < 0
    || outputUnits < 0
    || (inputUnits !== null && inputUnits < 0)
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

function parseSimulationPlan(value: unknown): StoredSimulationPlan | null {
  if (!isRecord(value)) return null
  const timing = parseSimulationTiming(value.timing)
  if (
    timing === null
    || typeof value.protocol !== 'string'
    || typeof value.streaming !== 'boolean'
    || typeof value.associationValid !== 'boolean'
  ) {
    return null
  }
  return {
    protocol: value.protocol,
    streaming: value.streaming,
    associationValid: value.associationValid,
    timing,
  }
}

function parseObservationDetails(value: unknown): ParsedObservationDetails {
  if (!isRecord(value)) {
    return {
      context: null,
      plan: null,
      issues: [],
    }
  }
  const issues = Array.isArray(value.issues)
    ? value.issues.map(parseIssue).filter((issue): issue is MeasurementIssue => issue !== null)
    : []
  return {
    context: parseObservationContext(value.observationContext),
    plan: parseSimulationPlan(value.plan),
    issues,
  }
}

function contextOf(context: StoredObservationContext): ExperimentUnitContext {
  return {
    phase: context.phase,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestShapeDigest: context.requestShapeDigest,
  }
}

function unitKeyOf(row: ObservationAnalysisRow, context: StoredObservationContext | null): string {
  if (context === null) return `unscoped:${row.kind}:${row.id}`
  return `unit:${digestJson(contextOf(context))}`
}

function issue(code: string, message: string): MeasurementIssue {
  return { code, severity: 'error', message }
}

function plannedThroughput(plan: StoredSimulationPlan): number | null {
  if (
    !plan.streaming
    || plan.timing.inputUnits === null
    || plan.timing.generationDurationMs <= 0
    || plan.timing.outputUnits <= 0
  ) {
    return null
  }
  return (plan.timing.inputUnits + plan.timing.outputUnits)
    / (plan.timing.generationDurationMs / 1000)
}

function prepareFormalObservation(row: ObservationAnalysisRow, details: ParsedObservationDetails): PreparedFormalObservation {
  const plan = details.plan
  const issues: MeasurementIssue[] = [...details.issues]
  let validPlan = plan !== null && plan.associationValid

  if (plan !== null && details.context !== null) {
    if (
      plan.protocol !== details.context.protocol
      || plan.streaming !== details.context.streaming
      || row.streaming !== details.context.streaming
    ) {
      validPlan = false
      issues.push(issue(
        'PLAN_CONTEXT_MISMATCH',
        '不可变模拟计划的协议或流式方式与观测上下文不一致',
      ))
    }
  }
  if (plan !== null && row.protocol !== null && plan.protocol !== row.protocol) {
    validPlan = false
    issues.push(issue(
      'PLAN_PROTOCOL_MISMATCH',
      '不可变模拟计划的协议与请求观测不一致',
    ))
  }

  const plannedLatencyMs = plan === null
    ? null
    : plan.streaming
      ? plan.timing.latencyMs
      : plan.timing.totalDurationMs
  const plannedGenerationSpeed = plan !== null && plan.streaming
    && plan.timing.generationDurationMs > 0
    && plan.timing.outputUnits > 0
    ? plan.timing.generationSpeed
    : null
  const plannedThroughputSpeed = plan === null ? null : plannedThroughput(plan)

  return {
    row,
    input: {
      id: row.id,
      ok: row.ok,
      validPlan,
      observedLatencyMs: row.ok ? row.latencyMs : null,
      plannedLatencyMs: validPlan ? plannedLatencyMs : null,
      observedGenerationSpeed: row.streaming ? row.generationSpeed : null,
      plannedGenerationSpeed: validPlan ? plannedGenerationSpeed : null,
      observedThroughputSpeed: row.streaming ? row.throughputSpeed : null,
      plannedThroughputSpeed: validPlan ? plannedThroughputSpeed : null,
      issues,
    },
    plannedLatencyMs,
    plannedGenerationSpeed,
    plannedThroughputSpeed,
    planAssociationValid: validPlan,
  }
}

function speedLoss(observed: number | null, planned: number | null): number | null {
  if (
    observed === null
    || planned === null
    || !Number.isFinite(observed)
    || !Number.isFinite(planned)
    || observed <= 0
    || planned <= 0
  ) {
    return null
  }
  return 1 - observed / planned
}

/**
 * 按稳定实验上下文拆分原始观测并生成带符号归因。
 *
 * `batchId` 只标识单次采样批次，不进入实验单元键；并发、阶段、连接模式、
 * 协议路径和请求形状变化才会形成独立单元，避免把不可比样本混在一起。
 */
export function analyzeObservations(rows: readonly ObservationAnalysisRow[], options: AnalyzeObservationsOptions = {}): ObservationAnalysis {
  const groups = new Map<string, AnalysisGroup>()
  const parsed = new Map<string, ParsedObservationDetails>()

  for (const row of rows) {
    const details = parseObservationDetails(row.details)
    parsed.set(row.id, details)
    const key = unitKeyOf(row, details.context)
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        key,
        context: details.context === null ? null : contextOf(details.context),
        baselineRows: [],
        formalRows: [],
      }
      groups.set(key, group)
    }
    if (row.kind === 'baseline') group.baselineRows.push(row)
    else group.formalRows.push(row)
  }

  const units: ObservationAttributionUnit[] = []
  const observations = new Map<string, AttributedObservation>()

  for (const group of groups.values()) {
    if (group.formalRows.length === 0) continue

    const preparedFormal = group.formalRows.map((row) => (
      prepareFormalObservation(row, parsed.get(row.id) ?? {
        context: null,
        plan: null,
        issues: [],
      })
    ))
    const baseline: BaselineObservation[] = group.baselineRows.map((row) => {
      const details = parsed.get(row.id)
      return {
        id: row.id,
        ok: row.ok,
        totalDurationMs: Number.isFinite(row.totalDurationMs) ? row.totalDurationMs : null,
        contextMatches: details?.context !== null && details?.context !== undefined,
        issues: details?.issues ?? [],
      }
    })
    const requiredSpeedMetrics: SpeedMetric[] = []
    if (preparedFormal.some((item) => item.input.validPlan && item.plannedGenerationSpeed !== null)) {
      requiredSpeedMetrics.push('generation')
    }
    if (preparedFormal.some((item) => item.input.validPlan && item.plannedThroughputSpeed !== null)) {
      requiredSpeedMetrics.push('throughput')
    }
    const result = attributeMeasurement({
      formal: preparedFormal.map(({ input }) => input),
      baseline,
      requiredSpeedMetrics,
      ...(options.computedAt === undefined ? {} : { computedAt: options.computedAt }),
    })
    units.push({
      key: group.key,
      context: group.context,
      result,
    })

    const baselineMeanMs = result.gatewayLatency?.baselineMeanMs ?? null
    const attributionUsable = result.validity !== 'invalid'
    for (const formal of preparedFormal) {
      const observedLatencyMs = formal.row.ok ? formal.row.latencyMs : null
      const validPlan = formal.input.validPlan
      const gatewayLatencyMs = attributionUsable
        && formal.input.validPlan
        && observedLatencyMs !== null
        && formal.plannedLatencyMs !== null
        && baselineMeanMs !== null
        ? observedLatencyMs - formal.plannedLatencyMs - baselineMeanMs
        : null
      observations.set(formal.row.id, {
        unitKey: group.key,
        plannedLatencyMs: formal.plannedLatencyMs,
        plannedGenerationSpeed: formal.plannedGenerationSpeed,
        plannedThroughputSpeed: formal.plannedThroughputSpeed,
        baselineMeanMs,
        gatewayLatencyMs,
        generationSpeedLoss: attributionUsable && validPlan
          ? speedLoss(formal.row.generationSpeed, formal.plannedGenerationSpeed)
          : null,
        throughputSpeedLoss: attributionUsable && validPlan
          ? speedLoss(formal.row.throughputSpeed, formal.plannedThroughputSpeed)
          : null,
        planAssociationValid: formal.planAssociationValid,
        validity: result.validity,
        validityReasons: result.validityReasons,
        methodologyVersion: result.methodologyVersion,
      })
    }
  }

  return {
    units,
    observations,
  }
}

export function analysisValidityOf(analysis: ObservationAnalysis, ids: readonly string[]): MeasurementValidity {
  const formal = ids
    .map((id) => analysis.observations.get(id))
    .filter((item): item is AttributedObservation => item !== undefined)
  if (formal.length === 0) return 'invalid'
  if (formal.some((item) => item.validity === 'invalid')) return 'invalid'
  if (formal.some((item) => item.validity === 'degraded')) return 'degraded'
  return 'valid'
}
