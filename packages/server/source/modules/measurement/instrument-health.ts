import type {
  MeasurementIssue,
  MeasurementValidity,
} from './types'

export interface InstrumentHealthPolicy {
  readonly version: string
  readonly eventLoopDelayWarningMilliseconds: number
  readonly eventLoopDelayErrorMilliseconds: number
  readonly timerDriftWarningMilliseconds: number
  readonly timerDriftErrorMilliseconds: number
  readonly writeLatencyWarningMilliseconds: number
  readonly writeLatencyErrorMilliseconds: number
  readonly queueDepthWarningRatio: number
  readonly memoryWarningRatio: number
  readonly memoryErrorRatio: number
  readonly cpuWarningPercent: number
}

export const DEFAULT_INSTRUMENT_HEALTH_POLICY: InstrumentHealthPolicy = Object.freeze({
  version: 'mimicai-instrument-health-v1',
  eventLoopDelayWarningMilliseconds: 50,
  eventLoopDelayErrorMilliseconds: 250,
  timerDriftWarningMilliseconds: 100,
  timerDriftErrorMilliseconds: 300,
  writeLatencyWarningMilliseconds: 500,
  writeLatencyErrorMilliseconds: 3_000,
  queueDepthWarningRatio: 0.75,
  memoryWarningRatio: 0.92,
  memoryErrorRatio: 0.98,
  cpuWarningPercent: 98,
})

export interface InstrumentSampleFacts {
  readonly role: string
  readonly runId: string | null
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
  readonly stage?: string | null
  readonly concurrency?: number | null
  readonly connectionMode?: string | null
  readonly startedTimeMilliseconds?: number | null
  readonly finishedTimeMilliseconds?: number | null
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

function matchesDeclaredScope(sample: InstrumentSampleFacts, scope: InstrumentHealthScope): boolean | null {
  const metadata = sample.metadata
  if (metadata === null) return null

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

  const startedTimeMilliseconds = scope.startedTimeMilliseconds ?? null
  const finishedTimeMilliseconds = scope.finishedTimeMilliseconds ?? null
  if (startedTimeMilliseconds === null && finishedTimeMilliseconds === null) return true

  const recordedMilliseconds = sample.recordedTime.getTime()
  if (!Number.isFinite(recordedMilliseconds)) return false
  if (startedTimeMilliseconds !== null && recordedMilliseconds < startedTimeMilliseconds) return false
  if (finishedTimeMilliseconds !== null && recordedMilliseconds > finishedTimeMilliseconds) return false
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
      `仪器样本缓冲溢出，丢弃 ${Math.max(instrumentBufferDroppedCount, instrumentBufferOverflowCount)} 条样本，当前实验单元不可归因`,
    ))
  }
  if (queueOverflowCount > 0 || queueDroppedCount > 0) {
    issues.push(issue(
      'INSTRUMENT_QUEUE_OVERFLOW',
      'error',
      `观测队列溢出，丢弃 ${Math.max(queueDroppedCount, queueOverflowCount)} 条观测，当前实验单元不可归因`,
    ))
  }
  if (writeFailureCount > 0) {
    issues.push(issue(
      'OBSERVATION_WRITE_FAILED',
      'error',
      `观测批量写入失败 ${writeFailureCount} 次`,
    ))
  }
  if (eventLoopDelayMilliseconds !== null && eventLoopDelayMilliseconds >= policy.eventLoopDelayErrorMilliseconds) {
    issues.push(issue(
      'INSTRUMENT_EVENT_LOOP_BLOCKED',
      'error',
      `事件循环 P95 延迟 ${eventLoopDelayMilliseconds.toFixed(1)}ms，超过 ${policy.eventLoopDelayErrorMilliseconds}ms 上限`,
    ))
  } else if (eventLoopDelayMilliseconds !== null && eventLoopDelayMilliseconds >= policy.eventLoopDelayWarningMilliseconds) {
    issues.push(issue(
      'INSTRUMENT_EVENT_LOOP_LAG',
      'warning',
      `事件循环 P95 延迟 ${eventLoopDelayMilliseconds.toFixed(1)}ms，接近测量环境上限`,
    ))
  }
  if (timerDriftMilliseconds !== null && timerDriftMilliseconds >= policy.timerDriftErrorMilliseconds) {
    issues.push(issue(
      'INSTRUMENT_TIMER_DRIFT',
      'error',
      `调度定时器漂移 ${timerDriftMilliseconds.toFixed(1)}ms，超过 ${policy.timerDriftErrorMilliseconds}ms 上限`,
    ))
  } else if (timerDriftMilliseconds !== null && timerDriftMilliseconds >= policy.timerDriftWarningMilliseconds) {
    issues.push(issue(
      'INSTRUMENT_TIMER_DRIFT_WARNING',
      'warning',
      `调度定时器漂移 ${timerDriftMilliseconds.toFixed(1)}ms，接近测量环境上限`,
    ))
  }
  if (writeLatencyMilliseconds !== null && writeLatencyMilliseconds >= policy.writeLatencyErrorMilliseconds) {
    issues.push(issue(
      'OBSERVATION_WRITE_SLOW',
      'error',
      `观测批量写入耗时 ${writeLatencyMilliseconds.toFixed(1)}ms，超过 ${policy.writeLatencyErrorMilliseconds}ms 上限`,
    ))
  } else if (writeLatencyMilliseconds !== null && writeLatencyMilliseconds >= policy.writeLatencyWarningMilliseconds) {
    issues.push(issue(
      'OBSERVATION_WRITE_SLOW_WARNING',
      'warning',
      `观测批量写入耗时 ${writeLatencyMilliseconds.toFixed(1)}ms，接近测量环境上限`,
    ))
  }
  if (queueDepth !== null && queueCapacity !== null && queueCapacity > 0) {
    const ratio = queueDepth / queueCapacity
    if (ratio >= policy.queueDepthWarningRatio) {
      issues.push(issue(
        'OBSERVATION_QUEUE_PRESSURE',
        'warning',
        `观测队列使用率达到 ${(ratio * 100).toFixed(0)}%，可能影响发压稳定性`,
      ))
    }
  }
  if (memoryUsedRatio !== null && memoryUsedRatio >= policy.memoryErrorRatio) {
    issues.push(issue(
      'INSTRUMENT_MEMORY_EXHAUSTED',
      'error',
      `进程堆内存使用率达到 ${(memoryUsedRatio * 100).toFixed(0)}%`,
    ))
  } else if (memoryUsedRatio !== null && memoryUsedRatio >= policy.memoryWarningRatio) {
    issues.push(issue(
      'INSTRUMENT_MEMORY_PRESSURE',
      'warning',
      `进程堆内存使用率达到 ${(memoryUsedRatio * 100).toFixed(0)}%，接近上限`,
    ))
  }
  if (cpuPercent !== null && cpuPercent >= policy.cpuWarningPercent) {
    issues.push(issue(
      'INSTRUMENT_CPU_PRESSURE',
      'warning',
      `进程 CPU 使用率达到 ${cpuPercent.toFixed(0)}%`,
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
