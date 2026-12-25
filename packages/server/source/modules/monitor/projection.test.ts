import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

import { aggregateMonitorWindow } from './aggregate'
import {
  loadMonitorListSnapshot,
  loadMonitorWindowSnapshot,
  waitForMonitorAnalysisRefreshes,
} from './projection'

interface AggregateSql {
  readonly sql: string
}

interface PersistedMonitorSnapshot {
  monitorId: string
  windowDays: number
  sourceRevision: bigint
  snapshotVersion: string
  payload: unknown
  expiresTime: Date
  computedTime: Date
  windowStartTime: Date
  windowEndTime: Date
}

interface PersistedBucketSnapshot {
  monitorId: string
  windowDays: number
  bucketStartTime: Date
  aggregate: unknown
  sourceRevision: bigint
  snapshotVersion: string
  aggregateDigest: string
  bucketMilliseconds: number
  computedTime: Date
}

interface SnapshotFindManyInput {
  readonly where: {
    readonly OR?: ReadonlyArray<{
      readonly monitorId: string
      readonly windowDays: number
    }>
    readonly monitorId?: { readonly in: readonly string[] }
  }
}

interface SnapshotFindUniqueInput {
  readonly where: {
    readonly monitorId_windowDays: {
      readonly monitorId: string
      readonly windowDays: number
    }
  }
}

interface SnapshotUpsertInput {
  readonly create: PersistedMonitorSnapshot
  readonly update: Omit<PersistedMonitorSnapshot, 'monitorId' | 'windowDays'>
}

interface BucketUpsertInput {
  readonly where: {
    readonly monitorId_windowDays_bucketStartTime: {
      readonly monitorId: string
      readonly windowDays: number
      readonly bucketStartTime: Date
    }
  }
  readonly create: PersistedBucketSnapshot
  readonly update: Omit<
    PersistedBucketSnapshot,
    'monitorId' | 'windowDays' | 'bucketStartTime'
  >
}

interface BucketDeleteInput {
  readonly where: {
    readonly monitorId: string
    readonly windowDays: number
    readonly bucketStartTime: { readonly lt: Date }
  }
}

interface BucketFindManyInput {
  readonly where: {
    readonly monitorId: string
    readonly windowDays: number
  }
}

