import {
  attributeMeasurement,
  createAnchoredMonotonicClock,
  elapsedMonotonic,
  meanConfidenceInterval,
} from '@modules/measurement'
import { describe, expect, it } from 'vitest'

describe('monotonic measurement clock', () => {
  it('measures elapsed milliseconds when wall time moves backwards', () => {
    let monotonicMs = 100
    let epochMs = 1_700_000_000_000
    const clock = createAnchoredMonotonicClock({
      monotonicNowMs: () => monotonicMs,
      epochNowMs: () => epochMs,
    })
    const started = clock.now()

    monotonicMs = 105
    epochMs -= 60_000
    const finished = clock.now()
    const elapsed = elapsedMonotonic(started, finished)

    expect(elapsed).toEqual({ durationMs: 5, regressed: false })
    expect(finished.epochMs - started.epochMs).toBe(5)
  })

  it('never lets a clock regression produce negative elapsed time', () => {
    let monotonicMs = 100
    const clock = createAnchoredMonotonicClock({
      monotonicNowMs: () => monotonicMs,
      epochNowMs: () => 1_700_000_000_000,
    })
    const first = clock.now()
    monotonicMs = 99
    const regressedClockReading = clock.now()
    const rawRegression = elapsedMonotonic(
      { monotonicMs: 2_000, epochMs: 2_000 },
      { monotonicMs: 1_999, epochMs: 1_999 },
    )

    expect(regressedClockReading).toEqual(first)
    expect(rawRegression).toEqual({ durationMs: 0, regressed: true })
  })
})

describe('signed gateway attribution', () => {
  const baseline = [10, 12, 11].map((totalDurationMs, index) => ({
    id: `baseline-${index + 1}`,
    ok: true,
    totalDurationMs,
    contextMatches: true,
  }))

  const formal = [
    {
      id: 'request-1',
      ok: true,
      validPlan: true,
      observedLatencyMs: 100,
      plannedLatencyMs: 100,
      observedGenerationSpeed: 120,
      plannedGenerationSpeed: 100,
      observedThroughputSpeed: 220,
      plannedThroughputSpeed: 200,
    },
    {
      id: 'request-2',
      ok: true,
      validPlan: true,
      observedLatencyMs: 95,
      plannedLatencyMs: 100,
      observedGenerationSpeed: 110,
      plannedGenerationSpeed: 100,
      observedThroughputSpeed: 220,
      plannedThroughputSpeed: 200,
    },
    {
      id: 'request-3',
      ok: true,
      validPlan: true,
      observedLatencyMs: 98,
      plannedLatencyMs: 100,
      observedGenerationSpeed: 115,
      plannedGenerationSpeed: 100,
      observedThroughputSpeed: 230,
      plannedThroughputSpeed: 200,
    },
  ] as const

  it('preserves negative latency and speed-loss estimates without truncation', () => {
    const result = attributeMeasurement({
      formal,
      baseline,
      requiredSpeedMetrics: ['generation', 'throughput'],
      computedAt: '2026-12-15T00:00:00.000Z',
    })

    expect(result.validity).toBe('valid')
    expect(result.methodologyVersion).toBe('mimicai-attribution-v1')
    expect(result.gatewayLatency).not.toBeNull()
    expect(result.gatewayLatency!.estimateMs).toBeLessThan(0)
    expect(result.gatewayLatency!.lowerMs).toBeLessThan(result.gatewayLatency!.estimateMs)
    expect(result.gatewayLatency!.upperMs).toBeGreaterThan(result.gatewayLatency!.estimateMs)
    expect(result.gatewayLatency!.baselineDispersionMs).toBeCloseTo(1, 6)
    expect(result.speedLoss.generation).not.toBeNull()
    expect(result.speedLoss.generation!.estimate).toBeCloseTo(-0.15, 6)
    expect(result.speedLoss.generation!.upper).toBeLessThan(0)
    expect(result.speedLoss.throughput).not.toBeNull()
    expect(result.speedLoss.throughput!.estimate).toBeCloseTo(
      1 - (220 + 220 + 230) / 600,
      6,
    )
    expect(result.gatewayLatency!.confidenceLevel).toBe(0.95)
  })

  it('invalidates the unit for missing plan association or insufficient baseline', () => {
    const result = attributeMeasurement({
      formal: [
        ...formal.slice(0, 2),
        {
          ...formal[2],
          validPlan: false,
        },
      ],
      baseline: baseline.slice(0, 2),
    })

    expect(result.validity).toBe('invalid')
    expect(result.validityReasons.map((reason) => reason.code)).toEqual([
      'PLAN_ASSOCIATION_INVALID',
      'INSUFFICIENT_BASELINE_SAMPLES',
      'INSUFFICIENT_FORMAL_SAMPLES',
    ])
  })

  it('excludes baseline samples from a different experiment context', () => {
    const result = attributeMeasurement({
      formal,
      baseline: [
        ...baseline,
        {
          id: 'baseline-mismatch',
          ok: true,
          totalDurationMs: 1,
          contextMatches: false,
        },
      ],
    })

    expect(result.validity).toBe('invalid')
    expect(result.validityReasons.map((reason) => reason.code)).toContain(
      'BASELINE_CONTEXT_MISMATCH',
    )
    expect(result.counts.baselineUsable).toBe(3)
    expect(result.gatewayLatency!.baselineSampleSize).toBe(3)
    expect(result.gatewayLatency!.estimateMs).toBeLessThan(0)
  })

  it('turns warning observations into degraded and error observations into invalid', () => {
    const degraded = attributeMeasurement({
      formal,
      baseline,
      instrumentIssues: [{
        code: 'TIMER_DRIFT_WARNING',
        severity: 'warning',
        message: '定时漂移接近策略上限',
      }],
    })
    expect(degraded.validity).toBe('degraded')

    const invalid = attributeMeasurement({
      formal,
      baseline,
      instrumentIssues: [{
        code: 'EVENT_LOOP_BLOCKED',
        severity: 'error',
        message: '事件循环阻塞超过归因阈值',
      }],
    })
    expect(invalid.validity).toBe('invalid')
    expect(invalid.validityReasons[0]?.code).toBe('EVENT_LOOP_BLOCKED')
  })
})

describe('confidence interval statistics', () => {
  it('combines independent formal and baseline variance components', () => {
    const interval = meanConfidenceInterval(100, [
      { sampleSize: 9, sampleVariance: 400 },
      { sampleSize: 4, sampleVariance: 100 },
    ])

    expect(interval).not.toBeNull()
    expect(interval!.standardError).toBeCloseTo(Math.sqrt(400 / 9 + 100 / 4), 10)
    expect(interval!.degreesOfFreedom).toBeGreaterThan(3)
    expect(interval!.degreesOfFreedom).toBeLessThan(12)
    expect(interval!.lower).toBeLessThan(100)
    expect(interval!.upper).toBeGreaterThan(100)
  })
})
