import { DEFAULT_ATTRIBUTION_POLICY } from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'

import {
  aggregateMonitorWindow,
  MONITOR_BUCKET_SNAPSHOT_VERSION,
  monitorBucketAggregateFromJson,
  type MonitorBucketAggregateSnapshot,
  type MonitorCoverageCounts,
  type MonitorWindowAggregateCache,
} from './aggregate'
import type { MonitorRow } from './model'
import {
  type MonitorBucket,
  type MonitorCoverage,
  type MonitorListItem,
  type MonitorTrendBucket,
} from './schema'
import type { MonitorSummaryMetrics } from './stats'
import {
  monitorBucketSizeMilliseconds,
  monitorBucketWindows,
} from './stats'
import { expectedScheduledSlots } from './time'

export const MONITOR_RETENTION_DAYS = 90

const DAY_MILLISECONDS = 86_400_000
const MIN_ANALYSIS_REFRESH_INTERVAL_MILLISECONDS = 15_000
const MAX_ANALYSIS_SNAPSHOT_AGE_MILLISECONDS = 60_000
const MONITOR_ANALYSIS_SNAPSHOT_VERSION = `monitor-analysis-v4:${DEFAULT_ATTRIBUTION_POLICY.version}`
const SNAPSHOT_WRITE_CONCURRENCY = 4
const ANALYSIS_REFRESH_CONCURRENCY = 1

interface MonitorAnalysisRefreshTask {
  readonly key: string
  readonly promise: Promise<MonitorAnalysisSnapshotPayload>
  readonly execute: () => Promise<MonitorAnalysisSnapshotPayload>
  readonly resolve: (payload: MonitorAnalysisSnapshotPayload) => void
  readonly reject: (error: unknown) => void
}

interface MonitorAnalysisRefreshState {
  activeCount: number
  readonly inFlight: Map<string, Promise<MonitorAnalysisSnapshotPayload>>
  readonly queue: MonitorAnalysisRefreshTask[]
}

const analysisRefreshStates = new WeakMap<Database, MonitorAnalysisRefreshState>()

export interface MonitorWindowData {
  readonly start: Date
  readonly end: Date
  readonly computedTime: string
  readonly summary: MonitorSummaryMetrics
  readonly buckets: readonly MonitorBucket[]
  readonly errors: readonly { readonly code: string; readonly count: number }[]
}

export interface MonitorListSnapshot {
  readonly analysisWindowDays: number
  readonly analysisComputedTime: string
  readonly summary: MonitorListItem['summary']
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
}

interface MonitorAnalysisSnapshotPayload {
  readonly analysisWindowDays: number
  readonly startTime: string
  readonly endTime: string
  readonly computedTime: string
  readonly summary: MonitorSummaryMetrics
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
  readonly buckets: readonly MonitorBucket[]
  readonly errors: readonly { readonly code: string; readonly count: number }[]
}

interface PersistedMonitorSnapshot {
  readonly monitorId: string
  readonly windowDays: number
  readonly sourceRevision: bigint
  readonly snapshotVersion: string
  readonly payload: unknown
  readonly expiresTime: Date
  readonly computedTime: Date
}

export type MonitorAnalysisSource = Pick<
  MonitorRow,
  'id' | 'windowDays' | 'intervalMilliseconds' | 'analysisSourceRevision'
>

function analysisRefreshStateOf(db: Database): MonitorAnalysisRefreshState {
  let state = analysisRefreshStates.get(db)
  if (state === undefined) {
    state = {
      activeCount: 0,
      inFlight: new Map(),
      queue: [],
    }
    analysisRefreshStates.set(db, state)
  }
  return state
}

function pumpMonitorAnalysisRefreshes(db: Database): void {
  const state = analysisRefreshStateOf(db)
  while (state.activeCount < ANALYSIS_REFRESH_CONCURRENCY && state.queue.length > 0) {
    const task = state.queue.shift()
    if (task === undefined) break
    state.activeCount += 1
    void task.execute()
      .then(task.resolve, task.reject)
      .finally(() => {
        state.activeCount -= 1
        if (state.inFlight.get(task.key) === task.promise) {
          state.inFlight.delete(task.key)
        }
        pumpMonitorAnalysisRefreshes(db)
      })
  }
}

