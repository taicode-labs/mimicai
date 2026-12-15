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

export interface ObservationContextFact extends ExperimentUnitContext {
  readonly batchId: string
  readonly requestDigest: string
}

export interface ObservationPlanTiming {
  readonly latencyMs: number
  readonly generationSpeed: number
  readonly generationDurationMs: number
  readonly totalDurationMs: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface ObservationPlanFact {
  readonly protocol: string
  readonly streaming: boolean
  readonly associationValid: boolean
  readonly timing: ObservationPlanTiming
}

export interface ObservationAnalysisRow {
  readonly id: string
  readonly kind: 'baseline' | 'formal'
  readonly ok: boolean
  readonly protocol: string | null
  readonly streaming: boolean
  readonly latencyMs: number | null
  readonly totalDurationMs: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly context: ObservationContextFact | null
  readonly plan: ObservationPlanFact | null
  readonly issues: readonly MeasurementIssue[]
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

function issue(code: string, message: string): MeasurementIssue {
  return { code, severity: 'error', message }
}

function contextOf(context: ObservationContextFact): ExperimentUnitContext {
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

export function experimentUnitKey(context: ExperimentUnitContext): string {
  return `unit:${digestJson({
    phase: context.phase,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestShapeDigest: context.requestShapeDigest,
  })}`
}

function plannedThroughput(plan: ObservationPlanFact): number | null {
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

function prepareFormalObservation(row: ObservationAnalysisRow): PreparedFormalObservation {
  const plan = row.plan
  const issues: MeasurementIssue[] = [...row.issues]
  let validPlan = plan !== null && plan.associationValid

  if (plan !== null && row.context !== null) {
    if (
      plan.protocol !== row.context.protocol
      || plan.streaming !== row.context.streaming
      || row.streaming !== row.context.streaming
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
 * 从已持久化的单元置信结果投影单请求归因。
 *
 * 统计口径仍完全由 AttributionResult 决定；这里只应用同一单元的基础均值与
 * 固定计划，保证报告和监控不会各自重算一套统计。
 */
export function projectObservationAttribution(row: ObservationAnalysisRow, unitKey: string, result: AttributionResult): AttributedObservation | null {
  if (row.kind !== 'formal') return null

  const prepared = prepareFormalObservation(row)
  const baselineMeanMs = result.gatewayLatency?.baselineMeanMs ?? null
  const attributionUsable = result.validity !== 'invalid'
  const observedLatencyMs = prepared.row.ok ? prepared.row.latencyMs : null
  const gatewayLatencyMs = attributionUsable
    && prepared.input.validPlan
    && observedLatencyMs !== null
    && prepared.plannedLatencyMs !== null
    && baselineMeanMs !== null
    ? observedLatencyMs - prepared.plannedLatencyMs - baselineMeanMs
    : null

  return {
    unitKey,
    plannedLatencyMs: prepared.plannedLatencyMs,
    plannedGenerationSpeed: prepared.plannedGenerationSpeed,
    plannedThroughputSpeed: prepared.plannedThroughputSpeed,
    baselineMeanMs,
    gatewayLatencyMs,
    generationSpeedLoss: attributionUsable && prepared.input.validPlan
      ? speedLoss(prepared.row.generationSpeed, prepared.plannedGenerationSpeed)
      : null,
    throughputSpeedLoss: attributionUsable && prepared.input.validPlan
      ? speedLoss(prepared.row.throughputSpeed, prepared.plannedThroughputSpeed)
      : null,
    planAssociationValid: prepared.planAssociationValid,
    validity: result.validity,
    validityReasons: result.validityReasons,
    methodologyVersion: result.methodologyVersion,
  }
}

/**
 * 按稳定实验上下文拆分原始观测并生成带符号归因。
 *
 * `batchId` 只标识单次采样批次，不进入实验单元键；并发、阶段、连接模式、
 * 协议路径和请求形状变化才会形成独立单元，避免把不可比样本混在一起。
 */
export function analyzeObservations(rows: readonly ObservationAnalysisRow[], options: AnalyzeObservationsOptions = {}): ObservationAnalysis {
  const groups = new Map<string, AnalysisGroup>()

  for (const row of rows) {
    const unitContext = row.context === null ? null : contextOf(row.context)
    const key = unitContext === null
      ? `unscoped:${row.kind}:${row.id}`
      : experimentUnitKey(unitContext)
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        key,
        context: unitContext,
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

    const preparedFormal = group.formalRows.map(prepareFormalObservation)
    const baseline: BaselineObservation[] = group.baselineRows.map((row) => ({
      id: row.id,
      ok: row.ok,
      totalDurationMs: row.totalDurationMs !== null && Number.isFinite(row.totalDurationMs)
        ? row.totalDurationMs
        : null,
      contextMatches: row.context !== null,
      issues: row.issues,
    }))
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

    for (const row of group.formalRows) {
      const attribution = projectObservationAttribution(row, group.key, result)
      if (attribution !== null) observations.set(row.id, attribution)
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
