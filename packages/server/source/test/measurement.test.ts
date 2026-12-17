import {
  createExecutedObservationContext,
  observationContextDigest,
} from '@modules/execution'
import type {
  MeasurementIssue,
  ObservationAnalysisRow,
  ObservationContextFact,
  ObservationPlanFact,
} from '@modules/measurement'
import {
  analyzeObservations,
  attributeMeasurement,
  createAnchoredMonotonicClock,
  elapsedMonotonic,
  experimentUnitKey,
  meanConfidenceInterval,
  summarizeObservationAnalysis,
  withBaselineSamplePolicy,
} from '@modules/measurement'
import { describe, expect, it } from 'vitest'

describe('monotonic measurement clock', () => {
  it('measures elapsed milliseconds when wall time moves backwards', () => {
    let monotonicMilliseconds = 100
    let epochMilliseconds = 1_700_000_000_000
    const clock = createAnchoredMonotonicClock({
      monotonicNowMilliseconds: () => monotonicMilliseconds,
      epochNowMilliseconds: () => epochMilliseconds,
    })
    const started = clock.now()

    monotonicMilliseconds = 105
    epochMilliseconds -= 60_000
    const finished = clock.now()
    const elapsed = elapsedMonotonic(started, finished)

    expect(elapsed).toEqual({ durationMilliseconds: 5, regressed: false })
    expect(finished.epochMilliseconds - started.epochMilliseconds).toBe(5)
  })

  it('never lets a clock regression produce negative elapsed time', () => {
    let monotonicMilliseconds = 100
    const clock = createAnchoredMonotonicClock({
      monotonicNowMilliseconds: () => monotonicMilliseconds,
      epochNowMilliseconds: () => 1_700_000_000_000,
    })
    const first = clock.now()
    monotonicMilliseconds = 99
    const regressedClockReading = clock.now()
    const rawRegression = elapsedMonotonic(
      { monotonicMilliseconds: 2_000, epochMilliseconds: 2_000 },
      { monotonicMilliseconds: 1_999, epochMilliseconds: 1_999 },
    )

    expect(regressedClockReading).toEqual(first)
    expect(rawRegression).toEqual({ durationMilliseconds: 0, regressed: true })
  })
})