function normalizedWindowDays(windowDays: number): number {
  return Math.min(Math.max(1, Math.floor(windowDays)), MONITOR_RETENTION_DAYS)
}

function sourceRevisionOf(monitor: MonitorAnalysisSource): bigint {
  return BigInt(monitor.analysisSourceRevision)
}

function snapshotMaxAgeMilliseconds(monitor: Pick<MonitorAnalysisSource, 'intervalMilliseconds'>): number {
  return Math.min(
    MAX_ANALYSIS_SNAPSHOT_AGE_MILLISECONDS,
    Math.max(
      MIN_ANALYSIS_REFRESH_INTERVAL_MILLISECONDS,
      monitor.intervalMilliseconds,
    ),
  )
}

function snapshotCanBeServed(snapshot: PersistedMonitorSnapshot, monitor: MonitorAnalysisSource, now: Date): boolean {
  return snapshot.snapshotVersion === MONITOR_ANALYSIS_SNAPSHOT_VERSION
    && snapshot.sourceRevision === sourceRevisionOf(monitor)
    && snapshot.expiresTime.getTime() > now.getTime()
}

function snapshotCanBeRefreshed(snapshot: PersistedMonitorSnapshot | undefined, monitor: MonitorAnalysisSource, now: Date, minimumRefreshAgeMilliseconds = MIN_ANALYSIS_REFRESH_INTERVAL_MILLISECONDS): boolean {
  if (snapshot === undefined) return true
  if (snapshot.snapshotVersion !== MONITOR_ANALYSIS_SNAPSHOT_VERSION) return true
  if (snapshotCanBeServed(snapshot, monitor, now)) return false
  return now.getTime() - snapshot.computedTime.getTime() >= minimumRefreshAgeMilliseconds
}

async function mapWithConcurrency<Input, Output>(inputs: readonly Input[], concurrency: number, transform: (input: Input) => Promise<Output>): Promise<Output[]> {
  const output: Output[] = new Array(inputs.length)
  let cursor = 0
  await Promise.all(Array.from(
    { length: Math.min(concurrency, inputs.length) },
    async () => {
      while (cursor < inputs.length) {
        const index = cursor
        cursor += 1
        const input = inputs[index]
        if (input !== undefined) output[index] = await transform(input)
      }
    },
  ))
  return output
}

async function loadMonitorCoverage(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, triggerCounts: MonitorCoverageCounts): Promise<MonitorCoverage> {
  const [intervals, gapRows] = await Promise.all([
    db.monitorScheduleInterval.findMany({
      where: {
        monitorId,
        startTime: { lt: windowEnd },
        OR: [
          { endTime: null },
          { endTime: { gt: windowStart } },
        ],
      },
      orderBy: { startTime: 'asc' },
      select: {
        startTime: true,
        endTime: true,
        intervalMilliseconds: true,
      },
    }),
    db.monitorGap.findMany({
      where: {
        monitorId,
        startTime: { lt: windowEnd },
        endTime: { gt: windowStart },
      },
      orderBy: { startTime: 'asc' },
    }),
  ])
  const expected = expectedScheduledSlots(intervals, windowStart, windowEnd)
  const scheduled = triggerCounts.scheduled
  const manual = triggerCounts.manual
  const missed = Math.max(0, expected - scheduled)
  return {
    expected,
    observed: scheduled,
    manual,
    missed,
    rate: expected === 0 ? null : Math.min(1, scheduled / expected),
    gaps: gapRows
      .map((row) => {
        const startTime = new Date(Math.max(row.startTime.getTime(), windowStart.getTime()))
        const endTime = new Date(Math.min(row.endTime.getTime(), windowEnd.getTime()))
        return {
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          reason: row.reason,
          errorCode: row.errorCode,
        }
      })
      .filter((row) => row.startTime < row.endTime),
  }
}

