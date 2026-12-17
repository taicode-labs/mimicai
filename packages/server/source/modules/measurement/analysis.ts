import { digestJson } from '@helpers/canonical-json'

import { attributeMeasurement } from './attribution'
import {
  DEFAULT_INSTRUMENT_HEALTH_POLICY,
  evaluateInstrumentHealth,
  type InstrumentHealthPolicy,
  type InstrumentHealthResult,
  type InstrumentHealthScope,
  type InstrumentSampleFacts,
  instrumentSamplesForScope,
} from './instrument-health'
import { average, percentile } from './statistics'
import type {
  AttributionConclusion,
  AttributionPlanSummary,
  AttributionResult,
  AttributionUnitSelection,
  BaselineObservation,
  DurationDistribution,
  FormalObservation,
  MeasurementIssue,
  MeasurementValidity,
  RatioDistribution,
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
  readonly requestDigest: string
}

export interface ObservationContextFact extends ExperimentUnitContext {
  readonly batchId: string
}

export interface ObservationPlanTiming {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number
  readonly totalDurationMilliseconds: number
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
  readonly succeeded: boolean
  readonly protocol: string | null
  readonly streaming: boolean
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly context: ObservationContextFact | null
  readonly plan: ObservationPlanFact | null
  readonly issues: readonly MeasurementIssue[]
  readonly startedTime?: Date
  readonly finishedTime?: Date
}

export interface AttributedObservation {
  readonly unitKey: string
  readonly plannedLatencyMilliseconds: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly baselineMeanMilliseconds: number | null
  readonly gatewayLatencyMilliseconds: number | null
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
  readonly instrumentHealth: InstrumentHealthResult
}

export interface AttributionSummary {
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string | null
  readonly units: readonly ObservationAttributionUnit[]
  readonly conclusion: AttributionConclusion
  readonly gatewayLatency: DurationDistribution
  readonly generationSpeedLoss: RatioDistribution
  readonly throughputSpeedLoss: RatioDistribution
  readonly plan: AttributionPlanSummary
}

export interface ObservationAnalysis {
  readonly units: readonly ObservationAttributionUnit[]
  readonly observations: ReadonlyMap<string, AttributedObservation>
}

interface PreparedFormalObservation {
  readonly row: ObservationAnalysisRow
  readonly input: FormalObservation
  readonly plannedLatencyMilliseconds: number | null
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
  readonly computedTime?: string
  readonly instrumentSamples?: readonly InstrumentSampleFacts[]
  readonly instrumentHealthPolicy?: InstrumentHealthPolicy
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
    requestDigest: context.requestDigest,
  }
}

export function experimentUnitDigest(context: ExperimentUnitContext): string {
  return digestJson({
    phase: context.phase,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestDigest: context.requestDigest,
  })
}

export function experimentUnitKey(context: ExperimentUnitContext): string {
  return `unit:${experimentUnitDigest(context)}`
}

function plannedThroughput(plan: ObservationPlanFact): number | null {
  if (
    !plan.streaming
    || plan.timing.inputUnits === null
    || plan.timing.generationDurationMilliseconds <= 0
    || plan.timing.outputUnits <= 0
  ) {
    return null
  }
  return (plan.timing.inputUnits + plan.timing.outputUnits)
    / (plan.timing.generationDurationMilliseconds / 1000)
}

