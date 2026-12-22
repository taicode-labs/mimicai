import { DEFAULT_ATTRIBUTION_POLICY } from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'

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
const MONITOR_ANALYSIS_SNAPSHOT_VERSION = `monitor-analysis-v1:${DEFAULT_ATTRIBUTION_POLICY.version}`
const inFlightSnapshots = new WeakMap<Database, Map<string, Promise<MonitorAnalysisSnapshotPayload>>>()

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

interface MonitorAnalysisSnapshotPayload {
  readonly analysisWindowDays: number
  readonly startTime: string
  readonly endTime: string
  readonly summary: MonitorSummaryMetrics
  readonly conclusion: MonitorListItem['conclusion']
  readonly coverage: MonitorCoverage
  readonly trend: MonitorTrendBucket[]
  readonly buckets: readonly MonitorBucket[]
  readonly errors: readonly { readonly code: string; readonly count: number }[]
}

type MonitorAnalysisSource = Pick<MonitorRow, 'id' | 'windowDays' | 'updatedTime'>

interface MonitorSourceVersionParts {
  observationCount: number
  observationTime: number
  instrumentCount: number
  instrumentTime: number
  scheduleCount: number
  scheduleStartTime: number
  scheduleEndTime: number
  scheduleCreatedTime: number
  gapCount: number
  gapStartTime: number
  gapEndTime: number
  gapCreatedTime: number
}

function inFlightOf(db: Database): Map<string, Promise<MonitorAnalysisSnapshotPayload>> {
  let flights = inFlightSnapshots.get(db)
  if (flights === undefined) {
    flights = new Map()
    inFlightSnapshots.set(db, flights)
  }
  return flights
}