function monitorTrendOf(buckets: readonly MonitorBucket[]): MonitorTrendBucket[] {
  return buckets.map((bucket) => {
    const conclusion = bucket.attribution.conclusion
    const primary = conclusion.primaryUnit
    const trusted = conclusion.validity !== 'invalid'
    return {
      startTime: bucket.startTime,
      endTime: bucket.endTime,
      total: bucket.total,
      success: bucket.success,
      failed: bucket.failed,
      availability: bucket.availability,
      validity: conclusion.validity,
      mimicaiServiceLatencyMilliseconds: trusted
        ? primary?.mimicaiServiceLatency?.estimateMilliseconds ?? null
        : null,
      gatewayEmptyLatencyMilliseconds: trusted
        ? primary?.gatewayEmptyLatency?.estimateMilliseconds ?? null
        : null,
      gatewayLatencyMilliseconds: trusted
        ? primary?.gatewayLatency?.estimateMilliseconds ?? null
        : null,
      gatewayDurationMilliseconds: trusted
        ? primary?.gatewayDuration?.estimateMilliseconds ?? null
        : null,
      generationSpeedLoss: trusted
        ? primary?.generationSpeedLoss?.estimate ?? null
        : null,
      throughputSpeedLoss: trusted
        ? primary?.throughputSpeedLoss?.estimate ?? null
        : null,
    }
  })
}

function payloadWithComputedTime(payload: MonitorAnalysisSnapshotPayload, computedTime: Date): MonitorAnalysisSnapshotPayload {
  return {
    ...payload,
    computedTime: computedTime.toISOString(),
  }
}

function jsonValueOf(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as unknown as Prisma.InputJsonValue
}

async function persistMonitorAnalysis(db: Database, monitor: MonitorAnalysisSource, windowDays: number, now: Date, payload: MonitorAnalysisSnapshotPayload, bucketAggregates: Awaited<ReturnType<typeof aggregateMonitorWindow>>['bucketAggregates']): Promise<void> {
  const start = new Date(payload.startTime)
  const end = new Date(payload.endTime)
  const bucketMilliseconds = monitorBucketSizeMilliseconds(
    Math.max(1, end.getTime() - start.getTime()),
  )
  const bucketWindows = monitorBucketWindows(start, end)
  const existingBuckets = await db.monitorAnalysisBucketSnapshot.findMany({
    where: {
      monitorId: monitor.id,
      windowDays,
    },
    select: {
      bucketStartTime: true,
      aggregateDigest: true,
      bucketMilliseconds: true,
      snapshotVersion: true,
    },
  })
  const existingSignatureByStart = new Map(existingBuckets.map((row) => [
    row.bucketStartTime.getTime(),
    row.snapshotVersion === MONITOR_BUCKET_SNAPSHOT_VERSION
      ? `${row.bucketMilliseconds}:${row.aggregateDigest}`
      : null,
  ]))
  const changedBuckets = bucketWindows.flatMap((window, index) => {
    const aggregate = bucketAggregates[index]
    if (aggregate === undefined) return []
    const serializedAggregate = jsonValueOf(aggregate)
    const aggregateDigest = digestJson(serializedAggregate)
    const signature = `${bucketMilliseconds}:${aggregateDigest}`
    if (existingSignatureByStart.get(window.startTime.getTime()) === signature) return []
    return [{
      window,
      aggregate: serializedAggregate,
      aggregateDigest,
    }]
  })
  const firstBucketStart = bucketWindows[0]?.startTime
  const sourceRevision = sourceRevisionOf(monitor)

  await db.$transaction(async (tx) => {
    for (const bucket of changedBuckets) {
      await tx.monitorAnalysisBucketSnapshot.upsert({
        where: {
          monitorId_windowDays_bucketStartTime: {
            monitorId: monitor.id,
            windowDays,
            bucketStartTime: bucket.window.startTime,
          },
        },
        create: {
          monitorId: monitor.id,
          windowDays,
          bucketStartTime: bucket.window.startTime,
          aggregate: bucket.aggregate,
          sourceRevision,
          aggregateDigest: bucket.aggregateDigest,
          snapshotVersion: MONITOR_BUCKET_SNAPSHOT_VERSION,
          bucketMilliseconds,
          computedTime: now,
        },
        update: {
          aggregate: bucket.aggregate,
          sourceRevision,
          aggregateDigest: bucket.aggregateDigest,
          snapshotVersion: MONITOR_BUCKET_SNAPSHOT_VERSION,
          bucketMilliseconds,
          computedTime: now,
        },
      })
    }
    if (firstBucketStart !== undefined) {
      await tx.monitorAnalysisBucketSnapshot.deleteMany({
        where: {
          monitorId: monitor.id,
          windowDays,
          bucketStartTime: { lt: firstBucketStart },
        },
      })
    }
    await tx.monitorAnalysisSnapshot.upsert({
      where: {
        monitorId_windowDays: {
          monitorId: monitor.id,
          windowDays,
        },
      },
      create: {
        monitorId: monitor.id,
        windowDays,
        sourceRevision,
        snapshotVersion: MONITOR_ANALYSIS_SNAPSHOT_VERSION,
        payload: payload as unknown as Prisma.InputJsonValue,
        expiresTime: new Date(now.getTime() + snapshotMaxAgeMilliseconds(monitor)),
        computedTime: now,
        windowStartTime: start,
        windowEndTime: end,
      },
      update: {
        sourceRevision,
        snapshotVersion: MONITOR_ANALYSIS_SNAPSHOT_VERSION,
        payload: payload as unknown as Prisma.InputJsonValue,
        expiresTime: new Date(now.getTime() + snapshotMaxAgeMilliseconds(monitor)),
        computedTime: now,
        windowStartTime: start,
        windowEndTime: end,
      },
    })
  })
}

