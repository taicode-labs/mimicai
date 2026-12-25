import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

import type {
  InstrumentationService,
  InstrumentCaptureScope,
} from '@modules/instrumentation'
import { instrumentationService } from '@modules/instrumentation'
import { measurementUnitKey } from '@modules/measurement'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type {
  ObservationWriteRecord,
  PersistedObservationBatch,
  PersistObservationInput,
} from './persistence'
import { persistObservationBatch } from './persistence'

export interface ObservationPipelineOptions {
  readonly capacity: number
  readonly batchSize: number
  readonly flushIntervalMilliseconds: number
  readonly pressureRatio?: number
  readonly maxWriteAttempts?: number
  readonly writer?: (
    db: Database,
    records: readonly ObservationWriteRecord[],
  ) => Promise<PersistedObservationBatch>
}

export interface ObservationEnqueueResult {
  readonly accepted: boolean
  readonly queueDepth: number
  readonly capacity: number
  readonly reason: 'overflow' | null
}

export interface ObservationPipelineFlushResult {
  readonly flushed: number
  readonly batches: number
  readonly overflowed: number
  readonly dropped: number
  readonly maxQueueDepth: number
  readonly durationMilliseconds: number
  readonly lastWriteLatencyMilliseconds: number | null
}

export interface ObservationPipelineStats {
  readonly queueDepth: number
  readonly capacity: number
  readonly peakQueueDepth: number
  readonly totalAccepted: number
  readonly totalOverflowed: number
  readonly totalDropped: number
  readonly writeFailures: number
}

const DEFAULT_OBSERVATION_PIPELINE_OPTIONS = {
  capacity: 10_000,
  batchSize: 100,
  flushIntervalMilliseconds: 50,
  pressureRatio: 0.8,
} as const

export type ObservationPipeline = ReturnType<typeof createObservationPipeline>

export function observationQueueCanAdmit(queueDepth: number, capacity: number, reserve: number, pressureRatio: number): boolean {
  return queueDepth + reserve <= Math.floor(capacity * pressureRatio)
}

interface QueuedObservation extends ObservationWriteRecord {
  readonly scope: InstrumentCaptureScope
  readonly scopeKey: string
  readonly input: PersistObservationInput
}

interface OverflowScope {
  readonly scope: InstrumentCaptureScope
  count: number
}

interface BoundedObservationQueue {
  readonly capacity: number
  depth(): number
  push(item: QueuedObservation): boolean
  peekBatch(limit: number): QueuedObservation[]
  discard(count: number): void
}

function createBoundedQueue(capacity: number): BoundedObservationQueue {
  const items: QueuedObservation[] = []
  let head = 0

  return {
    capacity,
    depth: () => items.length - head,
    push(item) {
      if (items.length - head >= capacity) return false
      items.push(item)
      return true
    },
    peekBatch(limit) {
      return items.slice(head, head + Math.max(0, limit))
    },
    discard(count) {
      head += Math.max(0, count)
      if (head > 1_024 && head * 2 >= items.length) {
        items.splice(0, head)
        head = 0
      }
    },
  }
}

function scopeOf(input: PersistObservationInput): InstrumentCaptureScope {
  const context = input.result.context
  return {
    ...(input.executionId === undefined ? {} : { executionId: input.executionId }),
    ...(input.monitorId === undefined ? {} : { monitorId: input.monitorId }),
    context: {
      stage: context.stage,
      concurrency: context.concurrency,
      connectionMode: context.connectionMode,
      ...(input.comparisonGroup === undefined
        ? {}
        : {
            comparisonGroupId: input.comparisonGroup.id,
            comparisonGroupPurpose: input.comparisonGroup.purpose,
          }),
      ...(input.executionId === undefined || input.phase === 'Probe'
        ? {}
        : { unitKey: measurementUnitKey(context) }),
    },
  }
}

function scopeIdentity(scope: InstrumentCaptureScope): string {
  return [
    scope.executionId === undefined ? '' : `run:${scope.executionId}`,
    scope.monitorId === undefined ? '' : `monitor:${scope.monitorId}`,
    scope.context?.stage ?? '',
    scope.context?.concurrency === null || scope.context?.concurrency === undefined
      ? ''
      : String(scope.context.concurrency),
    scope.context?.connectionMode ?? '',
    scope.context?.unitKey ?? '',
    scope.context?.comparisonGroupId ?? '',
    scope.context?.comparisonGroupPurpose ?? '',
  ].join('|')
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref()
  })
}

