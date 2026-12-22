import type { Database } from '@root/stores/database'

import { aggregateMonitorWindow } from './aggregate'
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

export interface MonitorWindowData {
  readonly start: Date
  readonly end: Date
  readonly summary: MonitorSummaryMetrics
  readonly buckets: readonly MonitorBucket[]
  readonly errors: readonly { readonly code: string; readonly count: number }[]
}

export interface MonitorListSnapshot {
  readonly summary: MonitorListItem['summary']
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
}

export async function loadMonitorWindow(db: Database, monitorId: string, windowDays: number, now = new Date()): Promise<MonitorWindowData> {
  const end = now
  const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
  const { summary, buckets, errors } = await aggregateMonitorWindow(
    db,
    monitorId,
    windowDays,
    now,
  )
  return {
    start,
    end,
    summary,
    buckets,
    errors,
  }
}

async function loadMonitorCoverage(db: Database, monitorId: string, windowStart: Date, windowEnd: Date): Promise<MonitorCoverage> {
  const [intervals, gapRows, triggerCounts] = await Promise.all([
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
    db.observation.groupBy({
      by: ['trigger'],
      where: {
        monitorId,
        phase: 'Monitor',
        startedTime: { gte: windowStart, lte: windowEnd },
      },
      _count: { _all: true },
    }),
  ])
  const expected = expectedScheduledSlots(intervals, windowStart, windowEnd)
  const scheduled = triggerCounts.find((row) => row.trigger === 'schedule')?._count._all ?? 0
  const manual = triggerCounts.find((row) => row.trigger === 'manual')?._count._all ?? 0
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

export async function loadMonitorListSnapshot(db: Database, monitor: Pick<MonitorRow, 'id' | 'windowDays'>, now = new Date()): Promise<MonitorListSnapshot> {
  const windowDays = Math.min(monitor.windowDays, MONITOR_RETENTION_DAYS)
  const { start, end, summary, buckets } = await loadMonitorWindow(
    db,
    monitor.id,
    windowDays,
    now,
  )
  const coverage = await loadMonitorCoverage(db, monitor.id, start, end)
  return {
    summary,
    conclusion: summary.attribution.conclusion,
    coverage,
    trend: monitorTrendOf(buckets),
  }
}