async function loadMonitorAggregateCache(db: Database, monitorId: string, windowDays: number): Promise<MonitorWindowAggregateCache | undefined> {
  const [snapshot, buckets] = await Promise.all([
    db.monitorAnalysisSnapshot.findUnique({
      where: {
        monitorId_windowDays: {
          monitorId,
          windowDays,
        },
      },
      select: {
        snapshotVersion: true,
        payload: true,
        computedTime: true,
      },
    }),
    db.monitorAnalysisBucketSnapshot.findMany({
      where: {
        monitorId,
        windowDays,
      },
      select: {
        bucketStartTime: true,
        aggregate: true,
        bucketMilliseconds: true,
        snapshotVersion: true,
      },
    }),
  ])
  if (
    snapshot === null
    || snapshot.snapshotVersion !== MONITOR_ANALYSIS_SNAPSHOT_VERSION
  ) {
    return undefined
  }
  const payload = snapshot.payload as Partial<MonitorAnalysisSnapshotPayload> | null
  if (payload === null || !Array.isArray(payload.buckets)) {
    return undefined
  }
  const bucketSnapshots: MonitorBucketAggregateSnapshot[] = []
  for (const bucket of buckets) {
    if (bucket.snapshotVersion !== MONITOR_BUCKET_SNAPSHOT_VERSION) continue
    const aggregate = monitorBucketAggregateFromJson(bucket.aggregate)
    if (aggregate === null) continue
    bucketSnapshots.push({
      bucketStartTime: bucket.bucketStartTime,
      aggregate,
      bucketMilliseconds: bucket.bucketMilliseconds,
      snapshotVersion: bucket.snapshotVersion,
    })
  }
  return {
    computedTime: snapshot.computedTime,
    buckets: payload.buckets,
    bucketSnapshots,
  }
}

async function computeMonitorAnalysisSnapshot(db: Database, monitor: MonitorAnalysisSource, windowDays: number, now: Date): Promise<MonitorAnalysisSnapshotPayload> {
  const end = now
  const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
  const cache = await loadMonitorAggregateCache(db, monitor.id, windowDays)
  const {
    summary,
    buckets,
    bucketAggregates,
    errors,
    coverageCounts,
  } = await aggregateMonitorWindow(db, monitor.id, windowDays, now, cache)
  const coverage = await loadMonitorCoverage(
    db,
    monitor.id,
    start,
    end,
    coverageCounts,
  )
  const computedTime = now
  const payload: MonitorAnalysisSnapshotPayload = {
    analysisWindowDays: windowDays,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    computedTime: computedTime.toISOString(),
    summary,
    conclusion: summary.attribution.conclusion,
    coverage,
    trend: monitorTrendOf(buckets),
    buckets,
    errors,
  }
  await persistMonitorAnalysis(
    db,
    monitor,
    windowDays,
    computedTime,
    payload,
    bucketAggregates,
  )
  return payload
}

