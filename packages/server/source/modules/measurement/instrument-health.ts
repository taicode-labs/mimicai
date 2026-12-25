import type {
  MeasurementIssue,
  MeasurementValidity,
} from './types'

export interface InstrumentHealthPolicy {
  readonly version: string
}

export const DEFAULT_INSTRUMENT_HEALTH_POLICY: InstrumentHealthPolicy = Object.freeze({
  version: 'mimicai-instrument-health-v2',
})

export interface InstrumentSampleFacts {
  readonly role: string
  readonly executionId: string | null
  readonly monitorId: string | null
  readonly recordedTime: Date
  readonly eventLoopDelayMilliseconds: number | null
  readonly timerDriftMilliseconds: number | null
  readonly queueDepth: number | null
  readonly writeLatencyMilliseconds: number | null
  readonly metadata: Record<string, unknown> | null
}

export interface InstrumentHealthScope {
  readonly unitKey?: string | null
  readonly comparisonGroupIds?: readonly string[]
  readonly stage?: string | null
  readonly concurrency?: number | null
  readonly connectionMode?: string | null
  readonly startedEpochMilliseconds?: number | null
  readonly finishedEpochMilliseconds?: number | null
}

export interface InstrumentHealthMetrics {
  readonly eventLoopDelayMilliseconds: number | null
  readonly timerDriftMilliseconds: number | null
  readonly writeLatencyMilliseconds: number | null
  readonly queueDepth: number | null
  readonly queueCapacity: number | null
  readonly queueOverflowCount: number
  readonly queueDroppedCount: number
  readonly writeFailureCount: number
  readonly instrumentBufferOverflowCount: number
  readonly instrumentBufferDroppedCount: number
  readonly memoryUsedRatio: number | null
  readonly cpuPercent: number | null
}

export interface InstrumentHealthResult {
  readonly policyVersion: string
  readonly validity: MeasurementValidity
  readonly issues: readonly MeasurementIssue[]
  readonly sampleCount: number
  readonly metrics: InstrumentHealthMetrics
}

const DATA_LOSS_METADATA_KEYS = [
  'queueOverflowCount',
  'queueDroppedCount',
  'writeFailureCount',
  'instrumentBufferOverflowCount',
  'instrumentBufferDroppedCount',
] as const

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nonNegative(value: unknown): number | null {
  const number = finiteNumber(value)
  return number !== null && number >= 0 ? number : null
}