describe('signed gateway attribution', () => {
  const baseline = [10, 12, 11].map((totalDurationMilliseconds, index) => ({
    id: `baseline-${index + 1}`,
    succeeded: true,
    totalDurationMilliseconds,
    contextMatches: true,
  }))

  const formal = [
    {
      id: 'request-1',
      succeeded: true,
      validPlan: true,
      observedLatencyMilliseconds: 100,
      plannedLatencyMilliseconds: 100,
      observedGenerationSpeed: 120,
      plannedGenerationSpeed: 100,
      observedThroughputSpeed: 220,
      plannedThroughputSpeed: 200,
    },
    {
      id: 'request-2',
      succeeded: true,
      validPlan: true,
      observedLatencyMilliseconds: 95,
      plannedLatencyMilliseconds: 100,
      observedGenerationSpeed: 110,
      plannedGenerationSpeed: 100,
      observedThroughputSpeed: 220,
      plannedThroughputSpeed: 200,
    },
    {
      id: 'request-3',
      succeeded: true,
      validPlan: true,
      observedLatencyMilliseconds: 98,
      plannedLatencyMilliseconds: 100,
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
      computedTime: '2026-12-15T00:00:00.000Z',
    })

    expect(result.validity).toBe('valid')
    expect(result.methodologyVersion).toBe('mimicai-attribution-v1')
    expect(result.gatewayLatency).not.toBeNull()
    expect(result.gatewayLatency!.estimateMilliseconds).toBeLessThan(0)
    expect(result.gatewayLatency!.lowerMilliseconds).toBeLessThan(result.gatewayLatency!.estimateMilliseconds)
    expect(result.gatewayLatency!.upperMilliseconds).toBeGreaterThan(result.gatewayLatency!.estimateMilliseconds)
    expect(result.gatewayLatency!.baselineDispersionMilliseconds).toBeCloseTo(1, 6)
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
          succeeded: true,
          totalDurationMilliseconds: 1,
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
    expect(result.gatewayLatency!.estimateMilliseconds).toBeLessThan(0)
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

  it('degrades explicitly low startup baseline configurations and keeps 100 samples valid', () => {
    const samplesWithPolicy = (configuredSamples: number) => Array.from(
      { length: configuredSamples },
      (_, index) => withBaselineSamplePolicy({
        id: `baseline-${configuredSamples}-${index}`,
        succeeded: true,
        totalDurationMilliseconds: 10 + (index % 3),
        contextMatches: true,
        issues: [],
      }, configuredSamples),
    )

    const low = attributeMeasurement({
      formal,
      baseline: samplesWithPolicy(99),
    })
    expect(low.validity).toBe('degraded')
    expect(low.validityReasons.map((reason) => reason.code))
      .toContain('BASELINE_SAMPLE_SIZE_LOW')

    const recommended = attributeMeasurement({
      formal,
      baseline: samplesWithPolicy(100),
    })
    expect(recommended.validity).toBe('valid')
    expect(recommended.validityReasons).toEqual([])

    expect(withBaselineSamplePolicy({ issues: [] as MeasurementIssue[] }, 1).issues.map((issue) => issue.code))
      .toEqual(['BASELINE_SAMPLE_SIZE_LOW'])
    expect(withBaselineSamplePolicy({ issues: [] }, 0).issues).toEqual([])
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

const experimentContext: ObservationContextFact = {
  phase: 'formal',
  batchId: 'batch-a',
  stage: 'fixed',
  concurrency: 1,
  connectionMode: 'shared-agent',
  protocol: 'openai-chat',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: 'sha256-request',
}

const simulationPlan: ObservationPlanFact = {
  protocol: 'openai-chat',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMilliseconds: 100,
    generationSpeed: 100,
    generationDurationMilliseconds: 1000,
    totalDurationMilliseconds: 1100,
    inputUnits: 100,
    outputUnits: 100,
  },
}

function baselineRow(id: string, totalDurationMilliseconds: number, context = experimentContext, succeeded = true): ObservationAnalysisRow {
  return {
    id,
    kind: 'baseline',
    succeeded,
    protocol: context.protocol,
    streaming: context.streaming,
    latencyMilliseconds: totalDurationMilliseconds,
    totalDurationMilliseconds,
    generationSpeed: null,
    throughputSpeed: null,
    inputUnits: null,
    outputUnits: null,
    context,
    plan: null,
    issues: [],
  }
}

function formalRow(id: string, latencyMilliseconds: number, observedGenerationSpeed: number | null, observedThroughputSpeed: number | null, context = experimentContext, plan: ObservationPlanFact | null = simulationPlan): ObservationAnalysisRow {
  return {
    id,
    kind: 'formal',
    succeeded: true,
    protocol: context.protocol,
    streaming: context.streaming,
    latencyMilliseconds,
    totalDurationMilliseconds: 1200,
    generationSpeed: observedGenerationSpeed,
    throughputSpeed: observedThroughputSpeed,
    inputUnits: 100,
    outputUnits: 100,
    context,
    plan,
    issues: [],
  }
}

describe('observation attribution analysis', () => {
  it('builds stable unit keys from batch-independent semantic request digests', () => {
    const baselineContext = {
      ...experimentContext,
      batchId: 'baseline-batch',
    }
    const formalContext = {
      ...experimentContext,
      batchId: 'formal-batch',
    }

    expect(experimentUnitKey(baselineContext)).toBe(experimentUnitKey(formalContext))
    expect(experimentUnitKey({
      ...formalContext,
      requestDigest: 'sha256-other-request',
    })).not.toBe(experimentUnitKey(formalContext))
    expect(experimentUnitKey({
      ...formalContext,
      concurrency: 8,
    })).not.toBe(experimentUnitKey(formalContext))
  })

  it('pairs baseline samples across batches and keeps signed per-request costs', () => {
    const formalContext = { ...experimentContext, batchId: 'batch-b' }
    const rows: ObservationAnalysisRow[] = [
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 12),
      baselineRow('baseline-3', 11),
      formalRow('formal-1', 100, 120, 220, formalContext),
      formalRow('formal-2', 95, 110, 220, formalContext),
      formalRow('formal-3', 98, 115, 230, formalContext),
    ]

    const analysis = analyzeObservations(rows, { computedTime: '2026-12-15T00:00:00.000Z' })

    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.methodologyVersion).toBe('mimicai-attribution-v1')
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds).toBeCloseTo(-40 / 3, 6)
    expect(analysis.units[0]?.result.gatewayLatency?.baselineMeanMilliseconds).toBeCloseTo(11, 6)
    expect(analysis.units[0]?.result.gatewayLatency?.baselineDispersionMilliseconds).toBeCloseTo(1, 6)
    expect(analysis.units[0]?.result.gatewayLatency?.baselineSampleSize).toBe(3)
    expect(analysis.units[0]?.result.speedLoss.generation?.estimate).toBeCloseTo(-0.15, 6)
    expect(analysis.units[0]?.result.speedLoss.throughput?.estimate).toBeCloseTo(-0.1166666667, 6)
    expect(analysis.observations.get('formal-1')).toMatchObject({
      baselineMeanMilliseconds: 11,
      gatewayLatencyMilliseconds: -11,
      planAssociationValid: true,
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v1',
    })
    expect(analysis.observations.get('formal-2')?.gatewayLatencyMilliseconds).toBeCloseTo(-16, 6)
    expect(analysis.observations.get('formal-3')?.generationSpeedLoss).toBeCloseTo(-0.15, 6)
    expect(analysis.observations.has('baseline-1')).toBe(false)
  })

  it('uses the semantic request digest for both unit grouping and context identity', () => {
    const baselineContext = { ...experimentContext, batchId: 'baseline-batch' }
    const formalContext = { ...experimentContext, batchId: 'formal-batch' }
    const analysis = analyzeObservations([
      baselineRow('baseline-1', 10, baselineContext),
      baselineRow('baseline-2', 11, baselineContext),
      baselineRow('baseline-3', 12, baselineContext),
      formalRow('formal-1', 100, 100, 200, formalContext),
      formalRow('formal-2', 100, 100, 200, formalContext),
      formalRow('formal-3', 100, 100, 200, formalContext),
    ])

    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.observations.get('formal-1')?.gatewayLatencyMilliseconds).toBeCloseTo(-11, 6)

    const baselineExecution = createExecutedObservationContext({
      context: {
        phase: 'formal',
        batchId: 'batch-a',
        stage: 'fixed',
        concurrency: 1,
        connectionMode: 'shared-agent',
      },
      protocol: 'openai-chat',
      path: '/v1/chat/completions',
      streaming: true,
      requestDigest: 'sha256-request',
    })
    const anotherBatchExecution = createExecutedObservationContext({
      context: {
        phase: 'formal',
        batchId: 'batch-b',
        stage: 'fixed',
        concurrency: 1,
        connectionMode: 'shared-agent',
      },
      protocol: 'openai-chat',
      path: '/v1/chat/completions',
      streaming: true,
      requestDigest: 'sha256-request',
    })
    expect(observationContextDigest(anotherBatchExecution)).toBe(
      observationContextDigest(baselineExecution),
    )
    expect(observationContextDigest({
      ...baselineExecution,
      requestDigest: 'sha256-other-request',
    })).not.toBe(observationContextDigest(baselineExecution))
  })

  it('isolates experiment units by concurrency and stage', () => {
    const lowContext = { ...experimentContext, batchId: 'low-batch', concurrency: 1, stage: 'fixed' }
    const highContext = { ...experimentContext, batchId: 'high-batch', concurrency: 8, stage: 'fixed' }
    const stagedContext = { ...experimentContext, batchId: 'staged-batch', concurrency: 8, stage: 'turbo' }
    const rows: ObservationAnalysisRow[] = [
      baselineRow('low-baseline-1', 10, lowContext),
      baselineRow('low-baseline-2', 10, lowContext),
      baselineRow('low-baseline-3', 10, lowContext),
      formalRow('low-formal-1', 110, 100, 200, lowContext),
      formalRow('low-formal-2', 110, 100, 200, lowContext),
      formalRow('low-formal-3', 110, 100, 200, lowContext),
      baselineRow('high-baseline-1', 50, highContext),
      baselineRow('high-baseline-2', 50, highContext),
      baselineRow('high-baseline-3', 50, highContext),
      formalRow('high-formal-1', 160, 100, 200, highContext),
      formalRow('high-formal-2', 160, 100, 200, highContext),
      formalRow('high-formal-3', 160, 100, 200, highContext),
      baselineRow('staged-baseline-1', 20, stagedContext),
      baselineRow('staged-baseline-2', 20, stagedContext),
      baselineRow('staged-baseline-3', 20, stagedContext),
      formalRow('staged-formal-1', 130, 100, 200, stagedContext),
      formalRow('staged-formal-2', 130, 100, 200, stagedContext),
      formalRow('staged-formal-3', 130, 100, 200, stagedContext),
    ]

    const analysis = analyzeObservations(rows)

    expect(analysis.units).toHaveLength(3)
    const estimates = analysis.units
      .map((unit) => unit.result.gatewayLatency?.estimateMilliseconds)
      .sort((left, right) => (left ?? 0) - (right ?? 0))
    expect(estimates).toEqual([0, 10, 10])
    expect(analysis.observations.get('low-formal-1')?.gatewayLatencyMilliseconds).toBe(0)
    expect(analysis.observations.get('high-formal-1')?.gatewayLatencyMilliseconds).toBe(10)
    expect(analysis.observations.get('staged-formal-1')?.gatewayLatencyMilliseconds).toBe(10)
    expect(analysis.observations.get('high-formal-1')?.unitKey)
      .not.toBe(analysis.observations.get('staged-formal-1')?.unitKey)
  })

  it('invalidates missing or mismatched plans and withholds per-request costs', () => {
    const mismatchContext = { ...experimentContext, requestDigest: 'sha256-mismatched-request' }
    const mismatchedPlan: ObservationPlanFact = {
      ...simulationPlan,
      protocol: 'anthropic-messages',
    }
    const rows: ObservationAnalysisRow[] = [
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 11),
      baselineRow('baseline-3', 12),
      formalRow('formal-1', 110, 100, 200),
      formalRow('formal-2', 110, 100, 200),
      formalRow('formal-3', 110, 100, 200),
      formalRow('formal-mismatched', 125, 90, 180, mismatchContext, mismatchedPlan),
    ]

    const analysis = analyzeObservations(rows)

    expect(analysis.units).toHaveLength(2)
    const mismatchedUnit = analysis.units.find((unit) => unit.key === analysis.observations.get('formal-mismatched')?.unitKey)
    expect(mismatchedUnit?.result.validity).toBe('invalid')
    expect(mismatchedUnit?.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['PLAN_ASSOCIATION_INVALID', 'INSUFFICIENT_BASELINE_SAMPLES', 'INSUFFICIENT_FORMAL_SAMPLES']),
    )
    expect(analysis.observations.get('formal-mismatched')).toMatchObject({
      planAssociationValid: false,
      gatewayLatencyMilliseconds: null,
      generationSpeedLoss: null,
      throughputSpeedLoss: null,
      validity: 'invalid',
    })

    const missingPlanContext = { ...experimentContext, requestDigest: 'sha256-missing-plan' }
    const missingPlanAnalysis = analyzeObservations([
      baselineRow('missing-baseline-1', 10, missingPlanContext),
      baselineRow('missing-baseline-2', 10, missingPlanContext),
      baselineRow('missing-baseline-3', 10, missingPlanContext),
      formalRow('missing-formal-1', 110, 100, 200, missingPlanContext, null),
      formalRow('missing-formal-2', 110, 100, 200, missingPlanContext, null),
      formalRow('missing-formal-3', 110, 100, 200, missingPlanContext, null),
    ])
    expect(missingPlanAnalysis.units[0]?.result.validity).toBe('invalid')
    expect(missingPlanAnalysis.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('PLAN_ASSOCIATION_INVALID')
    expect(missingPlanAnalysis.observations.get('missing-formal-1')?.gatewayLatencyMilliseconds).toBeNull()
  })

  it('marks insufficient or failed baselines as invalid without fabricating costs', () => {
    const insufficient = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 11),
      formalRow('formal-1', 110, 100, 200),
      formalRow('formal-2', 110, 100, 200),
      formalRow('formal-3', 110, 100, 200),
    ])
    expect(insufficient.units[0]?.result.validity).toBe('invalid')
    expect(insufficient.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('INSUFFICIENT_BASELINE_SAMPLES')
    expect(insufficient.units[0]?.result.gatewayLatency?.baselineSampleSize).toBe(2)
    expect(insufficient.observations.get('formal-1')).toMatchObject({
      baselineMeanMilliseconds: 10.5,
      gatewayLatencyMilliseconds: null,
      generationSpeedLoss: null,
      throughputSpeedLoss: null,
      validity: 'invalid',
    })

    const failed = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 11),
      baselineRow('baseline-3', 12, experimentContext, false),
      formalRow('formal-1', 110, 100, 200),
      formalRow('formal-2', 110, 100, 200),
      formalRow('formal-3', 110, 100, 200),
    ])
    expect(failed.units[0]?.result.validity).toBe('invalid')
    expect(failed.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('BASELINE_OBSERVATION_FAILED')
  })

  it('does not require throughput attribution when the protocol lacks input units', () => {
    const planWithoutInput: ObservationPlanFact = {
      ...simulationPlan,
      timing: {
        ...simulationPlan.timing,
        inputUnits: null,
      },
    }
    const analysis = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 11),
      baselineRow('baseline-3', 12),
      formalRow('formal-1', 110, 100, null, experimentContext, planWithoutInput),
      formalRow('formal-2', 110, 100, null, experimentContext, planWithoutInput),
      formalRow('formal-3', 110, 100, null, experimentContext, planWithoutInput),
    ])

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.speedLoss.generation?.sampleSize).toBe(3)
    expect(analysis.units[0]?.result.speedLoss.throughput).toBeNull()
    expect(analysis.observations.get('formal-1')?.throughputSpeedLoss).toBeNull()
  })

  it('summarizes signed attribution and actual plan values without truncation', () => {
    const analysis = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 12),
      baselineRow('baseline-3', 11),
      formalRow('formal-1', 100, 120, 220),
      formalRow('formal-2', 95, 110, 220),
      formalRow('formal-3', 98, 115, 230),
    ], { computedTime: '2026-12-15T00:00:00.000Z' })

    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.validity).toBe('valid')
    expect(summary.validityReasons).toEqual([])
    expect(summary.methodologyVersion).toBe('mimicai-attribution-v1')
    expect(summary.units).toHaveLength(1)
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.gatewayLatency.averageMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(summary.gatewayLatency.p50Milliseconds).toBe(-13)
    expect(summary.gatewayLatency.p95Milliseconds).toBe(-11)
    expect(summary.generationSpeedLoss.sampleSize).toBe(3)
    expect(summary.generationSpeedLoss.average).toBeCloseTo(-0.15, 10)
    expect(summary.generationSpeedLoss.p50).toBeCloseTo(-0.15, 10)
    expect(summary.generationSpeedLoss.p95).toBeCloseTo(-0.1, 10)
    expect(summary.throughputSpeedLoss.sampleSize).toBe(3)
    expect(summary.throughputSpeedLoss.average).toBeCloseTo(-0.35 / 3, 10)
    expect(summary.throughputSpeedLoss.p50).toBeCloseTo(-0.1, 10)
    expect(summary.throughputSpeedLoss.p95).toBeCloseTo(-0.1, 10)
    expect(summary.plan).toEqual({
      sampleSize: 3,
      latencyAverageMilliseconds: 100,
      generationSpeedAverage: 100,
      throughputSpeedAverage: 200,
    })
  })

  it('keeps invalid units visible while excluding them from summary distributions', () => {
    const invalidContext = {
      ...experimentContext,
      requestDigest: 'sha256-other-request',
    }
    const mismatchedPlan: ObservationPlanFact = {
      ...simulationPlan,
      protocol: 'anthropic-messages',
    }
    const analysis = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 12),
      baselineRow('baseline-3', 11),
      formalRow('formal-1', 100, 120, 220),
      formalRow('formal-2', 95, 110, 220),
      formalRow('formal-3', 98, 115, 230),
      formalRow('formal-invalid', 80, 90, 180, invalidContext, mismatchedPlan),
    ])

    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.validity).toBe('invalid')
    expect(summary.units).toHaveLength(2)
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.gatewayLatency.averageMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(summary.generationSpeedLoss.sampleSize).toBe(3)
    expect(summary.throughputSpeedLoss.sampleSize).toBe(3)
    expect(summary.plan.sampleSize).toBe(3)
    expect(summary.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'PLAN_ASSOCIATION_INVALID',
        'PLAN_PROTOCOL_MISMATCH',
        'INSUFFICIENT_BASELINE_SAMPLES',
        'INSUFFICIENT_FORMAL_SAMPLES',
      ]),
    )
    expect(new Set(
      summary.validityReasons.map((reason) => (
        `${reason.severity}:${reason.code}:${reason.message}`
      )),
    ).size).toBe(summary.validityReasons.length)
  })

  it('handles degraded, empty, and mixed-methodology analyses explicitly', () => {
    const base = analyzeObservations([
      baselineRow('baseline-1', 10),
      baselineRow('baseline-2', 11),
      baselineRow('baseline-3', 12),
      formalRow('formal-1', 110, 100, 200),
      formalRow('formal-2', 110, 100, 200),
      formalRow('formal-3', 110, 100, 200),
    ])
    const unit = base.units[0]!
    const warning = {
      code: 'TIMER_DRIFT_WARNING',
      severity: 'warning' as const,
      message: '定时漂移接近策略上限',
    }
    const degraded = summarizeObservationAnalysis({
      units: [{
        ...unit,
        result: {
          ...unit.result,
          validity: 'degraded',
          validityReasons: [warning],
        },
      }],
      observations: new Map(
        [...base.observations].map(([id, observation]) => [
          id,
          {
            ...observation,
            validity: 'degraded' as const,
            validityReasons: [warning],
          },
        ]),
      ),
    })
    expect(degraded.validity).toBe('degraded')
    expect(degraded.gatewayLatency.sampleSize).toBe(3)
    expect(degraded.validityReasons).toEqual([warning])

    const empty = summarizeObservationAnalysis(analyzeObservations([]))
    expect(empty).toMatchObject({
      validity: 'invalid',
      methodologyVersion: null,
      gatewayLatency: {
        sampleSize: 0,
        averageMilliseconds: null,
        p50Milliseconds: null,
        p95Milliseconds: null,
      },
    })
    expect(empty.validityReasons.map((reason) => reason.code)).toContain(
      'NO_FORMAL_OBSERVATIONS',
    )

    const mixed = summarizeObservationAnalysis({
      ...base,
      units: [
        unit,
        {
          ...unit,
          key: `${unit.key}:v2`,
          result: {
            ...unit.result,
            methodologyVersion: 'mimicai-attribution-v2',
          },
        },
      ],
    })
    expect(mixed.validity).toBe('invalid')
    expect(mixed.methodologyVersion).toBeNull()
    expect(mixed.gatewayLatency.sampleSize).toBe(0)
    expect(mixed.plan.sampleSize).toBe(0)
    expect(mixed.validityReasons.map((reason) => reason.code)).toContain(
      'MIXED_METHODOLOGY_VERSIONS',
    )
  })

  it('selects the highest valid turbo stage without hiding an invalid higher stage', () => {
    const stableContext = {
      ...experimentContext,
      stage: 'turbo',
      concurrency: 2,
    }
    const unstableContext = {
      ...experimentContext,
      stage: 'turbo',
      concurrency: 4,
    }
    const analysis = analyzeObservations([
      baselineRow('stable-baseline-1', 10, stableContext),
      baselineRow('stable-baseline-2', 11, stableContext),
      baselineRow('stable-baseline-3', 12, stableContext),
      formalRow('stable-formal-1', 110, 100, 200, stableContext),
      formalRow('stable-formal-2', 111, 100, 200, stableContext),
      formalRow('stable-formal-3', 112, 100, 200, stableContext),
      baselineRow('unstable-baseline-1', 10, unstableContext),
      baselineRow('unstable-baseline-2', 11, unstableContext),
      baselineRow('unstable-baseline-3', 12, unstableContext),
      formalRow('unstable-formal-1', 140, 80, 160, unstableContext),
    ])

    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.validity).toBe('invalid')
    expect(summary.conclusion).toMatchObject({
      validity: 'valid',
      overallValidity: 'invalid',
      selection: 'highest_valid_concurrency',
      primaryUnit: {
        concurrency: 2,
        validity: 'valid',
      },
      formal: {
        total: 4,
        successful: 4,
        failed: 0,
        usable: 3,
      },
      units: {
        total: 2,
        valid: 1,
        degraded: 0,
        invalid: 1,
      },
    })
    expect(summary.conclusion.overallValidityReasons.map((reason) => reason.code))
      .toContain('INSUFFICIENT_FORMAL_SAMPLES')
  })
})
