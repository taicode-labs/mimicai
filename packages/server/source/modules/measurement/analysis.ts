import { digestJson } from '@shared/canonical-json'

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
import { observationSpeeds, protocolSpeeds } from './speed'
import { average, percentile } from './statistics'
import type {
  AttributionComparisonCounts,
  AttributionConclusion,
  AttributionPlanSummary,
  AttributionProbeCounts,
  AttributionResult,
  AttributionUnitSelection,
  ComparisonGroupObservation,
  DurationDistribution,
  FormalObservation,
  MeasurementIssue,
  MeasurementValidity,
  ProbeObservation,
  RatioDistribution,
  SpeedMetric,
  ValidityReason,
} from './types'

export interface MeasurementUnitContext {
  readonly phase: 'formal' | 'monitor'
  readonly stage: string
  readonly concurrency: number | null
  readonly connectionMode: string
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
}

export interface ObservationContextFact extends MeasurementUnitContext {
  readonly batchId: string
}

export interface ObservationPlanTiming {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number | null
  readonly totalDurationMilliseconds: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface ObservationPlanFact {
  readonly source: string
  readonly requestProtocol: string
  readonly expectedResponseProtocol: string | null
  readonly responseProtocol: string | null
  readonly streaming: boolean
  readonly associationValid: boolean
  readonly timing: ObservationPlanTiming
}

export interface ObservationAnalysisRow {
  readonly id: string
  readonly kind: 'probe' | 'formal'
  readonly comparisonGroupId: string | null
  readonly probeEndpoint: 'gateway' | 'mimicai' | null
  readonly succeeded: boolean
  readonly protocol: string | null
  readonly model: string | null
  readonly streaming: boolean
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number | null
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
  readonly comparisonGroupId: string | null
  readonly plannedLatencyMilliseconds: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly planAssociationValid: boolean
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string
}

export interface ObservationAttributionUnit {
  readonly key: string
  readonly context: MeasurementUnitContext | null
  readonly result: AttributionResult
  readonly instrumentHealth: InstrumentHealthResult
}

export interface AttributionSummary {
  readonly validity: MeasurementValidity
  readonly validityReasons: readonly ValidityReason[]
  readonly methodologyVersion: string | null
  readonly units: readonly ObservationAttributionUnit[]
  readonly conclusion: AttributionConclusion
  readonly comparisons: AttributionComparisonCounts
  readonly probes: AttributionProbeCounts
  readonly mimicaiServiceLatency: DurationDistribution
  readonly gatewayEmptyLatency: DurationDistribution
  readonly gatewayPayloadLatency: DurationDistribution
  readonly gatewayLatency: DurationDistribution
  readonly gatewayDuration: DurationDistribution
  readonly generationSpeedLoss: RatioDistribution
  readonly throughputSpeedLoss: RatioDistribution
  readonly plan: AttributionPlanSummary
}

export interface ObservationAnalysis {
  readonly units: readonly ObservationAttributionUnit[]
  readonly observations: ReadonlyMap<string, AttributedObservation>
  readonly probes: AttributionProbeCounts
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
  readonly context: MeasurementUnitContext | null
  readonly probeRows: ObservationAnalysisRow[]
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

function contextOf(context: ObservationContextFact): MeasurementUnitContext {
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

export function measurementUnitDigest(context: MeasurementUnitContext): string {
  return digestJson({
    phase: context.phase,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    requestDigest: context.requestDigest,
  })
}

export function measurementUnitKey(context: MeasurementUnitContext): string {
  return `unit:${measurementUnitDigest(context)}`
}

function instrumentScopeOf(group: AnalysisGroup): InstrumentHealthScope {
  let startedEpochMilliseconds: number | null = null
  let finishedEpochMilliseconds: number | null = null
  const comparisonGroupIds = new Set<string>()
  for (const row of [...group.probeRows, ...group.formalRows]) {
    if (row.comparisonGroupId !== null) comparisonGroupIds.add(row.comparisonGroupId)
    if (row.startedTime !== undefined) {
      const value = row.startedTime.getTime()
      if (Number.isFinite(value)) {
        startedEpochMilliseconds = startedEpochMilliseconds === null
          ? value
          : Math.min(startedEpochMilliseconds, value)
      }
    }
    if (row.finishedTime !== undefined) {
      const value = row.finishedTime.getTime()
      if (Number.isFinite(value)) {
        finishedEpochMilliseconds = finishedEpochMilliseconds === null
          ? value
          : Math.max(finishedEpochMilliseconds, value)
      }
    }
  }
  return {
    unitKey: group.key,
    comparisonGroupIds: [...comparisonGroupIds],
    stage: group.context?.stage ?? null,
    concurrency: group.context?.concurrency ?? null,
    connectionMode: group.context?.connectionMode ?? null,
    startedEpochMilliseconds,
    finishedEpochMilliseconds,
  }
}

function earliestStartedTimeOf(rows: readonly ObservationAnalysisRow[]): number | null {
  let earliest: number | null = null
  for (const row of rows) {
    const value = row.startedTime?.getTime()
    if (value !== undefined && Number.isFinite(value)) {
      earliest = earliest === null ? value : Math.min(earliest, value)
    }
  }
  return earliest
}

function compareAnalysisGroups(left: AnalysisGroup, right: AnalysisGroup): number {
  const leftStartedTime = earliestStartedTimeOf(left.formalRows)
  const rightStartedTime = earliestStartedTimeOf(right.formalRows)
  if (leftStartedTime !== rightStartedTime) {
    if (leftStartedTime === null) return 1
    if (rightStartedTime === null) return -1
    return leftStartedTime - rightStartedTime
  }

  const stageOrder = (left.context?.stage ?? '').localeCompare(right.context?.stage ?? '')
  if (stageOrder !== 0) return stageOrder

  const leftConcurrency = left.context?.concurrency ?? Number.MAX_SAFE_INTEGER
  const rightConcurrency = right.context?.concurrency ?? Number.MAX_SAFE_INTEGER
  if (leftConcurrency !== rightConcurrency) return leftConcurrency - rightConcurrency

  return left.key.localeCompare(right.key)
}

function prepareFormalObservation(row: ObservationAnalysisRow): PreparedFormalObservation {
  const plan = row.plan
  const issues: MeasurementIssue[] = [...row.issues]
  let validPlan = plan !== null && plan.associationValid

  if (
    plan !== null
    && (
      plan.requestProtocol !== row.protocol
      || (row.context !== null && plan.requestProtocol !== row.context.protocol)
    )
  ) {
    validPlan = false
    issues.push(issue(
      'PLAN_REQUEST_PROTOCOL_MISMATCH',
      '不可变模拟计划的请求协议与请求观测不一致',
    ))
  }
  if (
    plan !== null
    && plan.source === 'sample'
    && plan.expectedResponseProtocol !== plan.responseProtocol
  ) {
    validPlan = false
    issues.push(issue(
      'RESPONSE_PROTOCOL_MISMATCH',
      '指定响应样本的协议与实际响应协议不一致',
    ))
  }

  const plannedLatencyMilliseconds = plan === null
    ? null
    : plan.streaming
      ? plan.timing.latencyMilliseconds
      : plan.timing.totalDurationMilliseconds
  const plannedTotalDurationMilliseconds = plan?.timing.totalDurationMilliseconds ?? null
  const plannedSpeeds = plan === null
    ? { generationSpeed: null, throughputSpeed: null }
    : protocolSpeeds({
        inputUnits: plan.timing.inputUnits,
        outputUnits: plan.timing.outputUnits,
        totalDurationMilliseconds: plan.timing.totalDurationMilliseconds,
        generationDurationMilliseconds: plan.timing.generationDurationMilliseconds,
      })
  const plannedGenerationSpeed = plannedSpeeds.generationSpeed
  const plannedThroughputSpeed = plannedSpeeds.throughputSpeed
  const observedGenerationDurationMilliseconds = row.streaming
    && row.succeeded
    && row.latencyMilliseconds !== null
    && row.totalDurationMilliseconds !== null
    && row.totalDurationMilliseconds >= row.latencyMilliseconds
      ? row.totalDurationMilliseconds - row.latencyMilliseconds
      : null
  const observedSpeeds = observationSpeeds({
    protocol: row.protocol,
    succeeded: row.succeeded,
    totalDurationMilliseconds: row.totalDurationMilliseconds,
    generationDurationMilliseconds: observedGenerationDurationMilliseconds,
    inputUnits: row.inputUnits,
    outputUnits: row.outputUnits,
    plan: plan === null
      ? null
      : {
          source: plan.source,
          requestProtocol: plan.requestProtocol,
          expectedResponseProtocol: plan.expectedResponseProtocol,
          responseProtocol: plan.responseProtocol,
          associationValid: plan.associationValid,
          inputUnits: plan.timing.inputUnits,
          outputUnits: plan.timing.outputUnits,
        },
  })

  return {
    row,
    input: {
      id: row.id,
      succeeded: row.succeeded,
      validPlan,
      observedLatencyMilliseconds: row.succeeded ? row.latencyMilliseconds : null,
      plannedLatencyMilliseconds: validPlan ? plannedLatencyMilliseconds : null,
      observedTotalDurationMilliseconds: row.succeeded ? row.totalDurationMilliseconds : null,
      plannedTotalDurationMilliseconds: validPlan ? plannedTotalDurationMilliseconds : null,
      observedGenerationSpeed: observedSpeeds.generationSpeed,
      plannedGenerationSpeed: validPlan ? plannedGenerationSpeed : null,
      observedThroughputSpeed: observedSpeeds.throughputSpeed,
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

function sameComparisonContext(probe: ObservationAnalysisRow, formal: ObservationAnalysisRow): boolean {
  const probeContext = probe.context
  const formalContext = formal.context
  if (probeContext === null || formalContext === null) return false
  return probeContext.phase === formalContext.phase
    && probeContext.stage === formalContext.stage
    && probeContext.concurrency === formalContext.concurrency
    && probeContext.connectionMode === formalContext.connectionMode
    && probeContext.protocol === formalContext.protocol
    && probe.model === formal.model
    && probeContext.method === formalContext.method
    && probeContext.path === formalContext.path
}

function probeOf(row: ObservationAnalysisRow | undefined, formal: ObservationAnalysisRow): ProbeObservation | null {
  if (row === undefined) return null
  return {
    id: row.id,
    succeeded: row.succeeded,
    totalDurationMilliseconds: row.totalDurationMilliseconds,
    contextMatches: sameComparisonContext(row, formal),
    issues: row.issues,
  }
}

function usableProbeDuration(probe: ObservationAnalysisRow | undefined, formal: ObservationAnalysisRow): number | null {
  if (
    probe === undefined
    || !probe.succeeded
    || !sameComparisonContext(probe, formal)
    || probe.totalDurationMilliseconds === null
    || !Number.isFinite(probe.totalDurationMilliseconds)
    || probe.totalDurationMilliseconds < 0
    || probe.issues.some((item) => item.severity === 'error')
  ) {
    return null
  }
  return probe.totalDurationMilliseconds
}

function physicalProbeCountsOf(rows: readonly ObservationAnalysisRow[]): AttributionProbeCounts {
  const referencedComparisonGroups = new Set(
    rows.flatMap((row) => (
      row.kind === 'formal' && row.comparisonGroupId !== null
        ? [row.comparisonGroupId]
        : []
    )),
  )
  const physicalProbes = new Map<string, ObservationAnalysisRow>()
  for (const row of rows) {
    if (
      row.kind !== 'probe'
      || row.comparisonGroupId === null
      || row.probeEndpoint === null
      || !referencedComparisonGroups.has(row.comparisonGroupId)
    ) {
      continue
    }
    physicalProbes.set(row.id, row)
  }

  const gateway = [...physicalProbes.values()]
    .filter((row) => row.probeEndpoint === 'gateway')
  const mimicai = [...physicalProbes.values()]
    .filter((row) => row.probeEndpoint === 'mimicai')
  return {
    gatewayTotal: gateway.length,
    gatewaySuccessful: gateway.filter((row) => row.succeeded).length,
    gatewayFailed: gateway.filter((row) => !row.succeeded).length,
    mimicaiTotal: mimicai.length,
    mimicaiSuccessful: mimicai.filter((row) => row.succeeded).length,
    mimicaiFailed: mimicai.filter((row) => !row.succeeded).length,
  }
}

function comparisonProbeIssues(probe: ProbeObservation | null, endpoint: 'gateway' | 'mimicai'): MeasurementIssue[] {
  const label = endpoint === 'gateway' ? '经目标网关空任务' : 'MimicAI 自测探测'
  if (probe === null) {
    return [{
      code: 'COMPARISON_PROBE_MISSING',
      severity: 'warning',
      message: `正式请求缺少${label}的空任务探测`,
    }]
  }
  if (!probe.succeeded) {
    return [{
      code: endpoint === 'gateway' ? 'GATEWAY_PROBE_FAILED' : 'MIMICAI_PROBE_FAILED',
      severity: 'warning',
      message: `${label}的空任务探测失败，该正式请求不参与损耗测算`,
    }]
  }

  const issues: MeasurementIssue[] = []
  if (!probe.contextMatches) {
    issues.push({
      code: 'PROBE_CONTEXT_MISMATCH',
      severity: 'error',
      message: '空任务探测与正式请求的测试上下文不一致',
    })
  }
  for (const issue of probe.issues ?? []) {
    issues.push({
      ...issue,
      severity: issue.code === 'CLOCK_REGRESSED' ? 'error' : 'warning',
    })
  }
  if (
    probe.totalDurationMilliseconds === null
    || !Number.isFinite(probe.totalDurationMilliseconds)
    || probe.totalDurationMilliseconds < 0
  ) {
    issues.push({
      code: 'PROBE_DURATION_INVALID',
      severity: 'warning',
      message: '空任务探测总耗时不是有效的非负数',
    })
  }
  return issues
}

function formalObservationIssues(prepared: PreparedFormalObservation): MeasurementIssue[] {
  if (!prepared.row.succeeded) return []
  const issues = [...(prepared.input.issues ?? [])]
  if (
    !prepared.input.validPlan
    && !issues.some((issue) => issue.code === 'PLAN_ASSOCIATION_INVALID')
  ) {
    issues.push({
      code: 'PLAN_ASSOCIATION_INVALID',
      severity: 'error',
      message: '请求未关联到不可变模拟基准，无法计算损耗',
    })
  }
  return issues
}

function observationValidityOf(reasons: readonly ValidityReason[]): MeasurementValidity {
  if (reasons.some((reason) => reason.severity === 'error')) return 'invalid'
  if (reasons.length > 0) return 'degraded'
  return 'valid'
}

/**
 * 从同一批次的配对观测投影单请求归因。
 *
 * 统计口径仍完全由 AttributionResult 决定；单请求展示只读取同一批次关联的
 * 经网关空任务探测与 MimicAI 自测探测，不使用单元均值回填任何缺失样本。
 */
export function projectObservationAttribution(row: ObservationAnalysisRow, unitKey: string, result: AttributionResult, gatewayProbeRow: ObservationAnalysisRow | undefined, mimicaiProbeRow: ObservationAnalysisRow | undefined, instrumentIssues: readonly MeasurementIssue[] = []): AttributedObservation | null {
  if (row.kind !== 'formal') return null

  const prepared = prepareFormalObservation(row)
  const gatewayProbe = probeOf(gatewayProbeRow, row)
  const mimicaiProbe = probeOf(mimicaiProbeRow, row)
  const observedLatencyMilliseconds = prepared.row.succeeded ? prepared.row.latencyMilliseconds : null
  const gatewayProbeMilliseconds = usableProbeDuration(gatewayProbeRow, row)
  const mimicaiProbeMilliseconds = usableProbeDuration(mimicaiProbeRow, row)
  const complete = prepared.input.validPlan
    && observedLatencyMilliseconds !== null
    && prepared.plannedLatencyMilliseconds !== null
    && gatewayProbeMilliseconds !== null
    && mimicaiProbeMilliseconds !== null
  const gatewayEmptyLatencyMilliseconds = complete
    ? gatewayProbeMilliseconds - mimicaiProbeMilliseconds
    : null
  const gatewayPayloadLatencyMilliseconds = complete
    ? observedLatencyMilliseconds
      - prepared.plannedLatencyMilliseconds
      - gatewayProbeMilliseconds
    : null
  const gatewayLatencyMilliseconds = complete
    ? observedLatencyMilliseconds
      - prepared.plannedLatencyMilliseconds
      - mimicaiProbeMilliseconds
    : null
  const observedTotalDurationMilliseconds = prepared.row.succeeded
    ? prepared.row.totalDurationMilliseconds
    : null
  const gatewayDurationMilliseconds = complete
    && observedTotalDurationMilliseconds !== null
    && prepared.input.plannedTotalDurationMilliseconds !== null
    && mimicaiProbeMilliseconds !== null
    ? observedTotalDurationMilliseconds
      - prepared.input.plannedTotalDurationMilliseconds
      - mimicaiProbeMilliseconds
    : null
  const localReasons = prepared.row.succeeded
    ? deduplicatedReasons([
        ...formalObservationIssues(prepared),
        ...comparisonProbeIssues(gatewayProbe, 'gateway'),
        ...comparisonProbeIssues(mimicaiProbe, 'mimicai'),
        ...instrumentIssues,
      ])
    : []

  return {
    unitKey,
    comparisonGroupId: row.comparisonGroupId,
    plannedLatencyMilliseconds: prepared.plannedLatencyMilliseconds,
    plannedGenerationSpeed: prepared.plannedGenerationSpeed,
    plannedThroughputSpeed: prepared.plannedThroughputSpeed,
    mimicaiServiceLatencyMilliseconds: complete ? mimicaiProbeMilliseconds : null,
    gatewayEmptyLatencyMilliseconds,
    gatewayPayloadLatencyMilliseconds,
    gatewayLatencyMilliseconds,
    gatewayDurationMilliseconds,
    generationSpeedLoss: prepared.input.validPlan
      ? speedLoss(prepared.input.observedGenerationSpeed ?? null, prepared.plannedGenerationSpeed)
      : null,
    throughputSpeedLoss: prepared.input.validPlan
      ? speedLoss(prepared.input.observedThroughputSpeed ?? null, prepared.plannedThroughputSpeed)
      : null,
    planAssociationValid: prepared.planAssociationValid,
    validity: prepared.row.succeeded
      ? observationValidityOf(localReasons)
      : 'invalid',
    validityReasons: localReasons,
    methodologyVersion: result.methodologyVersion,
  }
}

/**
 * 按稳定测试上下文拆分原始观测并生成带符号归因。
 *
 * `batchId` 只标识单次采样批次，不进入测量单元键；并发、阶段、连接模式、
 * 协议路径和语义请求摘要变化才会形成独立单元，避免把不可比样本混在一起。
 */
export function analyzeObservations(rows: readonly ObservationAnalysisRow[], options: AnalyzeObservationsOptions = {}): ObservationAnalysis {
  const groups = new Map<string, AnalysisGroup>()

  for (const row of rows) {
    if (row.kind === 'probe') continue
    const unitContext = row.context === null ? null : contextOf(row.context)
    const key = unitContext === null
      ? `unscoped:${row.kind}:${row.id}`
      : measurementUnitKey(unitContext)
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        key,
        context: unitContext,
        probeRows: [],
        formalRows: [],
      }
      groups.set(key, group)
    }
    group.formalRows.push(row)
  }

  const probesByGroup = new Map<string, {
    gateway?: ObservationAnalysisRow
    mimicai?: ObservationAnalysisRow
  }>()
  for (const row of rows) {
    if (row.kind !== 'probe' || row.comparisonGroupId === null || row.probeEndpoint === null) continue
    const probes = probesByGroup.get(row.comparisonGroupId) ?? {}
    if (row.probeEndpoint === 'gateway') probes.gateway = row
    else probes.mimicai = row
    probesByGroup.set(row.comparisonGroupId, probes)
  }

  const units: ObservationAttributionUnit[] = []
  const observations = new Map<string, AttributedObservation>()
  const instrumentSamples = options.instrumentSamples ?? []
  const instrumentHealthPolicy = options.instrumentHealthPolicy
    ?? DEFAULT_INSTRUMENT_HEALTH_POLICY

  for (const group of [...groups.values()].sort(compareAnalysisGroups)) {
    if (group.formalRows.length === 0) continue

    const preparedFormal = new Map(
      group.formalRows.map((row) => [row.id, prepareFormalObservation(row)]),
    )
    const comparisonGroups: ComparisonGroupObservation[] = group.formalRows.map((row) => {
      const prepared = preparedFormal.get(row.id)
      if (prepared === undefined) {
        throw new Error(`Formal observation ${row.id} was not prepared`)
      }
      const probes = row.comparisonGroupId === null
        ? undefined
        : probesByGroup.get(row.comparisonGroupId)
      return {
        id: row.comparisonGroupId ?? `ungrouped:${row.id}`,
        formal: prepared.input,
        gatewayProbe: probeOf(probes?.gateway, row),
        mimicaiProbe: probeOf(probes?.mimicai, row),
      }
    })
    group.probeRows.push(...group.formalRows.flatMap((row) => {
      const probes = row.comparisonGroupId === null
        ? undefined
        : probesByGroup.get(row.comparisonGroupId)
      return [probes?.gateway, probes?.mimicai].filter(
        (probe): probe is ObservationAnalysisRow => probe !== undefined,
      )
    }))
    const requiredSpeedMetrics: SpeedMetric[] = []
    if ([...preparedFormal.values()].some((item) => (
      item.input.validPlan
      && item.row.streaming
      && item.plannedGenerationSpeed !== null
    ))) {
      requiredSpeedMetrics.push('generation')
    }
    if ([...preparedFormal.values()].some((item) => item.input.validPlan && item.plannedThroughputSpeed !== null)) {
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
      groups: comparisonGroups,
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
      const probes = row.comparisonGroupId === null
        ? undefined
        : probesByGroup.get(row.comparisonGroupId)
      const attribution = projectObservationAttribution(
        row,
        group.key,
        result,
        probes?.gateway,
        probes?.mimicai,
        instrumentHealth.issues,
      )
      if (attribution !== null) observations.set(row.id, attribution)
    }
  }

  return {
    units,
    observations,
    probes: physicalProbeCountsOf(rows),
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
    p90Milliseconds: percentile(samples, 0.9),
    p95Milliseconds: percentile(samples, 0.95),
    p99Milliseconds: percentile(samples, 0.99),
  }
}

function ratioDistribution(values: readonly (number | null)[]): RatioDistribution {
  const samples = numericValues(values)
  return {
    sampleSize: samples.length,
    average: average(samples),
    p50: percentile(samples, 0.5),
    p90: percentile(samples, 0.9),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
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
 * 为列表、报告和导出选择一个确定性的主测量单元。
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
          mimicaiServiceLatency: primary.result.mimicaiServiceLatency,
          gatewayEmptyLatency: primary.result.gatewayEmptyLatency,
          gatewayPayloadLatency: primary.result.gatewayPayloadLatency,
          gatewayLatency: primary.result.gatewayLatency,
          gatewayDuration: primary.result.gatewayDuration,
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
 * 分布只统计有效性不是 invalid 的正式观测；无效测量单元仍保留在 units 中，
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
      message: `损耗测算结果混用了多个方法版本：${methodologyVersions.join(', ')}`,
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
  const baselineSamples = (pick: (item: AttributedObservation) => number | null): (number | null)[] => {
    const samples: (number | null)[] = []
    const seenGroups = new Set<string>()
    for (const item of comparableObservations) {
      if (item.comparisonGroupId !== null) {
        const key = item.comparisonGroupId
        if (seenGroups.has(key)) continue
        seenGroups.add(key)
      }
      samples.push(pick(item))
    }
    return samples
  }

  return {
    validity,
    validityReasons,
    methodologyVersion,
    units: analysis.units,
    conclusion: conclusionOf(analysis, validity, validityReasons, methodologyVersion),
    comparisons: {
      total: analysis.units.reduce(
        (total, unit) => total + unit.result.counts.comparisonTotal,
        0,
      ),
      complete: analysis.units.reduce(
        (total, unit) => total + unit.result.counts.comparisonComplete,
        0,
      ),
    },
    probes: analysis.probes,
    mimicaiServiceLatency: durationDistribution(
      baselineSamples((item) => item.mimicaiServiceLatencyMilliseconds),
    ),
    gatewayEmptyLatency: durationDistribution(
      baselineSamples((item) => item.gatewayEmptyLatencyMilliseconds),
    ),
    gatewayPayloadLatency: durationDistribution(
      comparableObservations.map((item) => item.gatewayPayloadLatencyMilliseconds),
    ),
    gatewayLatency: durationDistribution(
      comparableObservations.map((item) => item.gatewayLatencyMilliseconds),
    ),
    gatewayDuration: durationDistribution(
      comparableObservations.map((item) => item.gatewayDurationMilliseconds),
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