function instrumentScopeOf(group: AnalysisGroup): InstrumentHealthScope {
  let startedTimeMilliseconds: number | null = null
  let finishedTimeMilliseconds: number | null = null
  for (const row of [...group.baselineRows, ...group.formalRows]) {
    if (row.startedTime !== undefined) {
      const value = row.startedTime.getTime()
      if (Number.isFinite(value)) {
        startedTimeMilliseconds = startedTimeMilliseconds === null ? value : Math.min(startedTimeMilliseconds, value)
      }
    }
    if (row.finishedTime !== undefined) {
      const value = row.finishedTime.getTime()
      if (Number.isFinite(value)) {
        finishedTimeMilliseconds = finishedTimeMilliseconds === null ? value : Math.max(finishedTimeMilliseconds, value)
      }
    }
  }
  return {
    unitKey: group.key,
    stage: group.context?.stage ?? null,
    concurrency: group.context?.concurrency ?? null,
    connectionMode: group.context?.connectionMode ?? null,
    startedTimeMilliseconds,
    finishedTimeMilliseconds,
  }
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

  const plannedLatencyMilliseconds = plan === null
    ? null
    : plan.streaming
      ? plan.timing.latencyMilliseconds
      : plan.timing.totalDurationMilliseconds
  const plannedGenerationSpeed = plan !== null && plan.streaming
    && plan.timing.generationDurationMilliseconds > 0
    && plan.timing.outputUnits > 0
    ? plan.timing.generationSpeed
    : null
  const plannedThroughputSpeed = plan === null ? null : plannedThroughput(plan)

  return {
    row,
    input: {
      id: row.id,
      succeeded: row.succeeded,
      validPlan,
      observedLatencyMilliseconds: row.succeeded ? row.latencyMilliseconds : null,
      plannedLatencyMilliseconds: validPlan ? plannedLatencyMilliseconds : null,
      observedGenerationSpeed: row.streaming ? row.generationSpeed : null,
      plannedGenerationSpeed: validPlan ? plannedGenerationSpeed : null,
      observedThroughputSpeed: row.streaming ? row.throughputSpeed : null,
      plannedThroughputSpeed: validPlan ? plannedThroughputSpeed : null,
      issues,
    },
    plannedLatencyMilliseconds,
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
  const baselineMeanMilliseconds = result.gatewayLatency?.baselineMeanMilliseconds ?? null
  const attributionUsable = result.validity !== 'invalid'
  const observedLatencyMilliseconds = prepared.row.succeeded ? prepared.row.latencyMilliseconds : null
  const gatewayLatencyMilliseconds = attributionUsable
    && prepared.input.validPlan
    && observedLatencyMilliseconds !== null
    && prepared.plannedLatencyMilliseconds !== null
    && baselineMeanMilliseconds !== null
    ? observedLatencyMilliseconds - prepared.plannedLatencyMilliseconds - baselineMeanMilliseconds
    : null

  return {
    unitKey,
    plannedLatencyMilliseconds: prepared.plannedLatencyMilliseconds,
    plannedGenerationSpeed: prepared.plannedGenerationSpeed,
    plannedThroughputSpeed: prepared.plannedThroughputSpeed,
    baselineMeanMilliseconds,
    gatewayLatencyMilliseconds,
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
 * 协议路径和语义请求摘要变化才会形成独立单元，避免把不可比样本混在一起。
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
  const instrumentSamples = options.instrumentSamples ?? []
  const instrumentHealthPolicy = options.instrumentHealthPolicy
    ?? DEFAULT_INSTRUMENT_HEALTH_POLICY

  for (const group of groups.values()) {
    if (group.formalRows.length === 0) continue

    const preparedFormal = group.formalRows.map(prepareFormalObservation)
    const baseline: BaselineObservation[] = group.baselineRows.map((row) => ({
      id: row.id,
      succeeded: row.succeeded,
      totalDurationMilliseconds: row.totalDurationMilliseconds !== null && Number.isFinite(row.totalDurationMilliseconds)
        ? row.totalDurationMilliseconds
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
    const scopedInstrumentSamples = instrumentSamples.length === 0
      ? []
      : instrumentSamplesForScope(instrumentSamples, instrumentScopeOf(group))
    const instrumentHealth = evaluateInstrumentHealth(
      scopedInstrumentSamples,
      instrumentHealthPolicy,
    )
    const result = attributeMeasurement({
      formal: preparedFormal.map(({ input }) => input),
      baseline,
      requiredSpeedMetrics,
      instrumentIssues: instrumentHealth.issues,
      ...(options.computedTime === undefined ? {} : { computedTime: options.computedTime }),
    })
    units.push({
      key: group.key,
      context: group.context,
      result,
      instrumentHealth,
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

function numericValues(values: readonly (number | null)[]): number[] {
  return values.filter((value): value is number => (
    value !== null && Number.isFinite(value)
  ))
}

function durationDistribution(values: readonly (number | null)[]): DurationDistribution {
  const samples = numericValues(values)
  return {
    sampleSize: samples.length,
    averageMilliseconds: average(samples),
    p50Milliseconds: percentile(samples, 0.5),
    p95Milliseconds: percentile(samples, 0.95),
  }
}

function ratioDistribution(values: readonly (number | null)[]): RatioDistribution {
  const samples = numericValues(values)
  return {
    sampleSize: samples.length,
    average: average(samples),
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
  }
}

function deduplicatedReasons(reasons: readonly MeasurementIssue[]): ValidityReason[] {
  const values = new Map<string, ValidityReason>()
  for (const reason of reasons) {
    const message = reason.message ?? reason.code
    const key = `${reason.severity}:${reason.code}:${message}`
    if (!values.has(key)) {
      values.set(key, { ...reason, message })
    }
  }
  return [...values.values()].sort((left, right) => (
    (left.severity === right.severity ? 0 : left.severity === 'error' ? -1 : 1)
    || left.code.localeCompare(right.code)
    || left.message.localeCompare(right.message)
  ))
}

const UNIT_VALIDITY_RANK: Record<MeasurementValidity, number> = {
  valid: 0,
  degraded: 1,
  invalid: 2,
}

/**
 * 为列表、报告和导出选择一个确定性的主实验单元。
 *
 * 优先级：有效性 > 更高并发 > 稳定上下文键。null 并发排在具体并发之后。
 */
export function selectAttributionUnit(
  units: readonly ObservationAttributionUnit[],
): ObservationAttributionUnit | null {
  if (units.length === 0) return null
  return [...units].sort((left, right) => {
    const validityOrder = UNIT_VALIDITY_RANK[left.result.validity]
      - UNIT_VALIDITY_RANK[right.result.validity]
    if (validityOrder !== 0) return validityOrder

    const leftConcurrency = left.context?.concurrency ?? null
    const rightConcurrency = right.context?.concurrency ?? null
    if (leftConcurrency !== rightConcurrency) {
      if (leftConcurrency === null) return 1
      if (rightConcurrency === null) return -1
      return rightConcurrency - leftConcurrency
    }

    const stageOrder = (left.context?.stage ?? '').localeCompare(right.context?.stage ?? '')
    if (stageOrder !== 0) return stageOrder
    return left.key.localeCompare(right.key)
  })[0] ?? null
}

function selectionOf(units: readonly ObservationAttributionUnit[], primary: ObservationAttributionUnit | null): AttributionUnitSelection {
  if (primary === null) return 'no_units'
  if (units.length === 1) return 'single_unit'
  if (primary.result.validity === 'valid') return 'highest_valid_concurrency'
  if (primary.result.validity === 'degraded') return 'highest_degraded_concurrency'
  return 'highest_invalid_concurrency'
}

function conclusionOf(analysis: ObservationAnalysis, validity: MeasurementValidity, validityReasons: readonly ValidityReason[], methodologyVersion: string | null): AttributionConclusion {
  const primary = selectAttributionUnit(analysis.units)
  const formalCounts = analysis.units.reduce((counts, unit) => ({
    total: counts.total + unit.result.counts.formalTotal,
    successful: counts.successful + unit.result.counts.formalSuccessful,
    failed: counts.failed + unit.result.counts.formalFailed,
    usable: counts.usable + (
      unit.result.validity === 'invalid'
        ? 0
        : unit.result.counts.formalUsable
    ),
  }), {
    total: 0,
    successful: 0,
    failed: 0,
    usable: 0,
  })
  const unitCounts = analysis.units.reduce((counts, unit) => ({
    total: counts.total + 1,
    valid: counts.valid + (unit.result.validity === 'valid' ? 1 : 0),
    degraded: counts.degraded + (unit.result.validity === 'degraded' ? 1 : 0),
    invalid: counts.invalid + (unit.result.validity === 'invalid' ? 1 : 0),
  }), {
    total: 0,
    valid: 0,
    degraded: 0,
    invalid: 0,
  })
  return {
    validity: primary?.result.validity ?? 'invalid',
    validityReasons: primary?.result.validityReasons ?? validityReasons,
    overallValidity: validity,
    overallValidityReasons: validityReasons,
    methodologyVersion,
    selection: selectionOf(analysis.units, primary),
    primaryUnit: primary === null
      ? null
      : {
          key: primary.key,
          stage: primary.context?.stage ?? null,
          concurrency: primary.context?.concurrency ?? null,
          validity: primary.result.validity,
          validityReasons: primary.result.validityReasons,
          counts: primary.result.counts,
          gatewayLatency: primary.result.gatewayLatency,
          generationSpeedLoss: primary.result.speedLoss.generation,
          throughputSpeedLoss: primary.result.speedLoss.throughput,
        },
    formal: {
      ...formalCounts,
      failureRate: formalCounts.total === 0 ? null : formalCounts.failed / formalCounts.total,
    },
    units: unitCounts,
  }
}

/**
 * 将同一分析结果压缩为 API 与导出共用的只读摘要。
 *
 * 分布只统计有效性不是 invalid 的正式观测；无效实验单元仍保留在 units 中，
 * 供诊断使用，但不能污染可信分布。所有带符号值保持原值，不做非负截断。
 */
export function summarizeObservationAnalysis(analysis: ObservationAnalysis): AttributionSummary {
  const reasons: MeasurementIssue[] = analysis.units.flatMap(
    (unit) => unit.result.validityReasons,
  )
  const observations = [...analysis.observations.values()]
  const methodologyVersions = [...new Set(
    analysis.units.map((unit) => unit.result.methodologyVersion),
  )].sort()
  const comparableObservations = methodologyVersions.length > 1
    ? []
    : observations.filter((item) => item.validity !== 'invalid')

  if (observations.length === 0) {
    reasons.push({
      code: 'NO_FORMAL_OBSERVATIONS',
      severity: 'error',
      message: '没有正式请求观测',
    })
  }
  if (methodologyVersions.length > 1) {
    reasons.push({
      code: 'MIXED_METHODOLOGY_VERSIONS',
      severity: 'error',
      message: `分析结果混合了多个归因方法版本：${methodologyVersions.join(', ')}`,
    })
  }

  const validityReasons = deduplicatedReasons(reasons)
  const hasInvalidUnit = analysis.units.some((unit) => unit.result.validity === 'invalid')
  const hasDegradedUnit = analysis.units.some((unit) => unit.result.validity === 'degraded')
  const validity: MeasurementValidity = (
    observations.length === 0
    || methodologyVersions.length > 1
    || hasInvalidUnit
    || validityReasons.some((reason) => reason.severity === 'error')
  )
    ? 'invalid'
    : hasDegradedUnit || validityReasons.some((reason) => reason.severity === 'warning')
      ? 'degraded'
      : 'valid'
  const methodologyVersion = methodologyVersions.length === 1
    ? methodologyVersions[0] ?? null
    : null

  return {
    validity,
    validityReasons,
    methodologyVersion,
    units: analysis.units,
    conclusion: conclusionOf(analysis, validity, validityReasons, methodologyVersion),
    gatewayLatency: durationDistribution(
      comparableObservations.map((item) => item.gatewayLatencyMilliseconds),
    ),
    generationSpeedLoss: ratioDistribution(
      comparableObservations.map((item) => item.generationSpeedLoss),
    ),
    throughputSpeedLoss: ratioDistribution(
      comparableObservations.map((item) => item.throughputSpeedLoss),
    ),
    plan: {
      sampleSize: comparableObservations.length,
      latencyAverageMilliseconds: average(numericValues(
        comparableObservations.map((item) => item.plannedLatencyMilliseconds),
      )),
      generationSpeedAverage: average(numericValues(
        comparableObservations.map((item) => item.plannedGenerationSpeed),
      )),
      throughputSpeedAverage: average(numericValues(
        comparableObservations.map((item) => item.plannedThroughputSpeed),
      )),
    },
  }
}
