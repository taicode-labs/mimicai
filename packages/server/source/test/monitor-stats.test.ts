import {
  buildMonitorBuckets,
  monitorBucketSizeMilliseconds,
} from '@modules/monitor/stats'
import { describe, expect, it } from 'vitest'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('monitor bucket resolution', () => {
  it('uses fine-grained cadence for common monitor windows', () => {
    expect(monitorBucketSizeMilliseconds(DAY)).toBe(15 * MINUTE)
    expect(monitorBucketSizeMilliseconds(7 * DAY)).toBe(2 * HOUR)
    expect(monitorBucketSizeMilliseconds(30 * DAY)).toBe(12 * HOUR)
    expect(monitorBucketSizeMilliseconds(90 * DAY)).toBe(DAY)
  })

  it('builds an aligned two-hour series for a seven-day window', () => {
    const start = new Date('2026-01-01T00:00:00.000Z')
    const end = new Date(start.getTime() + 7 * DAY)
    const buckets = buildMonitorBuckets([], start, end)

    expect(buckets).toHaveLength(84)
    expect(buckets[0]?.startTime).toBe('2026-01-01T00:00:00.000Z')
    expect(buckets[1]?.startTime).toBe('2026-01-01T02:00:00.000Z')
    expect(buckets.at(-1)?.endTime).toBe(end.toISOString())
  })
})