function scheduleMonitorAnalysisRefresh(db: Database, monitor: MonitorAnalysisSource, windowDays: number, now: Date): Promise<MonitorAnalysisSnapshotPayload> {
  const key = `${monitor.id}:${windowDays}`
  const state = analysisRefreshStateOf(db)
  const inFlight = state.inFlight.get(key)
  if (inFlight !== undefined) return inFlight
  let resolveTask: (payload: MonitorAnalysisSnapshotPayload) => void = () => {}
  let rejectTask: (error: unknown) => void = () => {}
  const promise = new Promise<MonitorAnalysisSnapshotPayload>((resolve, reject) => {
    resolveTask = resolve
    rejectTask = reject
  })
  state.inFlight.set(key, promise)
  state.queue.push({
    key,
    promise,
    execute: () => computeMonitorAnalysisSnapshot(db, monitor, windowDays, now),
    resolve: resolveTask,
    reject: rejectTask,
  })
  pumpMonitorAnalysisRefreshes(db)
  return promise
}

function launchMonitorAnalysisRefresh(db: Database, monitor: MonitorAnalysisSource, windowDays: number, now: Date): void {
  void scheduleMonitorAnalysisRefresh(db, monitor, windowDays, now)
    .catch((error: unknown) => {
      console.error('[monitor] failed to refresh analysis snapshot', {
        monitorId: monitor.id,
        windowDays,
        error,
      })
    })
}

async function loadPersistedMonitorSnapshots(db: Database, monitors: readonly MonitorAnalysisSource[], windowDaysByMonitorId: ReadonlyMap<string, number>): Promise<Map<string, PersistedMonitorSnapshot>> {
  const pairs = monitors.flatMap((monitor) => {
    const windowDays = windowDaysByMonitorId.get(monitor.id)
    return windowDays === undefined
      ? []
      : [{ monitorId: monitor.id, windowDays }]
  })
  if (pairs.length === 0) return new Map()
  const rows = await db.monitorAnalysisSnapshot.findMany({
    where: {
      OR: pairs.map(({ monitorId, windowDays }) => ({
        monitorId,
        windowDays,
      })),
    },
    select: {
      monitorId: true,
      windowDays: true,
      sourceRevision: true,
      snapshotVersion: true,
      payload: true,
      expiresTime: true,
      computedTime: true,
    },
  })
  return new Map(rows.map((row) => [
    `${row.monitorId}:${row.windowDays}`,
    row,
  ]))
}

export async function waitForMonitorAnalysisRefreshes(db: Database): Promise<void> {
  const state = analysisRefreshStateOf(db)
  while (state.inFlight.size > 0) {
    await Promise.allSettled([...state.inFlight.values()])
  }
}

export async function loadMonitorListSnapshots(db: Database, monitors: readonly MonitorAnalysisSource[], now = new Date(), requestedWindowDays?: number): Promise<Map<string, MonitorListSnapshot>> {
  const windowDaysByMonitorId = new Map(monitors.map((monitor) => [
    monitor.id,
    normalizedWindowDays(requestedWindowDays ?? monitor.windowDays),
  ]))
  const persisted = await loadPersistedMonitorSnapshots(
    db,
    monitors,
    windowDaysByMonitorId,
  )
  const pending: Array<{
    monitor: MonitorAnalysisSource
    windowDays: number
  }> = []
  const snapshots = new Map<string, MonitorAnalysisSnapshotPayload>()
  for (const monitor of monitors) {
    const windowDays = windowDaysByMonitorId.get(monitor.id)
    if (windowDays === undefined) continue
    const key = `${monitor.id}:${windowDays}`
    const row = persisted.get(key)
    if (
      row !== undefined
      && row.snapshotVersion === MONITOR_ANALYSIS_SNAPSHOT_VERSION
    ) {
      snapshots.set(
        monitor.id,
        payloadWithComputedTime(
          row.payload as MonitorAnalysisSnapshotPayload,
          row.computedTime,
        ),
      )
      if (snapshotCanBeRefreshed(row, monitor, now)) {
        launchMonitorAnalysisRefresh(db, monitor, windowDays, now)
      }
      continue
    }
    pending.push({ monitor, windowDays })
  }
  const computed = await mapWithConcurrency(
    pending,
    SNAPSHOT_WRITE_CONCURRENCY,
    ({ monitor, windowDays }) => scheduleMonitorAnalysisRefresh(
      db,
      monitor,
      windowDays,
      now,
    ),
  )
  for (const [index, snapshot] of computed.entries()) {
    const item = pending[index]
    if (item !== undefined) snapshots.set(item.monitor.id, snapshot)
  }
  return new Map(monitors.flatMap((monitor) => {
    const windowDays = windowDaysByMonitorId.get(monitor.id)
    const snapshot = snapshots.get(monitor.id)
    if (windowDays === undefined || snapshot === undefined) return []
    const result: MonitorListSnapshot = {
      analysisWindowDays: windowDays,
      analysisComputedTime: snapshot.computedTime,
      summary: snapshot.summary,
      conclusion: snapshot.conclusion,
      coverage: snapshot.coverage,
      trend: snapshot.trend,
    }
    return [[monitor.id, result] as const]
  }))
}

