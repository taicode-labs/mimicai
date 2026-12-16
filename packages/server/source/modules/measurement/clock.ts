import { performance } from 'node:perf_hooks'

import type {
  ClockAnchor,
  MonotonicClock,
  MonotonicDuration,
  MonotonicInstant,
} from './types'

interface AnchoredMonotonicClockInput {
  readonly monotonicNowMilliseconds: () => number
  readonly epochNowMilliseconds: () => number
}

function assertFiniteMilliseconds(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}必须是有限毫秒数`)
  }
  return value
}

export function createAnchoredMonotonicClock(input: AnchoredMonotonicClockInput): MonotonicClock {
  const initialMonotonic = assertFiniteMilliseconds(
    input.monotonicNowMilliseconds(),
    '单调时钟读数',
  )
  const initialEpoch = assertFiniteMilliseconds(input.epochNowMilliseconds(), 'epoch 时间')
  const anchor: ClockAnchor = Object.freeze({
    monotonicMilliseconds: initialMonotonic,
    epochMilliseconds: initialEpoch,
  })
  let lastMonotonic = initialMonotonic

  return {
    anchor,
    now(): MonotonicInstant {
      const candidate = assertFiniteMilliseconds(
        input.monotonicNowMilliseconds(),
        '单调时钟读数',
      )
      if (candidate > lastMonotonic) {
        lastMonotonic = candidate
      }
      return {
        monotonicMilliseconds: lastMonotonic,
        epochMilliseconds: anchor.epochMilliseconds + (lastMonotonic - anchor.monotonicMilliseconds),
      }
    },
  }
}

export function createSystemMonotonicClock(): MonotonicClock {
  return createAnchoredMonotonicClock({
    monotonicNowMilliseconds: () => performance.now(),
    epochNowMilliseconds: () => Date.now(),
  })
}

/**
 * 用同一时钟上的两个单调 instant 求持续时间。若调用方传入逆序读数，
 * 返回零时长并显式标记 regressed，避免静默制造负耗时事实。
 */
export function elapsedMonotonic(started: MonotonicInstant, finished: MonotonicInstant): MonotonicDuration {
  const delta = finished.monotonicMilliseconds - started.monotonicMilliseconds
  if (delta < 0) {
    return { durationMilliseconds: 0, regressed: true }
  }
  return { durationMilliseconds: delta, regressed: false }
}

export function epochMillisecondsToDate(epochMilliseconds: number): Date {
  return new Date(assertFiniteMilliseconds(epochMilliseconds, 'epoch 时间'))
}
