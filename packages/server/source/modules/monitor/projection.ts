import { DEFAULT_ATTRIBUTION_POLICY } from '@modules/measurement'
import type { Database } from '@root/stores/database'
import { ReadThroughCache } from '@shared/cache'

import {
  aggregateMonitorWindow,
  type MonitorCoverageCounts,
} from './aggregate'
import type { MonitorRow } from './model'
import {
  type MonitorBucket,
  type MonitorCoverage,
  type MonitorListItem,
  type MonitorTrendBucket,
} from './schema'
import type { MonitorSummaryMetrics } from './stats'
import { expectedScheduledSlots } from './time'

export const MONITOR_RETENTION_DAYS = 90

const DAY_MILLISECONDS = 86_400_000
const MONITOR_SNAPSHOT_VERSION = 'monitor-snapshot-v1'
const MONITOR_SNAPSHOT_TTL_MILLISECONDS = 5 * 60_000
const monitorListSnapshotCaches = new WeakMap<Database, ReadThroughCache<string, MonitorListSnapshot>>()
const monitorWindowCaches = new WeakMap<Database, ReadThroughCache<string, MonitorWindowData>>()

export interface MonitorWindowData {
  readonly start: Date
  readonly end: Date
  readonly summary: MonitorSummaryMetrics
  readonly buckets: readonly MonitorBucket[]
  readonly errors: readonly { readonly code: string; readonly count: number }[]
  readonly coverageCounts: MonitorCoverageCounts
}

export interface MonitorListSnapshot {
  readonly analysisWindowDays: number
  readonly summary: MonitorListItem['summary']
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
}

function cacheOf<Value>(caches: WeakMap<Database, ReadThroughCache<string, Value>>, db: Database): ReadThroughCache<string, Value> {
  let cache = caches.get(db)
  if (cache === undefined) {
    cache = new ReadThroughCache(256, MONITOR_SNAPSHOT_TTL_MILLISECONDS)
    caches.set(db, cache)
  }
  return cache
}

export async function loadMonitorFactVersions(db: Database, monitorIds: readonly string[]): Promise<Map<string, string>> {
  const uniqueMonitorIds = [...new Set(monitorIds)]
  if (uniqueMonitorIds.length === 0) return new Map()
  const [observationGroups, instrumentGroups] = await Promise.all([
    db.observation.groupBy({
      by: ['monitorId'],
      where: { monitorId: { in: uniqueMonitorIds } },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
    db.instrumentSample.groupBy({
      by: ['monitorId'],
      where: { monitorId: { in: uniqueMonitorIds } },
      _count: { _all: true },
      _max: { createdTime: true },
    }),
  ])
  const versions = new Map<string, { observationCount: number; observationTime: number; instrumentCount: number; instrumentTime: number }>()
  const versionOf = (monitorId: string) => {
    let version = versions.get(monitorId)
    if (version === undefined) {
      version = {
        observationCount: 0,
        observationTime: 0,
        instrumentCount: 0,
        instrumentTime: 0,
      }
      versions.set(monitorId, version)
    }
    return version
  }
  for (const group of observationGroups) {
    if (group.monitorId === null) continue
    const version = versionOf(group.monitorId)
    version.observationCount = group._count._all
    version.observationTime = group._max.createdTime?.getTime() ?? 0
  }
  for (const group of instrumentGroups) {
    if (group.monitorId === null) continue
    const version = versionOf(group.monitorId)
    version.instrumentCount = group._count._all
    version.instrumentTime = group._max.createdTime?.getTime() ?? 0
  }
  return new Map([...versions].map(([monitorId, version]) => [
    monitorId,
    [
      version.observationCount,
      version.observationTime,
      version.instrumentCount,
      version.instrumentTime,
    ].join(':'),
  ]))
}

function monitorSnapshotCacheKey(monitor: Pick<MonitorRow, 'id' | 'updatedTime'>, windowDays: number, kind: 'list' | 'window', factVersion: string): string {
  return [
    kind,
    MONITOR_SNAPSHOT_VERSION,
    DEFAULT_ATTRIBUTION_POLICY.version,
    monitor.id,
    windowDays,
    monitor.updatedTime.getTime(),
    factVersion,
  ].join(':')
}

export async function loadMonitorWindow(db: Database, monitorId: string, windowDays: number, now = new Date()): Promise<MonitorWindowData> {
  const end = now
  const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
  const {
    summary,
    buckets,
    errors,
    coverageCounts,
  } = await aggregateMonitorWindow(db, monitorId, windowDays, now)
  return {
    start,
    end,
    summary,
    buckets,
    errors,
    coverageCounts,
  }
}

export async function loadMonitorWindowSnapshot(db: Database, monitor: Pick<MonitorRow, 'id' | 'updatedTime'>, windowDays: number, now = new Date(), factVersion?: string): Promise<MonitorWindowData> {
  const normalizedWindowDays = Math.min(Math.max(1, windowDays), MONITOR_RETENTION_DAYS)
  const cache = cacheOf(monitorWindowCaches, db)
  const resolvedFactVersion = factVersion
    ?? (await loadMonitorFactVersions(db, [monitor.id])).get(monitor.id)
    ?? ''
  return cache.getOrLoad(
    monitorSnapshotCacheKey(monitor, normalizedWindowDays, 'window', resolvedFactVersion),
    () => loadMonitorWindow(db, monitor.id, normalizedWindowDays, now),
  )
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

export async function loadMonitorListSnapshot(db: Database, monitor: Pick<MonitorRow, 'id' | 'windowDays' | 'updatedTime'>, now = new Date(), requestedWindowDays?: number, factVersion?: string): Promise<MonitorListSnapshot> {
  const windowDays = Math.min(
    Math.max(1, requestedWindowDays ?? monitor.windowDays),
    MONITOR_RETENTION_DAYS,
  )
  const cache = cacheOf(monitorListSnapshotCaches, db)
  const resolvedFactVersion = factVersion
    ?? (await loadMonitorFactVersions(db, [monitor.id])).get(monitor.id)
    ?? ''
  return cache.getOrLoad(
    monitorSnapshotCacheKey(monitor, windowDays, 'list', resolvedFactVersion),
    async () => {
      const {
        start,
        end,
        summary,
        buckets,
        coverageCounts,
      } = await loadMonitorWindowSnapshot(db, monitor, windowDays, now, resolvedFactVersion)
      const coverage = await loadMonitorCoverage(
        db,
        monitor.id,
        start,
        end,
        coverageCounts,
      )
      return {
        analysisWindowDays: windowDays,
        summary,
        conclusion: summary.attribution.conclusion,
        coverage,
        trend: monitorTrendOf(buckets),
      }
    },
  )
}