export function createObservationPipeline(db: Database, instrumentation: InstrumentationService, options: ObservationPipelineOptions) {
  if (!Number.isInteger(options.capacity) || options.capacity <= 0) {
    throw new RangeError('观测队列容量必须为正整数')
  }
  if (!Number.isInteger(options.batchSize) || options.batchSize <= 0) {
    throw new RangeError('观测批量写入大小必须为正整数')
  }
  if (!Number.isInteger(options.flushIntervalMilliseconds) || options.flushIntervalMilliseconds < 10) {
    throw new RangeError('观测自动刷新间隔不能小于 10ms')
  }
  const pressureRatio = options.pressureRatio ?? DEFAULT_OBSERVATION_PIPELINE_OPTIONS.pressureRatio
  if (!Number.isFinite(pressureRatio) || pressureRatio <= 0 || pressureRatio >= 1) {
    throw new RangeError('观测队列压力阈值必须在 0 和 1 之间')
  }

  const writer = options.writer ?? persistObservationBatch
  const maxWriteAttempts = options.maxWriteAttempts ?? 3
  const queue = createBoundedQueue(options.capacity)
  const overflowScopes = new Map<string, OverflowScope>()

  let peakQueueDepth = 0
  let totalAccepted = 0
  let totalOverflowed = 0
  let totalDropped = 0
  let reportedOverflowed = 0
  let reportedDropped = 0
  let writeFailures = 0
  let autoFlushTimer: NodeJS.Timeout | null = null
  let flushPromise: Promise<ObservationPipelineFlushResult> | null = null
  let disposed = false

  function scheduleFlush(delayMilliseconds: number): void {
    if (disposed || autoFlushTimer !== null) return
    autoFlushTimer = setTimeout(() => {
      autoFlushTimer = null
      void flush().catch((error: unknown) => {
        console.error('[observation-pipeline] automatic flush failed', { error })
        scheduleFlush(options.flushIntervalMilliseconds)
      })
    }, delayMilliseconds)
    autoFlushTimer.unref()
  }

  function canAdmit(reserve = 1): boolean {
    if (!Number.isInteger(reserve) || reserve <= 0) {
      throw new RangeError('观测队列预留容量必须为正整数')
    }
    return observationQueueCanAdmit(
      queue.depth(),
      queue.capacity,
      reserve,
      pressureRatio,
    )
  }

  function recordOverflow(scope: InstrumentCaptureScope, scopeKey: string): void {
    totalDropped += 1
    const existing = overflowScopes.get(scopeKey)
    if (existing === undefined) {
      overflowScopes.set(scopeKey, { scope, count: 1 })
    } else {
      existing.count += 1
    }
  }

  function enqueue(input: PersistObservationInput): ObservationEnqueueResult {
    const scope = scopeOf(input)
    const scopeKey = scopeIdentity(scope)
    const item: QueuedObservation = {
      id: randomUUID(),
      input,
      scope,
      scopeKey,
    }
    if (!queue.push(item)) {
      totalOverflowed += 1
      recordOverflow(scope, scopeKey)
      return {
        accepted: false,
        queueDepth: queue.depth(),
        capacity: queue.capacity,
        reason: 'overflow',
      }
    }

    totalAccepted += 1
    peakQueueDepth = Math.max(peakQueueDepth, queue.depth())
    scheduleFlush(queue.depth() >= options.batchSize ? 0 : options.flushIntervalMilliseconds)
    return {
      accepted: true,
      queueDepth: queue.depth(),
      capacity: queue.capacity,
      reason: null,
    }
  }

  async function writeWithRetry(records: readonly ObservationWriteRecord[]): Promise<PersistedObservationBatch> {
    let lastError: unknown
    for (let attempt = 1; attempt <= maxWriteAttempts; attempt += 1) {
      try {
        return await writer(db, records)
      } catch (error) {
        lastError = error
        if (attempt < maxWriteAttempts) {
          await delay(25 * attempt)
        }
      }
    }
    throw lastError
  }

  function captureBatchScopes(batch: readonly QueuedObservation[], writeLatencyMilliseconds: number, writeFailureCount: number): void {
    const scopes = new Map<string, InstrumentCaptureScope>()
    for (const item of batch) scopes.set(item.scopeKey, item.scope)

    for (const [scopeKey, scope] of scopes) {
      const overflow = overflowScopes.get(scopeKey)
      if (overflow !== undefined) overflowScopes.delete(scopeKey)
      instrumentation.capture(scope, {
        queueDepth: peakQueueDepth,
        queueCapacity: queue.capacity,
        writeLatencyMilliseconds,
        batchSize: batch.length,
        queueOverflowCount: overflow?.count ?? 0,
        queueDroppedCount: overflow?.count ?? 0,
        writeFailureCount,
      })
    }
  }

  function capturePendingOverflow(writeLatencyMilliseconds: number | null): void {
    if (overflowScopes.size === 0) return
    for (const { scope, count } of overflowScopes.values()) {
      instrumentation.capture(scope, {
        queueDepth: peakQueueDepth,
        queueCapacity: queue.capacity,
        writeLatencyMilliseconds,
        queueOverflowCount: count,
        queueDroppedCount: count,
      })
    }
    overflowScopes.clear()
  }

  async function runFlush(targetCount: number): Promise<ObservationPipelineFlushResult> {
    const startedMilliseconds = performance.now()
    let remaining = Math.min(targetCount, queue.depth())
    let flushed = 0
    let batches = 0
    let lastWriteLatencyMilliseconds: number | null = null

    while (remaining > 0) {
      const batch = queue.peekBatch(Math.min(options.batchSize, remaining))
      if (batch.length === 0) break
      const writeStartedMilliseconds = performance.now()
      try {
        await writeWithRetry(batch)
      } catch (error) {
        const writeLatencyMilliseconds = Math.max(0, performance.now() - writeStartedMilliseconds)
        writeFailures += 1
        captureBatchScopes(batch, writeLatencyMilliseconds, 1)
        capturePendingOverflow(writeLatencyMilliseconds)
        throw error
      }
      const writeLatencyMilliseconds = Math.max(0, performance.now() - writeStartedMilliseconds)
      queue.discard(batch.length)
      remaining -= batch.length
      flushed += batch.length
      batches += 1
      lastWriteLatencyMilliseconds = writeLatencyMilliseconds
      captureBatchScopes(batch, writeLatencyMilliseconds, 0)
    }

    capturePendingOverflow(lastWriteLatencyMilliseconds)
    const maxQueueDepth = peakQueueDepth
    peakQueueDepth = queue.depth()

    const overflowed = totalOverflowed - reportedOverflowed
    const dropped = totalDropped - reportedDropped
    reportedOverflowed = totalOverflowed
    reportedDropped = totalDropped

    return {
      flushed,
      batches,
      overflowed,
      dropped,
      maxQueueDepth,
      durationMilliseconds: Math.max(0, performance.now() - startedMilliseconds),
      lastWriteLatencyMilliseconds,
    }
  }

  async function flush(): Promise<ObservationPipelineFlushResult> {
    if (flushPromise !== null) {
      const result = await flushPromise
      if (queue.depth() === 0) return result
      return flush()
    }

    if (autoFlushTimer !== null) {
      clearTimeout(autoFlushTimer)
      autoFlushTimer = null
    }

    const targetCount = queue.depth()
    if (targetCount === 0 && overflowScopes.size === 0) {
      return {
        flushed: 0,
        batches: 0,
        overflowed: 0,
        dropped: 0,
        maxQueueDepth: peakQueueDepth,
        durationMilliseconds: 0,
        lastWriteLatencyMilliseconds: null,
      }
    }

    flushPromise = runFlush(targetCount).finally(() => {
      flushPromise = null
    })
    return flushPromise
  }

  async function dispose(): Promise<void> {
    disposed = true
    if (autoFlushTimer !== null) {
      clearTimeout(autoFlushTimer)
      autoFlushTimer = null
    }
    await flush()
  }

  return {
    capacity: options.capacity,
    batchSize: options.batchSize,
    flushIntervalMilliseconds: options.flushIntervalMilliseconds,
    canAdmit,
    enqueue,
    flush,
    dispose,
    stats(): ObservationPipelineStats {
      return {
        queueDepth: queue.depth(),
        capacity: queue.capacity,
        peakQueueDepth,
        totalAccepted,
        totalOverflowed,
        totalDropped,
        writeFailures,
      }
    },
  }
}

export const observationPipelineService = defineService({
  name: 'observationPipeline',
  uses: [databaseStore, instrumentationService] as const,
  create: (ctx) => createObservationPipeline(
    ctx.stores.database,
    ctx.services.instrumentation,
    DEFAULT_OBSERVATION_PIPELINE_OPTIONS,
  ),
  async dispose(service) {
    await service.dispose()
  },
})
