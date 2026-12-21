import { describe, expect, it } from 'vitest'

import {
  nextTimeAtPhase,
  staggeredNextSampleTime,
} from './time'

describe('monitor scheduling time', () => {
  const intervalMilliseconds = 60_000
  const now = new Date('2026-12-21T12:00:27.430Z')

  it('keeps a monitor on the same phase after time advances', () => {
    const first = staggeredNextSampleTime(now, 'monitor-a', intervalMilliseconds)
    const later = staggeredNextSampleTime(
      new Date(now.getTime() + 37_123),
      'monitor-a',
      intervalMilliseconds,
    )

    expect(first.getTime() % intervalMilliseconds).toBe(
      later.getTime() % intervalMilliseconds,
    )
    expect(first.getTime()).toBeGreaterThan(now.getTime())
  })

  it('selects a future occurrence of an absolute phase', () => {
    const phase = 15_000
    const atSamePhase = new Date(
      Math.floor(now.getTime() / intervalMilliseconds) * intervalMilliseconds + phase,
    )
    const next = nextTimeAtPhase(atSamePhase, phase, intervalMilliseconds)

    expect(next.getTime() - atSamePhase.getTime()).toBe(intervalMilliseconds)
  })
})
