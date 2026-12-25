import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import {
  createEventLoopSampler,
  type EventLoopSamplerSnapshot,
} from './sampler'

export interface InstrumentContext {
  readonly stage?: string | null
  readonly concurrency?: number | null
  readonly connectionMode?: string | null
  readonly unitKey?: string | null
  readonly comparisonGroupId?: string | null
  readonly comparisonGroupPurpose?: string | null
}

export interface InstrumentCaptureScope {
  readonly executionId?: string
  readonly monitorId?: string
  readonly context?: InstrumentContext
}

export interface InstrumentCaptureOverrides {
  readonly queueDepth?: number | null
  readonly queueCapacity?: number | null
  readonly writeLatencyMilliseconds?: number | null
  readonly timerDriftMilliseconds?: number | null
  readonly queueOverflowCount?: number | null
  readonly queueDroppedCount?: number | null
  readonly writeFailureCount?: number | null
  readonly batchSize?: number | null
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface InstrumentScopeHandle {
  setContext(context: InstrumentContext): void
  end(): void
}

export interface InstrumentationOptions {
  readonly role: string
  readonly sampleIntervalMilliseconds: number
  readonly batchSize?: number
  readonly bufferCapacity?: number
}

const DEFAULT_INSTRUMENTATION_OPTIONS = {
  role: 'combined',
  sampleIntervalMilliseconds: 1_000,
} as const

export type InstrumentationService = ReturnType<typeof createInstrumentationService>

interface BufferOverflowScope {
  readonly scope: InstrumentCaptureScope
  count: number
}

function definedEntries(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) result[key] = value
  }
  return result
}

function scopeMetadata(scope: InstrumentCaptureScope): Record<string, unknown> {
  const context = scope.context ?? {}
  return definedEntries({
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    unitKey: context.unitKey,
    comparisonGroupId: context.comparisonGroupId,
    comparisonGroupPurpose: context.comparisonGroupPurpose,
  })
}

