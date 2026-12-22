import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

import { aggregateMonitorWindow } from './aggregate'
import { loadMonitorListSnapshot } from './projection'

interface AggregateSql {
  readonly sql: string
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

  it('reuses a monitor snapshot until the monitor version changes', async () => {
    let aggregateQueries = 0
    const db = {
      $queryRaw: async () => {
        aggregateQueries += 1
        return emptyAggregateRows()
      },
      monitorScheduleInterval: {
        findMany: async () => [],
      },
      monitorGap: {
        findMany: async () => [],
      },
      observation: {
        groupBy: async () => [],
      },
      instrumentSample: {
        groupBy: async () => [],
      },
    } as unknown as Database
    const monitor = {
      id: 'monitor-cache',
      windowDays: 7,
      updatedTime: new Date('2026-12-22T00:00:00.000Z'),
    }
    const now = new Date('2026-12-22T00:01:00.000Z')

    const first = await loadMonitorListSnapshot(db, monitor, now)
    const second = await loadMonitorListSnapshot(db, monitor, now)
    const third = await loadMonitorListSnapshot(db, {
      ...monitor,
      updatedTime: new Date(monitor.updatedTime.getTime() + 1_000),
    }, now)

    expect(first.analysisWindowDays).toBe(7)
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    expect(aggregateQueries).toBe(2)
  })

  it('recomputes a monitor snapshot when observation facts change', async () => {
    let aggregateQueries = 0
    let factCount = 1
    const db = {
      $queryRaw: async () => {
        aggregateQueries += 1
        return emptyAggregateRows()
      },
      monitorScheduleInterval: {
        findMany: async () => [],
      },
      monitorGap: {
        findMany: async () => [],
      },
      observation: {
        groupBy: async () => [{
          monitorId: 'monitor-facts-cache',
          _count: { _all: factCount },
          _max: { createdTime: new Date('2026-12-22T00:00:00.000Z') },
        }],
      },
      instrumentSample: {
        groupBy: async () => [],
      },
    } as unknown as Database
    const monitor = {
      id: 'monitor-facts-cache',
      windowDays: 7,
      updatedTime: new Date('2026-12-22T00:00:00.000Z'),
    }
    const now = new Date('2026-12-22T00:01:00.000Z')

    await loadMonitorListSnapshot(db, monitor, now)
    await loadMonitorListSnapshot(db, monitor, now)
    factCount = 0
    await loadMonitorListSnapshot(db, monitor, now)

    expect(aggregateQueries).toBe(2)
  })
})
