import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

import { aggregateMonitorWindow } from './aggregate'
import {
  loadMonitorListSnapshot,
  loadMonitorWindowSnapshot,
} from './projection'

interface AggregateSql {
  readonly sql: string
}

interface SnapshotDatabaseOptions {
  readonly observationCount?: () => number
  readonly scheduleRows?: () => unknown[]
  readonly gapRows?: () => unknown[]
}

interface PersistedMonitorSnapshot {
  monitorId: string
  windowDays: number
  sourceVersion: string
  snapshotVersion: string
  payload: unknown
}

interface MonitorSnapshotFindInput {
  readonly where: {
    readonly monitorId_windowDays: {
      readonly monitorId: string
      readonly windowDays: number
    }
  }
}

interface MonitorSnapshotUpsertInput {
  readonly create: {
    readonly monitorId: string
    readonly windowDays: number
    readonly sourceVersion: string
    readonly snapshotVersion: string
    readonly payload: unknown
  }
  readonly update: {
    readonly sourceVersion: string
    readonly snapshotVersion: string
    readonly payload: unknown
  }
}

function emptyAggregateRows() {
  return [
    { kind: 'metric', payload: [] },
    { kind: 'unit', payload: [] },
    { kind: 'reason', payload: [] },
    { kind: 'probe', payload: [] },
    { kind: 'error', payload: [{ code: 'GATEWAY_TIMEOUT', count: 2 }] },
    { kind: 'coverage', payload: [{ scheduled: 3, manual: 1 }] },
    { kind: 'instrument', payload: [] },
  ]
}

function snapshotDatabase(options: SnapshotDatabaseOptions = {}) {
  const persisted = new Map<string, PersistedMonitorSnapshot>()
  let aggregateQueries = 0
  const db = {
    $queryRaw: async () => {
      aggregateQueries += 1
      return emptyAggregateRows()
    },
    monitorScheduleInterval: {
      findMany: async () => options.scheduleRows?.() ?? [],
    },
    monitorGap: {
      findMany: async () => options.gapRows?.() ?? [],
    },
    observation: {
      groupBy: async () => {
        const count = options.observationCount?.() ?? 0
        return count === 0
          ? []
          : [{
              monitorId: 'monitor-1',
              _count: { _all: count },
              _max: { createdTime: new Date('2026-12-22T00:00:00.000Z') },
            }]
      },
    },
    instrumentSample: {
      groupBy: async () => [],
    },
    monitorAnalysisSnapshot: {
      findUnique: async ({ where }: MonitorSnapshotFindInput) => {
        const key = where.monitorId_windowDays
        return persisted.get(`${key.monitorId}:${key.windowDays}`) ?? null
      },
      upsert: async ({ create, update }: MonitorSnapshotUpsertInput) => {
        const key = `${create.monitorId}:${create.windowDays}`
        persisted.set(key, {
          monitorId: create.monitorId,
          windowDays: create.windowDays,
          sourceVersion: update.sourceVersion,
          snapshotVersion: update.snapshotVersion,
          payload: update.payload,
        })
      },
    },
  } as unknown as Database
  return {
    db,
    persisted,
    get aggregateQueries() {
      return aggregateQueries
    },
  }
}

function monitorSource(id = 'monitor-1', updatedTime = new Date('2026-12-22T00:00:00.000Z')) {
  return {
    id,
    windowDays: 7,
    updatedTime,
  }
}

