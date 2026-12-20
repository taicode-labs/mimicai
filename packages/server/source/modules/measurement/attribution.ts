import { meanConfidenceInterval, summarizeSamples } from './statistics'
import type {
  AttributionInput,
  AttributionPolicy,
  AttributionResult,
  ComparisonGroupObservation,
  DurationEstimate,
  FormalObservation,
  MeasurementIssue,
  MeasurementValidity,
  ProbeObservation,
  RatioEstimate,
  SpeedLossEstimates,
  SpeedMetric,
  ValidityReason,
} from './types'

export const DEFAULT_ATTRIBUTION_POLICY: AttributionPolicy = Object.freeze({
  version: 'mimicai-attribution-v3',
  minimumFormalSamples: 3,
  minimumComparisonGroups: 3,
})

const CONFIDENCE_LEVEL = 0.95 as const

interface ReasonCollector {
  add(issue: MeasurementIssue): void
  values(): ValidityReason[]
}

interface ProbeValue {
  readonly totalDurationMilliseconds: number
}

interface CompleteComparisonGroup {
  readonly groupId: string
  readonly formalLatencyMilliseconds: number
  readonly plannedLatencyMilliseconds: number
  readonly gatewayProbeMilliseconds: number
  readonly mimicaiProbeMilliseconds: number
}

function createReasonCollector(): ReasonCollector {
  const reasons = new Map<string, ValidityReason>()
  return {
    add(issue) {
      const message = issue.message ?? issue.code
      const key = `${issue.severity}:${issue.code}:${message}`
      if (!reasons.has(key)) {
        reasons.set(key, { ...issue, message })
      }
    },
    values() {
      return [...reasons.values()]
    },
  }
}

function observationIssues(observation: FormalObservation | ProbeObservation, reasons: ReasonCollector): void {
  for (const issue of observation.issues ?? []) {
    reasons.add(issue)
  }
}

function probeIssues(observation: ProbeObservation, reasons: ReasonCollector): void {
  for (const issue of observation.issues ?? []) {
    reasons.add({
      ...issue,
      severity: issue.code === 'CLOCK_REGRESSED' ? 'error' : 'warning',
    })
  }
}

function hasErrorIssue(observation: FormalObservation | ProbeObservation): boolean {
  return (observation.issues ?? []).some((issue) => issue.severity === 'error')
}

function usableProbe(probe: ProbeObservation | null, endpoint: 'gateway' | 'mimicai', reasons: ReasonCollector): ProbeValue | null {
  if (probe === null) {
    reasons.add({
      code: 'COMPARISON_PROBE_MISSING',
      severity: 'warning',
      message: `对照批次缺少${endpoint === 'gateway' ? '经目标网关空任务探测' : 'MimicAI 自测探测'}`,
    })
    return null
  }
  probeIssues(probe, reasons)
  if (!probe.succeeded) {
    reasons.add({
      code: endpoint === 'gateway' ? 'GATEWAY_PROBE_FAILED' : 'MIMICAI_PROBE_FAILED',
      severity: 'warning',
      message: `${endpoint === 'gateway' ? '经目标网关空任务探测' : 'MimicAI 自测探测'}失败，该批正式请求不参与损耗测算`,
    })
    return null
  }
  if (!probe.contextMatches) {
    reasons.add({
      code: 'PROBE_CONTEXT_MISMATCH',
      severity: 'error',
      message: '空任务探测与正式请求的实验上下文不一致',
    })
    return null
  }
  if (hasErrorIssue(probe) || probe.totalDurationMilliseconds === null) return null
  if (!Number.isFinite(probe.totalDurationMilliseconds) || probe.totalDurationMilliseconds < 0) {
    reasons.add({
      code: 'PROBE_DURATION_INVALID',
      severity: 'warning',
      message: '空任务探测总耗时不是有效的非负数',
    })
    return null
  }
  return { totalDurationMilliseconds: probe.totalDurationMilliseconds }
}

function usableFormalObservation(observation: FormalObservation, reasons: ReasonCollector): FormalObservation | null {
  if (!observation.succeeded) return null
  observationIssues(observation, reasons)
  if (!observation.validPlan) {
    if (!(observation.issues ?? []).some((issue) => issue.code === 'PLAN_ASSOCIATION_INVALID')) {
      reasons.add({
        code: 'PLAN_ASSOCIATION_INVALID',
        severity: 'error',
        message: '请求未关联到不可变模拟基准，无法计算损耗',
      })
    }
    return null
  }
  if (hasErrorIssue(observation)) return null
  return observation
}