async function loadMonitorSourceVersions(db: Database, monitorIds: readonly string[]): Promise<Map<string, string>> {
  const uniqueMonitorIds = [...new Set(monitorIds)]
  if (uniqueMonitorIds.length === 0) return new Map()
  const [
    observationGroups,
    instrumentGroups,
    scheduleGroups,
    gapGroups,
  ] = await Promise.all([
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
    db.monitorScheduleInterval.groupBy({
      by: ['monitorId'],
      where: { monitorId: { in: uniqueMonitorIds } },
      _count: { _all: true },
      _max: {
        startTime: true,
        endTime: true,
        createdTime: true,
      },
    }),
    db.monitorGap.groupBy({
      by: ['monitorId'],
      where: { monitorId: { in: uniqueMonitorIds } },
      _count: { _all: true },
      _max: {
        startTime: true,
        endTime: true,
        createdTime: true,
      },
    }),
  ])
  const versions = new Map<string, MonitorSourceVersionParts>()
  const versionOf = (monitorId: string) => {
    let version = versions.get(monitorId)
    if (version === undefined) {
      version = {
        observationCount: 0,
        observationTime: 0,
        instrumentCount: 0,
        instrumentTime: 0,
        scheduleCount: 0,
        scheduleStartTime: 0,
        scheduleEndTime: 0,
        scheduleCreatedTime: 0,
        gapCount: 0,
        gapStartTime: 0,
        gapEndTime: 0,
        gapCreatedTime: 0,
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
  for (const group of scheduleGroups) {
    const version = versionOf(group.monitorId)
    version.scheduleCount = group._count._all
    version.scheduleStartTime = group._max.startTime?.getTime() ?? 0
    version.scheduleEndTime = group._max.endTime?.getTime() ?? 0
    version.scheduleCreatedTime = group._max.createdTime?.getTime() ?? 0
  }
  for (const group of gapGroups) {
    const version = versionOf(group.monitorId)
    version.gapCount = group._count._all
    version.gapStartTime = group._max.startTime?.getTime() ?? 0
    version.gapEndTime = group._max.endTime?.getTime() ?? 0
    version.gapCreatedTime = group._max.createdTime?.getTime() ?? 0
  }
  return new Map([...versions].map(([monitorId, version]) => [
    monitorId,
    digestJson(version),
  ]))
}

function monitorSourceVersionOf(monitor: MonitorAnalysisSource, factVersion: string): string {
  return digestJson({
    updatedTime: monitor.updatedTime.toISOString(),
    windowDays: monitor.windowDays,
    factVersion,
  })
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

async function computeMonitorAnalysisSnapshot(db: Database, monitor: MonitorAnalysisSource, windowDays: number, sourceVersion: string, now: Date): Promise<MonitorAnalysisSnapshotPayload> {
  const end = now
  const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
  const {
    summary,
    buckets,
    errors,
    coverageCounts,
  } = await aggregateMonitorWindow(db, monitor.id, windowDays, now)
  const coverage = await loadMonitorCoverage(
    db,
    monitor.id,
    start,
    end,
    coverageCounts,
  )
  const payload: MonitorAnalysisSnapshotPayload = {
    analysisWindowDays: windowDays,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    summary,
    conclusion: summary.attribution.conclusion,
    coverage,
    trend: monitorTrendOf(buckets),
    buckets,
    errors,
  }
  await db.monitorAnalysisSnapshot.upsert({
    where: {
      monitorId_windowDays: {
        monitorId: monitor.id,
        windowDays,
      },
    },
    create: {
      monitorId: monitor.id,
      windowDays,
      sourceVersion,
      snapshotVersion: MONITOR_ANALYSIS_SNAPSHOT_VERSION,
      payload: payload as unknown as Prisma.InputJsonValue,
      computedTime: now,
    },
    update: {
      sourceVersion,
      snapshotVersion: MONITOR_ANALYSIS_SNAPSHOT_VERSION,
      payload: payload as unknown as Prisma.InputJsonValue,
      computedTime: now,
    },
  })
  return payload
}

export async function loadMonitorAnalysisSnapshot(db: Database, monitor: MonitorAnalysisSource, requestedWindowDays: number, now = new Date()): Promise<MonitorAnalysisSnapshotPayload> {
  const windowDays = Math.min(
    Math.max(1, requestedWindowDays),
    MONITOR_RETENTION_DAYS,
  )
  const factVersion = (await loadMonitorSourceVersions(db, [monitor.id])).get(monitor.id) ?? ''
  const sourceVersion = monitorSourceVersionOf(monitor, factVersion)
  const persisted = await db.monitorAnalysisSnapshot.findUnique({
    where: {
      monitorId_windowDays: {
        monitorId: monitor.id,
        windowDays,
      },
    },
    select: {
      sourceVersion: true,
      snapshotVersion: true,
      payload: true,
    },
  })
  if (
    persisted !== null
    && persisted.sourceVersion === sourceVersion
    && persisted.snapshotVersion === MONITOR_ANALYSIS_SNAPSHOT_VERSION
  ) {
    return persisted.payload as unknown as MonitorAnalysisSnapshotPayload
  }

  const key = `${monitor.id}:${windowDays}:${sourceVersion}`
  const flights = inFlightOf(db)
  const inFlight = flights.get(key)
  if (inFlight !== undefined) return inFlight
  const promise = computeMonitorAnalysisSnapshot(
    db,
    monitor,
    windowDays,
    sourceVersion,
    now,
  ).finally(() => {
    if (flights.get(key) === promise) flights.delete(key)
  })
  flights.set(key, promise)
  return promise
}

export async function loadMonitorWindowSnapshot(db: Database, monitor: MonitorAnalysisSource, windowDays: number, now = new Date()): Promise<MonitorWindowData> {
  const snapshot = await loadMonitorAnalysisSnapshot(db, monitor, windowDays, now)
  return {
    start: new Date(snapshot.startTime),
    end: new Date(snapshot.endTime),
    summary: snapshot.summary,
    buckets: snapshot.buckets,
    errors: snapshot.errors,
    coverageCounts: {
      scheduled: snapshot.coverage.observed,
      manual: snapshot.coverage.manual,
    },
  }
}

export async function loadMonitorListSnapshot(db: Database, monitor: Pick<MonitorRow, 'id' | 'windowDays' | 'updatedTime'>, now = new Date(), requestedWindowDays?: number): Promise<MonitorListSnapshot> {
  const windowDays = requestedWindowDays ?? monitor.windowDays
  const snapshot = await loadMonitorAnalysisSnapshot(db, monitor, windowDays, now)
  return {
    analysisWindowDays: snapshot.analysisWindowDays,
    summary: snapshot.summary,
    conclusion: snapshot.conclusion,
    coverage: snapshot.coverage,
    trend: snapshot.trend,
  }
}