describe('monitor aggregate reads', () => {
  it('loads the complete window aggregate in one raw SQL query', async () => {
    let queryCount = 0
    let aggregateSql = ''
    const db = {
      $queryRaw: async (query: AggregateSql) => {
        queryCount += 1
        aggregateSql = query.sql
        return emptyAggregateRows()
      },
    } as unknown as Database

    const result = await aggregateMonitorWindow(
      db,
      'monitor-1',
      7,
      new Date('2026-12-22T00:00:00.000Z'),
    )

    expect(queryCount).toBe(1)
    expect(result.coverageCounts).toEqual({ scheduled: 3, manual: 1 })
    expect(result.errors).toEqual([{ code: 'GATEWAY_TIMEOUT', count: 2 }])
    expect(aggregateSql).not.toMatch(/SUM\("(?:inputUnits|outputUnits|requestBytes|responseBytes)"\)[^\n]*::int/u)
  })

  it('persists one analysis snapshot and reads it without recomputing', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    const first = await loadMonitorListSnapshot(fixture.db, monitor, now)
    const second = await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(first.analysisWindowDays).toBe(7)
    expect(second).toEqual(first)
    expect(fixture.persisted.size).toBe(1)
    expect(fixture.aggregateQueries).toBe(1)
  })

  it('recomputes when monitor configuration changes', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    await loadMonitorListSnapshot(fixture.db, {
      ...monitor,
      updatedTime: new Date(monitor.updatedTime.getTime() + 1_000),
    }, now)

    expect(fixture.aggregateQueries).toBe(2)
  })

  it('recomputes when observation or schedule facts change', async () => {
    let observationCount = 1
    let scheduleRows = [{
      monitorId: 'monitor-1',
      intervalMilliseconds: 60_000,
      startTime: new Date('2026-12-20T00:00:00.000Z'),
      endTime: null,
    }]
    const fixture = snapshotDatabase({
      observationCount: () => observationCount,
      scheduleRows: () => scheduleRows,
    })
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    observationCount = 2
    await loadMonitorListSnapshot(fixture.db, monitor, now)
    scheduleRows = [
      ...scheduleRows,
      {
        monitorId: 'monitor-1',
        intervalMilliseconds: 60_000,
        startTime: new Date('2026-12-21T00:00:00.000Z'),
        endTime: null,
      },
    ]
    await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(fixture.aggregateQueries).toBe(3)
  })

  it('recomputes when a non-boundary gap is extended in place', async () => {
    const earlierGap = {
      monitorId: 'monitor-1',
      reason: 'service_restart',
      errorCode: null,
      startTime: new Date('2026-12-20T00:00:00.000Z'),
      endTime: new Date('2026-12-20T00:10:00.000Z'),
    }
    const laterGap = {
      monitorId: 'monitor-1',
      reason: 'service_restart',
      errorCode: null,
      startTime: new Date('2026-12-20T01:00:00.000Z'),
      endTime: new Date('2026-12-20T01:10:00.000Z'),
    }
    let gapRows = [earlierGap, laterGap]
    const fixture = snapshotDatabase({
      gapRows: () => gapRows,
    })
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    gapRows = [
      {
        ...earlierGap,
        endTime: new Date('2026-12-20T00:20:00.000Z'),
      },
      laterGap,
    ]
    await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(fixture.aggregateQueries).toBe(2)
  })

  it('recomputes when the persisted snapshot algorithm version is stale', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')
    await loadMonitorListSnapshot(fixture.db, monitor, now)
    const snapshot = fixture.persisted.get(`${monitor.id}:7`)
    if (snapshot === undefined) throw new Error('monitor snapshot was not persisted')
    snapshot.snapshotVersion = 'stale-monitor-snapshot'

    await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(fixture.aggregateQueries).toBe(2)
    expect(fixture.persisted.get(`${monitor.id}:7`)?.snapshotVersion).not.toBe(
      'stale-monitor-snapshot',
    )
  })

  it('serves list and detail projections from the same persisted analysis snapshot', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    const list = await loadMonitorListSnapshot(fixture.db, monitor, now)
    const detail = await loadMonitorWindowSnapshot(fixture.db, monitor, 7, now)

    expect(list.summary).toEqual(detail.summary)
    expect(list.trend).toHaveLength(detail.buckets.length)
    expect(fixture.aggregateQueries).toBe(1)
  })
})