function sampleScopeKey(sample: Prisma.InstrumentSampleCreateManyInput): string | null {
  if (sample.executionId !== null && sample.executionId !== undefined) return `run:${sample.executionId}`
  if (sample.monitorId !== null && sample.monitorId !== undefined) return `monitor:${sample.monitorId}`
  return null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createInstrumentationService(db: Database, options: InstrumentationOptions) {
  const sampler = createEventLoopSampler()
  const processId = String(process.pid)
  const sampleBatchSize = options.batchSize ?? 500
  const bufferCapacity = options.bufferCapacity ?? 10_000
  if (!Number.isInteger(bufferCapacity) || bufferCapacity <= 0) {
    throw new RangeError('仪器样本缓冲容量必须为正整数')
  }
  const activeExecutions = new Map<string, InstrumentContext>()
  const activeMonitors = new Map<string, InstrumentContext>()
  const pending: Prisma.InstrumentSampleCreateManyInput[] = []
  const bufferOverflowByScope = new Map<string, BufferOverflowScope>()

  let timer: NodeJS.Timeout | null = null
  let flushTimer: NodeJS.Timeout | null = null
  let nextScheduledMilliseconds: number | null = null
  let flushPromise: Promise<void> | null = null
  let started = false
  let bufferOverflowCount = 0
  let bufferDroppedCount = 0
  let flushFailureCount = 0
  let latestTimerDriftMilliseconds: number | null = null

  function mergeMeasurementMetadata(snapshot: EventLoopSamplerSnapshot, context: InstrumentContext | undefined, overrides: InstrumentCaptureOverrides, bufferOverflowCountForScope: number | undefined): Prisma.InputJsonValue {
    return definedEntries({
      ...snapshot.metadata,
      ...scopeMetadata({ context }),
      queueDepth: overrides.queueDepth,
      queueCapacity: overrides.queueCapacity,
      writeLatencyMilliseconds: overrides.writeLatencyMilliseconds,
      timerDriftMilliseconds: overrides.timerDriftMilliseconds,
      queueOverflowCount: overrides.queueOverflowCount,
      queueDroppedCount: overrides.queueDroppedCount,
      writeFailureCount: overrides.writeFailureCount,
      batchSize: overrides.batchSize,
      instrumentBufferOverflowCount: bufferOverflowCountForScope,
      instrumentBufferDroppedCount: bufferOverflowCountForScope === undefined
        ? undefined
        : bufferDroppedCount,
      ...(overrides.metadata ?? {}),
    }) as Prisma.InputJsonValue
  }

  function buildSample(scope: InstrumentCaptureScope, snapshot: EventLoopSamplerSnapshot, overrides: InstrumentCaptureOverrides, recordedTime: Date): Prisma.InstrumentSampleCreateManyInput {
    if (scope.executionId !== undefined && scope.monitorId !== undefined) {
      throw new Error('Instrument sample cannot belong to both run and monitor')
    }
    const context = scope.context
      ?? (scope.executionId !== undefined
        ? activeExecutions.get(scope.executionId)
        : scope.monitorId === undefined
          ? undefined
          : activeMonitors.get(scope.monitorId))
    const hasComparisonGroup = typeof context?.comparisonGroupId === 'string'
      && context.comparisonGroupId.length > 0
    const timerDriftMilliseconds = overrides.timerDriftMilliseconds !== undefined
      ? overrides.timerDriftMilliseconds
      : hasComparisonGroup
        ? latestTimerDriftMilliseconds
        : null
    return {
      id: randomUUID(),
      role: options.role,
      processId,
      executionId: scope.executionId ?? null,
      monitorId: scope.monitorId ?? null,
      recordedTime,
      eventLoopDelayMilliseconds: snapshot.eventLoopDelayMilliseconds,
      timerDriftMilliseconds,
      queueDepth: overrides.queueDepth ?? null,
      writeLatencyMilliseconds: overrides.writeLatencyMilliseconds ?? null,
      metadata: mergeMeasurementMetadata(
        snapshot,
        context,
        overrides,
        scope.executionId === undefined && scope.monitorId === undefined
          ? undefined
          : bufferOverflowByScope.get(
              scope.executionId === undefined
                ? `monitor:${scope.monitorId}`
                : `run:${scope.executionId}`,
            )?.count,
      ),
    }
  }

  function scheduleFlush(delayMilliseconds = 25): void {
    if (flushTimer !== null || pending.length === 0) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      void flush().catch((error: unknown) => {
        console.error('[instrumentation] failed to flush samples', { error })
      })
    }, delayMilliseconds)
    flushTimer.unref()
  }

  function overflowScopes(sample: Prisma.InstrumentSampleCreateManyInput): Map<string, InstrumentCaptureScope> {
    const scopes = new Map<string, InstrumentCaptureScope>()
    for (const [executionId, context] of activeExecutions) {
      scopes.set(`run:${executionId}`, { executionId, context })
    }
    for (const [monitorId, context] of activeMonitors) {
      scopes.set(`monitor:${monitorId}`, { monitorId, context })
    }
    if (sample.executionId !== null && sample.executionId !== undefined) {
      const scopeKey = `run:${sample.executionId}`
      if (!scopes.has(scopeKey)) scopes.set(scopeKey, { executionId: sample.executionId })
    }
    if (sample.monitorId !== null && sample.monitorId !== undefined) {
      const scopeKey = `monitor:${sample.monitorId}`
      if (!scopes.has(scopeKey)) scopes.set(scopeKey, { monitorId: sample.monitorId })
    }
    return scopes
  }

  function recordBufferOverflow(sample: Prisma.InstrumentSampleCreateManyInput): void {
    bufferOverflowCount += 1
    bufferDroppedCount += 1
    for (const [scopeKey, scope] of overflowScopes(sample)) {
      const existing = bufferOverflowByScope.get(scopeKey)
      if (existing === undefined) {
        bufferOverflowByScope.set(scopeKey, { scope, count: 1 })
      } else {
        existing.count += 1
      }
    }

    const scopeKey = sampleScopeKey(sample)
    const overflowCount = scopeKey === null
      ? bufferOverflowCount
      : bufferOverflowByScope.get(scopeKey)?.count ?? 0
    const metadata = sample.metadata
    if (metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata)) {
      sample.metadata = {
        ...metadata,
        instrumentBufferOverflowCount: overflowCount,
        instrumentBufferDroppedCount: bufferDroppedCount,
      } as Prisma.InputJsonValue
    }
  }

  function enqueueSample(sample: Prisma.InstrumentSampleCreateManyInput): void {
    if (pending.length >= bufferCapacity) {
      pending.splice(0, pending.length - bufferCapacity + 1)
      recordBufferOverflow(sample)
      console.error('[instrumentation] sample buffer overflow; dropped oldest samples', {
        overflowCount: bufferOverflowCount,
        droppedCount: bufferDroppedCount,
      })
    }
    pending.push(sample)
    if (pending.length >= sampleBatchSize) {
      void flush().catch((error: unknown) => {
        console.error('[instrumentation] failed to flush full sample batch', { error })
      })
    } else {
      scheduleFlush()
    }
  }

  function capture(scope: InstrumentCaptureScope = {}, overrides: InstrumentCaptureOverrides = {}): void {
    const snapshot = sampler.current()
    enqueueSample(buildSample(scope, snapshot, overrides, new Date()))
  }

  function beginExecution(executionId: string, initialContext: InstrumentContext = {}): InstrumentScopeHandle {
    activeExecutions.set(executionId, initialContext)
    capture({ executionId, context: initialContext })
    return {
      setContext(context) {
        if (activeExecutions.has(executionId)) activeExecutions.set(executionId, context)
      },
      end() {
        capture({ executionId, context: activeExecutions.get(executionId) ?? {} })
        activeExecutions.delete(executionId)
      },
    }
  }

  function beginMonitor(monitorId: string, initialContext: InstrumentContext = {}): InstrumentScopeHandle {
    activeMonitors.set(monitorId, initialContext)
    capture({ monitorId, context: initialContext })
    return {
      setContext(context) {
        if (activeMonitors.has(monitorId)) activeMonitors.set(monitorId, context)
      },
      end() {
        capture({ monitorId, context: activeMonitors.get(monitorId) ?? {} })
        activeMonitors.delete(monitorId)
      },
    }
  }

  async function flush(): Promise<void> {
    if (flushPromise !== null) {
      await flushPromise
      if (pending.length > 0) await flush()
      return
    }
    if (pending.length === 0 && bufferOverflowByScope.size === 0) return

    async function writeWithRetry(samples: Prisma.InstrumentSampleCreateManyInput[]): Promise<void> {
      let lastError: unknown
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const monitorIds = [...new Set(samples.flatMap((sample) => (
            sample.monitorId === undefined || sample.monitorId === null
              ? []
              : [sample.monitorId]
          )))]
          await db.$transaction(async (tx) => {
            await tx.instrumentSample.createMany({
              data: samples,
              skipDuplicates: true,
            })
            if (monitorIds.length > 0) {
              await tx.monitor.updateMany({
                where: { id: { in: monitorIds } },
                data: { analysisSourceRevision: { increment: 1 } },
              })
            }
          })
          lastError = undefined
          break
        } catch (error) {
          lastError = error
          if (attempt < 3) await delay(25 * attempt)
        }
      }
      if (lastError !== undefined) {
        flushFailureCount += 1
        throw lastError
      }
    }

    flushPromise = (async () => {
      while (pending.length > 0) {
        const batch = pending.slice(0, sampleBatchSize)
        await writeWithRetry(batch)
        pending.splice(0, batch.length)
      }

      const overflowSnapshot = [...bufferOverflowByScope.entries()].map(
        ([scopeKey, overflow]) => ({
          scopeKey,
          count: overflow.count,
          scope: overflow.scope,
        }),
      )
      if (overflowSnapshot.length === 0) return

      const snapshot = sampler.current()
      const markerSamples = overflowSnapshot.map(({ scope }) => (
        buildSample(scope, snapshot, {}, new Date())
      ))
      for (let offset = 0; offset < markerSamples.length; offset += sampleBatchSize) {
        await writeWithRetry(markerSamples.slice(offset, offset + sampleBatchSize))
      }
      for (const { scopeKey, count } of overflowSnapshot) {
        if (bufferOverflowByScope.get(scopeKey)?.count === count) {
          bufferOverflowByScope.delete(scopeKey)
        }
      }
    })().finally(() => {
      flushPromise = null
    })
    await flushPromise
  }

  function scheduleTick(): void {
    if (!started) return
    const intervalMilliseconds = options.sampleIntervalMilliseconds
    const nowMilliseconds = performance.now()
    nextScheduledMilliseconds ??= nowMilliseconds + intervalMilliseconds
    const delayMilliseconds = Math.max(1, nextScheduledMilliseconds - nowMilliseconds)
    timer = setTimeout(() => {
      timer = null
      if (!started) return
      const actualMilliseconds = performance.now()
      const scheduledMilliseconds = nextScheduledMilliseconds ?? actualMilliseconds
      const timerDriftMilliseconds = Math.max(0, actualMilliseconds - scheduledMilliseconds)
      latestTimerDriftMilliseconds = timerDriftMilliseconds
      const snapshot = sampler.sample()
      const recordedTime = new Date()

      enqueueSample(buildSample({}, snapshot, { timerDriftMilliseconds }, recordedTime))
      for (const [executionId, context] of activeExecutions) {
        enqueueSample(buildSample(
          { executionId, context },
          snapshot,
          { timerDriftMilliseconds },
          recordedTime,
        ))
      }
      for (const [monitorId, context] of activeMonitors) {
        enqueueSample(buildSample(
          { monitorId, context },
          snapshot,
          { timerDriftMilliseconds },
          recordedTime,
        ))
      }

      nextScheduledMilliseconds = scheduledMilliseconds + intervalMilliseconds
      if (nextScheduledMilliseconds <= actualMilliseconds) {
        const skipped = Math.floor((actualMilliseconds - nextScheduledMilliseconds) / intervalMilliseconds) + 1
        nextScheduledMilliseconds += skipped * intervalMilliseconds
      }
      scheduleTick()
    }, delayMilliseconds)
    timer.unref()
  }

  function start(): void {
    if (started) return
    started = true
    nextScheduledMilliseconds = performance.now() + options.sampleIntervalMilliseconds
    scheduleTick()
  }

  async function dispose(): Promise<void> {
    started = false
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushTimer = null
    for (const executionId of [...activeExecutions.keys()]) {
      capture({ executionId, context: activeExecutions.get(executionId) })
      activeExecutions.delete(executionId)
    }
    for (const monitorId of [...activeMonitors.keys()]) {
      capture({ monitorId, context: activeMonitors.get(monitorId) })
      activeMonitors.delete(monitorId)
    }
    await flush()
    sampler.dispose()
  }

  return {
    role: options.role,
    sampleIntervalMilliseconds: options.sampleIntervalMilliseconds,
    capture,
    beginExecution,
    beginMonitor,
    flush,
    start,
    dispose,
    pendingCount: () => pending.length,
    activeExecutionCount: () => activeExecutions.size,
    activeMonitorCount: () => activeMonitors.size,
    stats: () => ({
      pendingCount: pending.length,
      bufferCapacity,
      bufferOverflowCount,
      bufferDroppedCount,
      flushFailureCount,
    }),
  }
}

export const instrumentationService = defineService({
  name: 'instrumentation',
  uses: [databaseStore] as const,
  create: (ctx) => createInstrumentationService(
    ctx.stores.database,
    DEFAULT_INSTRUMENTATION_OPTIONS,
  ),
  async init(service) {
    service.start()
  },
  async dispose(service) {
    await service.dispose()
  },
})