function maximum(current: number | null, candidate: number | null): number | null {
  if (candidate === null) return current
  if (current === null) return candidate
  return Math.max(current, candidate)
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function hasDataLossSignal(metadata: Record<string, unknown>): boolean {
  return DATA_LOSS_METADATA_KEYS.some((key) => (nonNegative(metadata[key]) ?? 0) > 0)
}

function matchesDeclaredScope(sample: InstrumentSampleFacts, scope: InstrumentHealthScope): boolean | null {
  const metadata = sample.metadata
  if (metadata === null) return null

  if (scope.comparisonGroupIds !== undefined) {
    const comparisonGroupId = typeof metadata.comparisonGroupId === 'string'
      ? metadata.comparisonGroupId
      : null
    if (comparisonGroupId !== null) {
      return scope.comparisonGroupIds.includes(comparisonGroupId)
    }
    if (hasDataLossSignal(metadata)) return false
  }

  if (typeof metadata.unitKey === 'string') {
    return scope.unitKey === undefined || scope.unitKey === null
      ? true
      : metadata.unitKey === scope.unitKey
  }

  const declaresContext = hasOwn(metadata, 'stage')
    || hasOwn(metadata, 'concurrency')
    || hasOwn(metadata, 'connectionMode')
  if (!declaresContext) return null

  if (
    hasOwn(metadata, 'stage')
    && scope.stage !== undefined
    && scope.stage !== null
    && metadata.stage !== scope.stage
  ) {
    return false
  }
  if (
    hasOwn(metadata, 'concurrency')
    && scope.concurrency !== undefined
    && scope.concurrency !== null
    && metadata.concurrency !== scope.concurrency
  ) {
    return false
  }
  if (
    hasOwn(metadata, 'connectionMode')
    && scope.connectionMode !== undefined
    && scope.connectionMode !== null
    && metadata.connectionMode !== scope.connectionMode
  ) {
    return false
  }
  return true
}

export function instrumentSampleMatchesScope(sample: InstrumentSampleFacts, scope: InstrumentHealthScope): boolean {
  const declared = matchesDeclaredScope(sample, scope)
  if (declared !== null) return declared

  const startedEpochMilliseconds = scope.startedEpochMilliseconds ?? null
  const finishedEpochMilliseconds = scope.finishedEpochMilliseconds ?? null
  if (startedEpochMilliseconds === null && finishedEpochMilliseconds === null) return true

  const recordedMilliseconds = sample.recordedTime.getTime()
  if (!Number.isFinite(recordedMilliseconds)) return false
  if (startedEpochMilliseconds !== null && recordedMilliseconds < startedEpochMilliseconds) return false
  if (finishedEpochMilliseconds !== null && recordedMilliseconds > finishedEpochMilliseconds) return false
  return true
}

export function instrumentSamplesForScope(samples: readonly InstrumentSampleFacts[], scope: InstrumentHealthScope): InstrumentSampleFacts[] {
  return samples.filter((sample) => instrumentSampleMatchesScope(sample, scope))
}

function issue(code: string, severity: MeasurementIssue['severity'], message: string): MeasurementIssue {
  return { code, severity, message }
}

export function evaluateInstrumentHealth(samples: readonly InstrumentSampleFacts[], policy: InstrumentHealthPolicy = DEFAULT_INSTRUMENT_HEALTH_POLICY): InstrumentHealthResult {
  let eventLoopDelayMilliseconds: number | null = null
  let timerDriftMilliseconds: number | null = null
  let writeLatencyMilliseconds: number | null = null
  let queueDepth: number | null = null
  let queueCapacity: number | null = null
  let queueOverflowCount = 0
  let queueDroppedCount = 0
  let writeFailureCount = 0
  let instrumentBufferOverflowCount = 0
  let instrumentBufferDroppedCount = 0
  let memoryUsedRatio: number | null = null
  let cpuPercent: number | null = null

  for (const sample of samples) {
    eventLoopDelayMilliseconds = maximum(eventLoopDelayMilliseconds, nonNegative(sample.eventLoopDelayMilliseconds))
    timerDriftMilliseconds = maximum(timerDriftMilliseconds, nonNegative(sample.timerDriftMilliseconds))
    writeLatencyMilliseconds = maximum(writeLatencyMilliseconds, nonNegative(sample.writeLatencyMilliseconds))
    queueDepth = maximum(queueDepth, nonNegative(sample.queueDepth))
    const metadata = sample.metadata ?? {}
    queueCapacity = maximum(queueCapacity, nonNegative(metadata.queueCapacity))
    queueOverflowCount += nonNegative(metadata.queueOverflowCount) ?? 0
    queueDroppedCount += nonNegative(metadata.queueDroppedCount) ?? 0
    writeFailureCount += nonNegative(metadata.writeFailureCount) ?? 0
    instrumentBufferOverflowCount = Math.max(
      instrumentBufferOverflowCount,
      nonNegative(metadata.instrumentBufferOverflowCount) ?? 0,
    )
    instrumentBufferDroppedCount = Math.max(
      instrumentBufferDroppedCount,
      nonNegative(metadata.instrumentBufferDroppedCount) ?? 0,
    )
    memoryUsedRatio = maximum(memoryUsedRatio, nonNegative(metadata.memoryUsedRatio))
    cpuPercent = maximum(cpuPercent, nonNegative(metadata.cpuPercent))
  }

  const issues: MeasurementIssue[] = []
  if (instrumentBufferOverflowCount > 0 || instrumentBufferDroppedCount > 0) {
    issues.push(issue(
      'INSTRUMENT_BUFFER_OVERFLOW',
      'error',
      `仪器样本缓冲溢出，丢弃 ${Math.max(instrumentBufferDroppedCount, instrumentBufferOverflowCount)} 条样本，当前测量单元损耗结果不可用`,
    ))
  }
  if (queueOverflowCount > 0 || queueDroppedCount > 0) {
    issues.push(issue(
      'INSTRUMENT_QUEUE_OVERFLOW',
      'error',
      `观测队列溢出，丢弃 ${Math.max(queueDroppedCount, queueOverflowCount)} 条观测，当前测量单元损耗结果不可用`,
    ))
  }
  if (writeFailureCount > 0) {
    issues.push(issue(
      'OBSERVATION_WRITE_FAILED',
      'error',
      `观测批量写入失败 ${writeFailureCount} 次`,
    ))
  }
  const validity: MeasurementValidity = issues.some((item) => item.severity === 'error')
    ? 'invalid'
    : issues.length > 0
      ? 'degraded'
      : 'valid'

  return {
    policyVersion: policy.version,
    validity,
    issues,
    sampleCount: samples.length,
    metrics: {
      eventLoopDelayMilliseconds,
      timerDriftMilliseconds,
      writeLatencyMilliseconds,
      queueDepth,
      queueCapacity,
      queueOverflowCount,
      queueDroppedCount,
      writeFailureCount,
      instrumentBufferOverflowCount,
      instrumentBufferDroppedCount,
      memoryUsedRatio,
      cpuPercent,
    },
  }
}