interface MonitorSourceOverrides {
  readonly id?: string
  readonly analysisSourceRevision?: bigint
  readonly intervalMilliseconds?: number
  readonly windowDays?: number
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

function snapshotDatabase(beforeAggregate?: () => Promise<void>) {
  const snapshots = new Map<string, PersistedMonitorSnapshot>()
  const buckets = new Map<string, PersistedBucketSnapshot>()
  let aggregateQueries = 0
  const database = {
    $queryRaw: async (query: AggregateSql) => {
      void query.sql
      aggregateQueries += 1
      await beforeAggregate?.()
      return emptyAggregateRows()
    },
    $transaction: async <Output>(
      callback: (transaction: Database) => Promise<Output>,
    ): Promise<Output> => callback(database as unknown as Database),
    monitorScheduleInterval: {
      findMany: async () => [],
    },
    monitorGap: {
      findMany: async () => [],
    },
    observation: {
      aggregate: async () => ({
        _min: { startedTime: null },
        _max: { startedTime: null },
      }),
    },
    monitorAnalysisSnapshot: {
      findUnique: async ({ where }: SnapshotFindUniqueInput) => {
        const key = where.monitorId_windowDays
        return snapshots.get(`${key.monitorId}:${key.windowDays}`) ?? null
      },
      findMany: async ({ where }: SnapshotFindManyInput) => {
        const pairs = where.OR
          ? new Set(where.OR.map((row) => `${row.monitorId}:${row.windowDays}`))
          : null
        const monitorIds = where.monitorId === undefined
          ? null
          : new Set(where.monitorId.in)
        return [...snapshots.values()].filter((row) => (
          pairs === null || pairs.has(`${row.monitorId}:${row.windowDays}`)
        ) && (
          monitorIds === null || monitorIds.has(row.monitorId)
        ))
      },
      upsert: async ({ create, update }: SnapshotUpsertInput) => {
        const key = `${create.monitorId}:${create.windowDays}`
        snapshots.set(key, {
          monitorId: create.monitorId,
          windowDays: create.windowDays,
          ...update,
        })
      },
    },
    monitorAnalysisBucketSnapshot: {
      findMany: async ({ where }: BucketFindManyInput) => [...buckets.values()].filter((row) => (
        row.monitorId === where.monitorId
        && row.windowDays === where.windowDays
      )),
      upsert: async ({ where, create, update }: BucketUpsertInput) => {
        const key = [
          where.monitorId_windowDays_bucketStartTime.monitorId,
          where.monitorId_windowDays_bucketStartTime.windowDays,
          where.monitorId_windowDays_bucketStartTime.bucketStartTime.getTime(),
        ].join(':')
        buckets.set(key, {
          monitorId: create.monitorId,
          windowDays: create.windowDays,
          bucketStartTime: create.bucketStartTime,
          ...update,
        })
      },
      deleteMany: async ({ where }: BucketDeleteInput) => {
        let count = 0
        for (const [key, row] of buckets) {
          if (
            row.monitorId === where.monitorId
            && row.windowDays === where.windowDays
            && row.bucketStartTime.getTime() < where.bucketStartTime.lt.getTime()
          ) {
            buckets.delete(key)
            count += 1
          }
        }
        return { count }
      },
    },
  }
  return {
    db: database as unknown as Database,
    snapshots,
    buckets,
    get aggregateQueries() {
      return aggregateQueries
    },
  }
}

function monitorSource(overrides: MonitorSourceOverrides = {}) {
  return {
    id: overrides.id ?? 'monitor-1',
    windowDays: overrides.windowDays ?? 7,
    intervalMilliseconds: overrides.intervalMilliseconds ?? 60_000,
    analysisSourceRevision: overrides.analysisSourceRevision ?? BigInt(0),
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
    expect(result.bucketAggregates).toHaveLength(result.buckets.length)
    expect(aggregateSql).not.toMatch(
      /SUM\("(?:inputUnits|outputUnits|requestBytes|responseBytes)"\)[^\n]*::int/u,
    )
    expect(aggregateSql).toMatch(
      /SUM\("requestBytes"\)[^\n]*\/ 1024\) AS "requestSize"/u,
    )
    expect(aggregateSql).toMatch(
      /SUM\("responseBytes"\)[^\n]*\/ 1024\) AS "responseSize"/u,
    )
  })

  it('persists mergeable bucket snapshots without bucket percentiles and reuses the window snapshot', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    const first = await loadMonitorListSnapshot(fixture.db, monitor, now)
    const second = await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(first.analysisWindowDays).toBe(7)
    expect(second).toEqual(first)
    expect(fixture.snapshots.size).toBe(1)
    expect(fixture.buckets.size).toBeGreaterThan(1)
    expect([...fixture.buckets.values()].every(
      (bucket) => !/(?:p50|p95|p99)/u.test(JSON.stringify(bucket.aggregate)),
    )).toBe(true)
    expect(fixture.aggregateQueries).toBe(1)
  })

  it('serves the previous snapshot and refreshes in the background when the source revision changes', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')
    const refreshedAt = new Date(now.getTime() + 16_000)

    const first = await loadMonitorListSnapshot(fixture.db, monitor, now)
    const stale = await loadMonitorListSnapshot(fixture.db, {
      ...monitor,
      analysisSourceRevision: BigInt(1),
    }, refreshedAt)

    expect(stale.summary).toEqual(first.summary)
    expect(stale.analysisComputedTime).toBe(now.toISOString())
    await waitForMonitorAnalysisRefreshes(fixture.db)
    expect(fixture.aggregateQueries).toBe(2)
    expect(fixture.snapshots.get('monitor-1:7')?.computedTime).toEqual(refreshedAt)
  })

  it('does not refresh the same snapshot more often than the minimum interval', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    await loadMonitorListSnapshot(fixture.db, {
      ...monitor,
      analysisSourceRevision: BigInt(1),
    }, new Date(now.getTime() + 1_000))

    expect(fixture.aggregateQueries).toBe(1)
  })

  it('refreshes an expired rolling window even when no new facts arrived', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')
    const expiredAt = new Date(now.getTime() + 61_000)

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    await loadMonitorListSnapshot(fixture.db, monitor, expiredAt)
    await waitForMonitorAnalysisRefreshes(fixture.db)

    expect(fixture.aggregateQueries).toBe(2)
    expect(fixture.snapshots.get('monitor-1:7')?.computedTime).toEqual(expiredAt)
  })

  it('repairs bucket metadata when an otherwise identical bucket snapshot has the wrong width', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(fixture.db, monitor, now)
    const first = fixture.buckets.entries().next().value
    if (first === undefined) throw new Error('monitor bucket was not persisted')
    const [firstBucketKey, firstBucket] = first
    const expectedBucketMilliseconds = firstBucket.bucketMilliseconds
    firstBucket.bucketMilliseconds += 1

    const expiredAt = new Date(now.getTime() + 61_000)
    await loadMonitorListSnapshot(fixture.db, monitor, expiredAt)
    await waitForMonitorAnalysisRefreshes(fixture.db)

    expect(fixture.buckets.get(firstBucketKey)?.bucketMilliseconds).toBe(
      expectedBucketMilliseconds,
    )
  })

  it('recomputes immediately when the persisted snapshot algorithm version is stale', async () => {
    const fixture = snapshotDatabase()
    const monitor = monitorSource()
    const now = new Date('2026-12-22T00:01:00.000Z')
    await loadMonitorListSnapshot(fixture.db, monitor, now)
    const snapshot = fixture.snapshots.get(`${monitor.id}:7`)
    if (snapshot === undefined) throw new Error('monitor snapshot was not persisted')
    snapshot.snapshotVersion = 'stale-monitor-snapshot'

    await loadMonitorListSnapshot(fixture.db, monitor, now)

    expect(fixture.aggregateQueries).toBe(2)
    expect(fixture.snapshots.get(`${monitor.id}:7`)?.snapshotVersion).not.toBe(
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
    expect(list.analysisComputedTime).toBe(detail.computedTime)
    expect(list.trend).toHaveLength(detail.buckets.length)
    expect(fixture.aggregateQueries).toBe(1)
  })

  it('runs background analysis refreshes through one shared queue', async () => {
    let active = 0
    let peak = 0
    const fixture = snapshotDatabase(async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      active -= 1
    })
    const monitors = [1, 2, 3].map((index) => monitorSource({ id: `monitor-${index}` }))
    const now = new Date('2026-12-22T00:01:00.000Z')

    await Promise.all(monitors.map((monitor) => (
      loadMonitorListSnapshot(fixture.db, monitor, now)
    )))
    await waitForMonitorAnalysisRefreshes(fixture.db)

    expect(fixture.aggregateQueries).toBeGreaterThanOrEqual(3)
    expect(peak).toBe(1)
  })
})