function createDurationEstimate(values: readonly number[]): DurationEstimate | null {
  if (values.length === 0) return null
  const summary = summarizeSamples(values)
  if (summary.mean === null) return null
  const interval = meanConfidenceInterval(
    summary.mean,
    summary.sampleVariance === null
      ? []
      : [{ sampleSize: summary.count, sampleVariance: summary.sampleVariance }],
  )
  return {
    estimateMilliseconds: summary.mean,
    lowerMilliseconds: interval?.lower ?? null,
    upperMilliseconds: interval?.upper ?? null,
    standardErrorMilliseconds: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: summary.count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function createRatioEstimate(values: readonly number[]): RatioEstimate | null {
  if (values.length === 0) return null
  const summary = summarizeSamples(values)
  if (summary.mean === null) return null
  const interval = meanConfidenceInterval(
    summary.mean,
    summary.sampleVariance === null
      ? []
      : [{ sampleSize: summary.count, sampleVariance: summary.sampleVariance }],
  )
  return {
    estimate: summary.mean,
    lower: interval?.lower ?? null,
    upper: interval?.upper ?? null,
    standardError: interval?.standardError ?? null,
    confidenceLevel: CONFIDENCE_LEVEL,
    sampleSize: summary.count,
    degreesOfFreedom: interval?.degreesOfFreedom ?? null,
  }
}

function speedLossValues(observations: readonly FormalObservation[], metric: SpeedMetric): number[] {
  const values: number[] = []
  for (const observation of observations) {
    const observed = metric === 'generation'
      ? observation.observedGenerationSpeed
      : observation.observedThroughputSpeed
    const planned = metric === 'generation'
      ? observation.plannedGenerationSpeed
      : observation.plannedThroughputSpeed
    if (
      observed === undefined
      || observed === null
      || planned === undefined
      || planned === null
      || !Number.isFinite(observed)
      || !Number.isFinite(planned)
      || observed <= 0
      || planned <= 0
    ) {
      continue
    }
    values.push(1 - observed / planned)
  }
  return values
}

function speedUnavailableBecauseBuffered(observation: FormalObservation, metric: SpeedMetric): boolean {
  const observed = metric === 'generation'
    ? observation.observedGenerationSpeed
    : observation.observedThroughputSpeed
  return (observed === undefined || observed === null)
    && (observation.issues ?? []).some((issue) => issue.code === 'STREAM_BUFFERED')
}

function validityOf(reasons: readonly ValidityReason[]): MeasurementValidity {
  if (reasons.some((reason) => reason.severity === 'error')) return 'invalid'
  if (reasons.some((reason) => reason.severity === 'warning')) return 'degraded'
  return 'valid'
}

function completeComparisonGroup(group: ComparisonGroupObservation, reasons: ReasonCollector): CompleteComparisonGroup | null {
  const formal = usableFormalObservation(group.formal, reasons)
  if (formal === null) return null
  const gatewayProbe = usableProbe(group.gatewayProbe, 'gateway', reasons)
  const mimicaiProbe = usableProbe(group.mimicaiProbe, 'mimicai', reasons)
  if (
    formal.observedLatencyMilliseconds === null
    || formal.plannedLatencyMilliseconds === null
    || gatewayProbe === null
    || mimicaiProbe === null
  ) {
    return null
  }
  return {
    groupId: group.id,
    formalLatencyMilliseconds: formal.observedLatencyMilliseconds,
    plannedLatencyMilliseconds: formal.plannedLatencyMilliseconds,
    gatewayProbeMilliseconds: gatewayProbe.totalDurationMilliseconds,
    mimicaiProbeMilliseconds: mimicaiProbe.totalDurationMilliseconds,
  }
}

/**
 * 只使用同一批对照的正式请求、经目标网关空任务探测和 MimicAI 自测探测。
 *
 * 每批正式请求发送前先并发完成两条探测，并共享这组当下基线：
 * - MimicAI 自身基础损耗 = MimicAI 自测探测耗时
 * - 网关空任务损耗 = 经目标网关空任务探测耗时 - MimicAI 自测探测耗时
 * - 网关实际任务损失 = 正式请求耗时 - 模拟计划耗时 - 经网关探测耗时
 * - 网关损耗 = 正式请求延迟 - 模拟计划延迟 - MimicAI 自测探测耗时
 */
export function attributeMeasurement(input: AttributionInput): AttributionResult {
  const policy = input.policy ?? DEFAULT_ATTRIBUTION_POLICY
  const reasons = createReasonCollector()

  for (const issue of input.instrumentIssues ?? []) {
    reasons.add(issue)
  }

  const groups = input.groups
  const formalSuccessful = groups.filter((group) => group.formal.succeeded)
  const gatewayProbes = [...new Map(
    groups.flatMap((group) => group.gatewayProbe === null ? [] : [[group.gatewayProbe.id, group.gatewayProbe] as const]),
  ).values()]
  const mimicaiProbes = [...new Map(
    groups.flatMap((group) => group.mimicaiProbe === null ? [] : [[group.mimicaiProbe.id, group.mimicaiProbe] as const]),
  ).values()]
  const completed: CompleteComparisonGroup[] = []

  for (const group of groups) {
    const complete = completeComparisonGroup(group, reasons)
    if (complete !== null) completed.push(complete)
  }

  const formalUsable = groups.filter((group) => (
    group.formal.validPlan
    && group.formal.succeeded
    && !hasErrorIssue(group.formal)
    && group.formal.observedLatencyMilliseconds !== null
    && group.formal.plannedLatencyMilliseconds !== null
  )).length

  if (groups.length === 0) {
    reasons.add({
      code: 'NO_FORMAL_OBSERVATIONS',
      severity: 'error',
      message: '没有正式请求观测',
    })
  }
  if (formalUsable < policy.minimumFormalSamples) {
    reasons.add({
      code: 'INSUFFICIENT_FORMAL_SAMPLES',
      severity: 'error',
      message: `可用于延迟损耗测算的正式样本不足，至少需要 ${policy.minimumFormalSamples} 条`,
    })
  }
  if (completed.length < policy.minimumComparisonGroups) {
    reasons.add({
      code: 'INSUFFICIENT_COMPARISON_GROUPS',
      severity: 'error',
      message: `完整批前对照不足，至少需要 ${policy.minimumComparisonGroups} 条同时成功且具备同批双探测的正式请求`,
    })
  } else if (completed.length < formalSuccessful.length) {
    reasons.add({
      code: 'INCOMPLETE_COMPARISON_GROUPS',
      severity: 'warning',
      message: `${formalSuccessful.length - completed.length} 条正式请求缺少完整批前对照，仅使用 ${completed.length} 条完整样本计算损耗`,
    })
  }

  const formalValues = groups.flatMap((group) => {
    const formal = usableFormalObservation(group.formal, reasons)
    return formal === null ? [] : [formal]
  })
  const generationSpeedLoss = speedLossValues(formalValues, 'generation')
  const throughputSpeedLoss = speedLossValues(formalValues, 'throughput')
  const requiredSpeedMetrics = new Set(input.requiredSpeedMetrics ?? [])
  for (const metric of requiredSpeedMetrics) {
    const count = metric === 'generation'
      ? generationSpeedLoss.length
      : throughputSpeedLoss.length
    if (count < policy.minimumFormalSamples) {
      // 整段缓冲的流式响应没有可观测的增量生成阶段。所有可用样本都因
      // STREAM_BUFFERED 缺少该速度时，保留延迟结论并用其余可测样本降级
      // 计算，而不是把整个实验单元判为无效。其他原因的样本不足仍按错误处理。
      const bufferedUnavailable = formalValues.filter((observation) => (
        speedUnavailableBecauseBuffered(observation, metric)
      )).length
      const explainedByBufferedStream = bufferedUnavailable > 0
        && count + bufferedUnavailable >= policy.minimumFormalSamples
      if (!explainedByBufferedStream) {
        reasons.add({
          code: `INSUFFICIENT_${metric.toUpperCase()}_SPEED_SAMPLES`,
          severity: 'error',
          message: `可用于${metric === 'generation' ? '生成' : '吞吐'}速度损耗测算的样本不足，至少需要 ${policy.minimumFormalSamples} 条`,
        })
      }
    }
  }

  const completedBaselines = [...new Map(
    completed.map((group) => [group.groupId, group] as const),
  ).values()]
  const mimicaiServiceLatencyValues = completedBaselines.map(
    (group) => group.mimicaiProbeMilliseconds,
  )
  const gatewayEmptyLatencyValues = completedBaselines.map(
    (group) => group.gatewayProbeMilliseconds - group.mimicaiProbeMilliseconds,
  )
  const gatewayPayloadLatencyValues = completed.map(
    (group) => group.formalLatencyMilliseconds
      - group.plannedLatencyMilliseconds
      - group.gatewayProbeMilliseconds,
  )
  const gatewayLatencyValues = completed.map(
    (group) => group.formalLatencyMilliseconds
      - group.plannedLatencyMilliseconds
      - group.mimicaiProbeMilliseconds,
  )

  const speedLoss: SpeedLossEstimates = {
    generation: createRatioEstimate(generationSpeedLoss),
    throughput: createRatioEstimate(throughputSpeedLoss),
  }
  const validityReasons = reasons.values()

  return {
    validity: validityOf(validityReasons),
    validityReasons,
    methodologyVersion: policy.version,
    computedTime: input.computedTime ?? new Date().toISOString(),
    counts: {
      formalTotal: groups.length,
      formalSuccessful: formalSuccessful.length,
      formalFailed: groups.length - formalSuccessful.length,
      formalUsable,
      comparisonTotal: groups.length,
      comparisonComplete: completed.length,
      gatewayProbeTotal: gatewayProbes.length,
      gatewayProbeSuccessful: gatewayProbes.filter((probe) => probe.succeeded).length,
      gatewayProbeFailed: gatewayProbes.filter((probe) => !probe.succeeded).length,
      mimicaiProbeTotal: mimicaiProbes.length,
      mimicaiProbeSuccessful: mimicaiProbes.filter((probe) => probe.succeeded).length,
      mimicaiProbeFailed: mimicaiProbes.filter((probe) => !probe.succeeded).length,
    },
    mimicaiServiceLatency: createDurationEstimate(mimicaiServiceLatencyValues),
    gatewayEmptyLatency: createDurationEstimate(gatewayEmptyLatencyValues),
    gatewayPayloadLatency: createDurationEstimate(gatewayPayloadLatencyValues),
    gatewayLatency: createDurationEstimate(gatewayLatencyValues),
    speedLoss,
  }
}
