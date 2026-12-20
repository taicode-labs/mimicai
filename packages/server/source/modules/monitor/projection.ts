import {
  AttributionConclusionSchema,
} from '@modules/measurement'
import {
  reconcileMonitorSampleMeasurements,
} from '@modules/observation'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { aggregateMonitorWindow } from './aggregate'
import type {
  MonitorListRow,
  MonitorRow,
} from './model'
import {
  type MonitorBucket,
  type MonitorCoverage,
  MonitorCoverageSchema,
  type MonitorListItem,
  type MonitorTrendBucket,
  MonitorTrendBucketSchema,
  MonitorWindowSummarySchema,
} from './schema'
import {
  type MonitorSummaryMetrics,
} from './stats'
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

export interface MonitorListProjectionData {
  readonly summary: MonitorListItem['summary']
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
}

export async function loadMonitorWindow(db: Database, monitorId: string, windowDays: number, now = new Date()): Promise<MonitorWindowData> {
  const end = now
  const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
  const [formalCount, measurementCount] = await Promise.all([
    db.observation.count({
      where: {
        monitorId,
        phase: 'Monitor',
        startedTime: { gte: start, lte: end },
      },
    }),
    db.monitorSampleMeasurement.count({
      where: {
        monitorId,
        startedTime: { gte: start, lte: end },
      },
    }),
  ])
  if (formalCount !== measurementCount) {
    await reconcileMonitorSampleMeasurements(db, monitorId)
  }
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
      generationSpeedLoss: trusted
        ? primary?.generationSpeedLoss?.estimate ?? null
        : null,
      throughputSpeedLoss: trusted
        ? primary?.throughputSpeedLoss?.estimate ?? null
        : null,
    }
  })
}

export async function refreshMonitorListProjection(db: Database, monitor: Pick<MonitorRow, 'id' | 'windowDays'>, now = new Date()): Promise<MonitorListProjectionData> {
  const windowDays = Math.min(monitor.windowDays, MONITOR_RETENTION_DAYS)
  const { start, end, summary, buckets } = await loadMonitorWindow(
    db,
    monitor.id,
    windowDays,
    now,
  )
  const [coverage, trend] = await Promise.all([
    loadMonitorCoverage(db, monitor.id, start, end),
    Promise.resolve(monitorTrendOf(buckets)),
  ])
  const conclusion = summary.attribution.conclusion
  const computedTime = new Date()
  await db.monitorListProjection.upsert({
    where: { monitorId: monitor.id },
    create: {
      monitorId: monitor.id,
      windowDays,
      windowStart: start,
      windowEnd: end,
      summary: summary as unknown as Prisma.InputJsonValue,
      conclusion: conclusion as unknown as Prisma.InputJsonValue,
      coverage: coverage as unknown as Prisma.InputJsonValue,
      trend: trend as unknown as Prisma.InputJsonValue,
      computedTime,
    },
    update: {
      windowDays,
      windowStart: start,
      windowEnd: end,
      summary: summary as unknown as Prisma.InputJsonValue,
      conclusion: conclusion as unknown as Prisma.InputJsonValue,
      coverage: coverage as unknown as Prisma.InputJsonValue,
      trend: trend as unknown as Prisma.InputJsonValue,
      computedTime,
    },
  })
  return { summary, conclusion, coverage, trend }
}

export function monitorListProjectionOf(monitor: MonitorListRow): MonitorListProjectionData | null {
  const projection = monitor.listProjection
  if (projection === null) return null
  const windowDays = Math.min(monitor.windowDays, MONITOR_RETENTION_DAYS)
  if (
    projection.windowDays !== windowDays
    || projection.computedTime.getTime() < monitor.updatedTime.getTime()
  ) {
    return null
  }
  try {
    return {
      summary: MonitorWindowSummarySchema.parse(projection.summary),
      conclusion: AttributionConclusionSchema.parse(projection.conclusion),
      coverage: MonitorCoverageSchema.parse(projection.coverage),
      trend: MonitorTrendBucketSchema.array().parse(projection.trend),
    }
  } catch (error) {
    console.error('[monitor] invalid list projection', {
      monitorId: monitor.id,
      error,
    })
    return null
  }
}