export async function loadMonitorListSnapshot(db: Database, monitor: MonitorAnalysisSource, now = new Date(), requestedWindowDays?: number): Promise<MonitorListSnapshot> {
  const snapshots = await loadMonitorListSnapshots(
    db,
    [monitor],
    now,
    requestedWindowDays,
  )
  const snapshot = snapshots.get(monitor.id)
  if (snapshot === undefined) {
    throw new Error(`Missing monitor list snapshot for ${monitor.id}`)
  }
  return snapshot
}

export async function loadMonitorWindowSnapshot(db: Database, monitor: MonitorAnalysisSource, requestedWindowDays: number, now = new Date()): Promise<MonitorWindowData> {
  const windowDays = normalizedWindowDays(requestedWindowDays)
  const persisted = await loadPersistedMonitorSnapshots(
    db,
    [monitor],
    new Map([[monitor.id, windowDays]]),
  )
  const row = persisted.get(`${monitor.id}:${windowDays}`)
  let payload: MonitorAnalysisSnapshotPayload
  if (
    row !== undefined
    && row.snapshotVersion === MONITOR_ANALYSIS_SNAPSHOT_VERSION
  ) {
    payload = payloadWithComputedTime(
      row.payload as MonitorAnalysisSnapshotPayload,
      row.computedTime,
    )
    if (snapshotCanBeRefreshed(row, monitor, now)) {
      launchMonitorAnalysisRefresh(db, monitor, windowDays, now)
    }
  } else {
    payload = await scheduleMonitorAnalysisRefresh(
      db,
      monitor,
      windowDays,
      now,
    )
  }
  return {
    start: new Date(payload.startTime),
    end: new Date(payload.endTime),
    computedTime: payload.computedTime,
    summary: payload.summary,
    buckets: payload.buckets,
    errors: payload.errors,
  }
}

export async function refreshStaleMonitorAnalysisSnapshots(db: Database, monitors: readonly MonitorAnalysisSource[], now = new Date(), minimumRefreshAgeMilliseconds = MIN_ANALYSIS_REFRESH_INTERVAL_MILLISECONDS): Promise<number> {
  if (monitors.length === 0) return 0
  const existing = await db.monitorAnalysisSnapshot.findMany({
    where: { monitorId: { in: monitors.map((monitor) => monitor.id) } },
    select: {
      monitorId: true,
      windowDays: true,
      sourceRevision: true,
      snapshotVersion: true,
      payload: true,
      expiresTime: true,
      computedTime: true,
    },
  })
  const existingByKey = new Map(existing.map((row) => [
    `${row.monitorId}:${row.windowDays}`,
    row,
  ]))
  const monitorById = new Map(monitors.map((monitor) => [monitor.id, monitor]))
  const targets = new Map<string, {
    monitor: MonitorAnalysisSource
    windowDays: number
    snapshot: PersistedMonitorSnapshot | undefined
  }>()
  for (const monitor of monitors) {
    for (const windowDays of [7, normalizedWindowDays(monitor.windowDays)]) {
      const key = `${monitor.id}:${windowDays}`
      targets.set(key, {
        monitor,
        windowDays,
        snapshot: existingByKey.get(key),
      })
    }
  }
  for (const row of existing) {
    const monitor = monitorById.get(row.monitorId)
    if (monitor === undefined) continue
    const key = `${row.monitorId}:${row.windowDays}`
    targets.set(key, {
      monitor,
      windowDays: row.windowDays,
      snapshot: row,
    })
  }
  let launched = 0
  for (const target of targets.values()) {
    if (!snapshotCanBeRefreshed(
      target.snapshot,
      target.monitor,
      now,
      minimumRefreshAgeMilliseconds,
    )) continue
    launchMonitorAnalysisRefresh(
      db,
      target.monitor,
      target.windowDays,
      now,
    )
    launched += 1
  }
  return launched
}
