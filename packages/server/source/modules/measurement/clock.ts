import { performance } from 'node:perf_hooks'

import type {
  ClockAnchor,
  MonotonicClock,
  MonotonicDuration,
  MonotonicInstant,
} from './types'

interface AnchoredMonotonicClockInput {
  readonly monotonicNowMs: () => number
  readonly epochNowMs: () => number
}

function assertFiniteMilliseconds(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}必须是有限毫秒数`)
  }
  return value
}

export function createAnchoredMonotonicClock(input: AnchoredMonotonicClockInput): MonotonicClock {
  const initialMonotonic = assertFiniteMilliseconds(
    input.monotonicNowMs(),
    '单调时钟读数',
  )
  const initialEpoch = assertFiniteMilliseconds(input.epochNowMs(), 'epoch 时间')
  const anchor: ClockAnchor = Object.freeze({
    monotonicMs: initialMonotonic,
    epochMs: initialEpoch,
  })
  let lastMonotonic = initialMonotonic

  return {
    anchor,
    now(): MonotonicInstant {
      const candidate = assertFiniteMilliseconds(
        input.monotonicNowMs(),
        '单调时钟读数',
      )
      if (candidate > lastMonotonic) {
        lastMonotonic = candidate
      }
      return {
        monotonicMs: lastMonotonic,
        epochMs: anchor.epochMs + (lastMonotonic - anchor.monotonicMs),
      }
    },
  }
}

export function createSystemMonotonicClock(): MonotonicClock {
  return createAnchoredMonotonicClock({
    monotonicNowMs: () => performance.now(),
    epochNowMs: () => Date.now(),
  })
}

/**
 * 用同一时钟上的两个单调 instant 求持续时间。若调用方传入逆序读数，
 * 返回零时长并显式标记 regressed，避免静默制造负耗时事实。
 */
export function elapsedMonotonic(started: MonotonicInstant, finished: MonotonicInstant): MonotonicDuration {
  const delta = finished.monotonicMs - started.monotonicMs
  if (delta < 0) {
    return { durationMs: 0, regressed: true }
  }
  return { durationMs: delta, regressed: false }
}

export function epochMillisecondsToDate(epochMs: number): Date {
  return new Date(assertFiniteMilliseconds(epochMs, 'epoch 时间'))
}
