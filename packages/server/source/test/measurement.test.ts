import {
  createExecutedObservationContext,
  observationContextDigest,
} from '@modules/execution'
import type {
  ComparisonGroupObservation,
  ObservationAnalysisRow,
  ObservationContextFact,
  ObservationPlanFact,
  ProbeObservation,
} from '@modules/measurement'
import {
  analyzeObservations,
  attributeMeasurement,
  createAnchoredMonotonicClock,
  elapsedMonotonic,
  experimentUnitKey,
  meanConfidenceInterval,
  summarizeObservationAnalysis,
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

function probe(id: string, totalDurationMilliseconds: number, overrides: Partial<ProbeObservation> = {}): ProbeObservation {
  return {
    id,
    succeeded: true,
    totalDurationMilliseconds,
    contextMatches: true,
    ...overrides,
  }
}

interface ComparisonGroupInput {
  readonly formalObserved: number
  readonly formalPlanned?: number
  readonly gatewayProbe: number | null
  readonly mimicaiProbe: number | null
  readonly observedGenerationSpeed?: number
  readonly plannedGenerationSpeed?: number
  readonly observedThroughputSpeed?: number
  readonly plannedThroughputSpeed?: number
}

function comparisonGroup(id: string, input: ComparisonGroupInput): ComparisonGroupObservation {
  const planned = input.formalPlanned ?? 100
  return {
    id,
    formal: {
      id: `formal-${id}`,
      succeeded: true,
      validPlan: true,
      observedLatencyMilliseconds: input.formalObserved,
      plannedLatencyMilliseconds: planned,
      observedGenerationSpeed: input.observedGenerationSpeed ?? 100,
      plannedGenerationSpeed: input.plannedGenerationSpeed ?? 100,
      observedThroughputSpeed: input.observedThroughputSpeed ?? 200,
      plannedThroughputSpeed: input.plannedThroughputSpeed ?? 200,
    },
    gatewayProbe: input.gatewayProbe === null
      ? null
      : probe(`gateway-${id}`, input.gatewayProbe),
    mimicaiProbe: input.mimicaiProbe === null
      ? null
      : probe(`mimicai-${id}`, input.mimicaiProbe),
  }
}

function signedGroups(): ComparisonGroupObservation[] {
  return [
    comparisonGroup('1', {
      formalObserved: 100,
      gatewayProbe: 15,
      mimicaiProbe: 10,
      observedGenerationSpeed: 120,
      observedThroughputSpeed: 220,
    }),
    comparisonGroup('2', {
      formalObserved: 95,
      gatewayProbe: 17,
      mimicaiProbe: 11,
      observedGenerationSpeed: 110,
      observedThroughputSpeed: 220,
    }),
    comparisonGroup('3', {
      formalObserved: 98,
      gatewayProbe: 18,
      mimicaiProbe: 12,
      observedGenerationSpeed: 115,
      observedThroughputSpeed: 230,
    }),
  ]
}

describe('same-group concurrent latency attribution', () => {
  it('computes all four signed losses from paired observations without truncation', () => {
    const result = attributeMeasurement({
      groups: signedGroups(),
      requiredSpeedMetrics: ['generation', 'throughput'],
      computedTime: '2026-12-15T00:00:00.000Z',
    })

    expect(result.validity).toBe('valid')
    expect(result.methodologyVersion).toBe('mimicai-attribution-v2')
    expect(result.counts).toMatchObject({
      formalTotal: 3,
      formalSuccessful: 3,
      comparisonTotal: 3,
      comparisonComplete: 3,
      gatewayProbeTotal: 3,
      gatewayProbeSuccessful: 3,
      mimicaiProbeTotal: 3,
      mimicaiProbeSuccessful: 3,
    })
    expect(result.mimicaiServiceLatency?.estimateMilliseconds).toBeCloseTo(11, 10)
    expect(result.gatewayEmptyLatency?.estimateMilliseconds).toBeCloseTo(17 / 3, 10)
    expect(result.gatewayPayloadLatency?.estimateMilliseconds).toBeCloseTo(-19, 10)
    expect(result.gatewayLatency?.estimateMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(
      (result.gatewayEmptyLatency?.estimateMilliseconds ?? 0)
      + (result.gatewayPayloadLatency?.estimateMilliseconds ?? 0),
    ).toBeCloseTo(result.gatewayLatency?.estimateMilliseconds ?? 0, 10)
    expect(result.gatewayLatency!.lowerMilliseconds).toBeLessThan(result.gatewayLatency!.estimateMilliseconds)
    expect(result.gatewayLatency!.upperMilliseconds).toBeGreaterThan(result.gatewayLatency!.estimateMilliseconds)
    expect(result.gatewayLatency!.sampleSize).toBe(3)
    expect(result.gatewayLatency!.confidenceLevel).toBe(0.95)
    expect(result.speedLoss.generation!.estimate).toBeCloseTo(-0.15, 10)
    expect(result.speedLoss.generation!.upper).toBeLessThan(0)
    expect(result.speedLoss.throughput!.estimate).toBeCloseTo(-0.35 / 3, 10)
  })

  it('never backfills a missing probe from another group', () => {
    const groups = signedGroups()
    groups[2] = {
      ...groups[2]!,
      mimicaiProbe: null,
    }

    const result = attributeMeasurement({ groups })

    expect(result.validity).toBe('invalid')
    expect(result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'COMPARISON_PROBE_MISSING',
        'INSUFFICIENT_COMPARISON_GROUPS',
      ]),
    )
    expect(result.counts.comparisonComplete).toBe(2)
    expect(result.mimicaiServiceLatency?.sampleSize).toBe(2)
    expect(result.mimicaiServiceLatency?.estimateMilliseconds).toBeCloseTo(10.5, 10)
    expect(result.gatewayLatency?.sampleSize).toBe(2)
  })

  it('excludes a probe from another experiment context and warns for partial groups', () => {
    const groups = signedGroups()
    groups[2] = {
      ...groups[2]!,
      mimicaiProbe: probe('mimicai-mismatch', 1, { contextMatches: false }),
    }

    const result = attributeMeasurement({ groups })

    expect(result.validity).toBe('invalid')
    expect(result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'PROBE_CONTEXT_MISMATCH',
        'INSUFFICIENT_COMPARISON_GROUPS',
      ]),
    )
    expect(result.counts.comparisonComplete).toBe(2)
    expect(result.gatewayLatency?.sampleSize).toBe(2)
  })

  it('marks four groups with one failed counterpart as degraded, not invalid', () => {
    const groups = [
      ...signedGroups(),
      comparisonGroup('4', {
        formalObserved: 102,
        gatewayProbe: 16,
        mimicaiProbe: null,
      }),
    ]
    groups[3] = {
      ...groups[3]!,
      mimicaiProbe: probe('mimicai-failed', 10, { succeeded: false }),
    }

    const result = attributeMeasurement({ groups })

    expect(result.validity).toBe('degraded')
    expect(result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['MIMICAI_PROBE_FAILED', 'INCOMPLETE_COMPARISON_GROUPS']),
    )
    expect(result.counts.comparisonComplete).toBe(3)
    expect(result.mimicaiServiceLatency?.estimateMilliseconds).toBeCloseTo(11, 10)
  })

  it('keeps generic data-integrity issues and errors as non-valid', () => {
    const degraded = attributeMeasurement({
      groups: signedGroups(),
      instrumentIssues: [{
        code: 'OBSERVATION_WRITE_RETRIED',
        severity: 'warning',
        message: '观测写入发生重试',
      }],
    })
    expect(degraded.validity).toBe('degraded')

    const invalid = attributeMeasurement({
      groups: signedGroups(),
      instrumentIssues: [{
        code: 'INSTRUMENT_QUEUE_OVERFLOW',
        severity: 'error',
        message: '观测队列溢出',
      }],
    })
    expect(invalid.validity).toBe('invalid')
    expect(invalid.validityReasons[0]?.code).toBe('INSTRUMENT_QUEUE_OVERFLOW')
  })

})

describe('confidence interval statistics', () => {
  it('combines variance components without changing the estimate', () => {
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
  protocol: 'openai-chat-completions',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: 'sha256-request',
}

const simulationPlan: ObservationPlanFact = {
  protocol: 'openai-chat-completions',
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

function probeRow(id: string, comparisonGroupId: string, probeEndpoint: 'gateway' | 'mimicai', totalDurationMilliseconds: number, context: ObservationContextFact = experimentContext, succeeded = true): ObservationAnalysisRow {
  return {
    id,
    kind: 'probe',
    comparisonGroupId,
    probeEndpoint,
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

function formalRow(id: string, comparisonGroupId: string, latencyMilliseconds: number, observedGenerationSpeed: number | null, observedThroughputSpeed: number | null, context: ObservationContextFact = experimentContext, plan: ObservationPlanFact | null = simulationPlan): ObservationAnalysisRow {
  return {
    id,
    kind: 'formal',
    comparisonGroupId,
    probeEndpoint: null,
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

interface PairedRowsInput {
  readonly index: number
  readonly formalLatency: number
  readonly gatewayProbe: number
  readonly mimicaiProbe: number
  readonly context?: ObservationContextFact
  readonly plan?: ObservationPlanFact | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly formalSucceeded?: boolean
  readonly gatewaySucceeded?: boolean
  readonly mimicaiSucceeded?: boolean
}

function pairedRows(input: PairedRowsInput): ObservationAnalysisRow[] {
  const context = input.context ?? experimentContext
  const groupId = `group-${input.index}`
  const formal = formalRow(
    `formal-${input.index}`,
    groupId,
    input.formalLatency,
    input.generationSpeed === undefined ? 100 : input.generationSpeed,
    input.throughputSpeed === undefined ? 200 : input.throughputSpeed,
    context,
    input.plan === undefined ? simulationPlan : input.plan,
  )
  return [
    input.formalSucceeded === false ? { ...formal, succeeded: false } : formal,
    probeRow(
      `gateway-${input.index}`,
      groupId,
      'gateway',
      input.gatewayProbe,
      context,
      input.gatewaySucceeded ?? true,
    ),
    probeRow(
      `mimicai-${input.index}`,
      groupId,
      'mimicai',
      input.mimicaiProbe,
      context,
      input.mimicaiSucceeded ?? true,
    ),
  ]
}

function signedObservationRows(): ObservationAnalysisRow[] {
  return [
    ...pairedRows({
      index: 1,
      formalLatency: 100,
      gatewayProbe: 15,
      mimicaiProbe: 10,
      generationSpeed: 120,
      throughputSpeed: 220,
    }),
    ...pairedRows({
      index: 2,
      formalLatency: 95,
      gatewayProbe: 17,
      mimicaiProbe: 11,
      generationSpeed: 110,
      throughputSpeed: 220,
    }),
    ...pairedRows({
      index: 3,
      formalLatency: 98,
      gatewayProbe: 18,
      mimicaiProbe: 12,
      generationSpeed: 115,
      throughputSpeed: 230,
    }),
  ]
}

describe('observation attribution analysis', () => {
  it('builds stable unit keys from batch-independent semantic request digests', () => {
    const first = { ...experimentContext, batchId: 'batch-a' }
    const second = { ...experimentContext, batchId: 'batch-b' }

    expect(experimentUnitKey(first)).toBe(experimentUnitKey(second))
    expect(experimentUnitKey({
      ...second,
      requestDigest: 'sha256-other-request',
    })).not.toBe(experimentUnitKey(second))
    expect(experimentUnitKey({
      ...second,
      concurrency: 8,
    })).not.toBe(experimentUnitKey(second))
  })

  it('pairs each formal request with its own gateway and direct probes', () => {
    const analysis = analyzeObservations(signedObservationRows(), {
      computedTime: '2026-12-15T00:00:00.000Z',
    })

    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.methodologyVersion).toBe('mimicai-attribution-v2')
    expect(analysis.units[0]?.result.mimicaiServiceLatency?.estimateMilliseconds)
      .toBeCloseTo(11, 10)
    expect(analysis.units[0]?.result.gatewayEmptyLatency?.estimateMilliseconds)
      .toBeCloseTo(17 / 3, 10)
    expect(analysis.units[0]?.result.gatewayPayloadLatency?.estimateMilliseconds)
      .toBeCloseTo(-19, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .toBeCloseTo(-40 / 3, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.sampleSize).toBe(3)
    expect(analysis.units[0]?.result.speedLoss.generation?.estimate).toBeCloseTo(-0.15, 10)
    expect(analysis.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(-0.35 / 3, 10)
    expect(analysis.observations.get('formal-1')).toMatchObject({
      comparisonGroupId: 'group-1',
      mimicaiServiceLatencyMilliseconds: 10,
      gatewayEmptyLatencyMilliseconds: 5,
      gatewayPayloadLatencyMilliseconds: -15,
      gatewayLatencyMilliseconds: -10,
      planAssociationValid: true,
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v2',
    })
    expect(analysis.observations.get('formal-2')?.gatewayLatencyMilliseconds).toBe(-16)
    expect(analysis.observations.get('formal-3')?.gatewayLatencyMilliseconds).toBe(-14)
    expect(analysis.observations.has('gateway-1')).toBe(false)
    expect(analysis.observations.has('mimicai-1')).toBe(false)
  })

  it('uses semantic request digests for context identity but keeps batch ids out', () => {
    const firstExecution = createExecutedObservationContext({
      context: {
        phase: 'formal',
        batchId: 'batch-a',
        stage: 'fixed',
        concurrency: 1,
        connectionMode: 'shared-agent',
      },
      protocol: 'openai-chat-completions',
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
      protocol: 'openai-chat-completions',
      path: '/v1/chat/completions',
      streaming: true,
      requestDigest: 'sha256-request',
    })

    expect(observationContextDigest(anotherBatchExecution)).toBe(
      observationContextDigest(firstExecution),
    )
    expect(observationContextDigest({
      ...firstExecution,
      requestDigest: 'sha256-other-request',
    })).not.toBe(observationContextDigest(firstExecution))
  })

  it('isolates experiment units by concurrency and stage', () => {
    const lowContext = { ...experimentContext, batchId: 'low', concurrency: 1, stage: 'fixed' }
    const highContext = { ...experimentContext, batchId: 'high', concurrency: 8, stage: 'fixed' }
    const stagedContext = { ...experimentContext, batchId: 'staged', concurrency: 8, stage: 'turbo' }
    const rows = [
      ...Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 1,
        formalLatency: 110,
        gatewayProbe: 25,
        mimicaiProbe: 15,
        context: lowContext,
      })).flat(),
      ...Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 4,
        formalLatency: 160,
        gatewayProbe: 70,
        mimicaiProbe: 20,
        context: highContext,
      })).flat(),
      ...Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 7,
        formalLatency: 130,
        gatewayProbe: 30,
        mimicaiProbe: 20,
        context: stagedContext,
      })).flat(),
    ]

    const analysis = analyzeObservations(rows)
    const estimates = analysis.units
      .map((unit) => unit.result.gatewayLatency?.estimateMilliseconds)
      .sort((left, right) => (left ?? 0) - (right ?? 0))

    expect(analysis.units).toHaveLength(3)
    expect(estimates).toEqual([-5, 10, 40])
    expect(analysis.observations.get('formal-1')?.gatewayLatencyMilliseconds).toBe(-5)
    expect(analysis.observations.get('formal-4')?.gatewayLatencyMilliseconds).toBe(40)
    expect(analysis.observations.get('formal-7')?.gatewayLatencyMilliseconds).toBe(10)
    expect(analysis.observations.get('formal-4')?.unitKey)
      .not.toBe(analysis.observations.get('formal-7')?.unitKey)
  })

  it('invalidates mismatched or missing plans and withholds per-request costs', () => {
    const mismatchContext = {
      ...experimentContext,
      requestDigest: 'sha256-mismatched-request',
    }
    const mismatchedPlan: ObservationPlanFact = {
      ...simulationPlan,
      protocol: 'anthropic-messages',
    }
    const rows = [
      ...signedObservationRows(),
      ...pairedRows({
        index: 4,
        formalLatency: 125,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        context: mismatchContext,
        plan: mismatchedPlan,
      }),
    ]

    const analysis = analyzeObservations(rows)
    const mismatchedUnit = analysis.units.find(
      (unit) => unit.key === analysis.observations.get('formal-4')?.unitKey,
    )

    expect(mismatchedUnit?.result.validity).toBe('invalid')
    expect(mismatchedUnit?.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'PLAN_ASSOCIATION_INVALID',
        'PLAN_PROTOCOL_MISMATCH',
        'INSUFFICIENT_COMPARISON_GROUPS',
        'INSUFFICIENT_FORMAL_SAMPLES',
      ]),
    )
    expect(analysis.observations.get('formal-4')).toMatchObject({
      planAssociationValid: false,
      gatewayLatencyMilliseconds: null,
      generationSpeedLoss: null,
      throughputSpeedLoss: null,
      validity: 'invalid',
    })

    const missingPlanContext = {
      ...experimentContext,
      requestDigest: 'sha256-missing-plan',
    }
    const missingPlanAnalysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 10,
        formalLatency: 110,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        context: missingPlanContext,
        plan: null,
      })).flat(),
    )
    expect(missingPlanAnalysis.units[0]?.result.validity).toBe('invalid')
    expect(missingPlanAnalysis.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('PLAN_ASSOCIATION_INVALID')
    expect(
      missingPlanAnalysis.observations.get('formal-10')?.gatewayLatencyMilliseconds,
    ).toBeNull()
  })

  it('reduces complete groups instead of filling missing probes from unit averages', () => {
    const rows = [
      ...signedObservationRows(),
      ...pairedRows({
        index: 4,
        formalLatency: 101,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        mimicaiSucceeded: false,
      }),
    ]
    const analysis = analyzeObservations(rows)
    const unit = analysis.units[0]!

    expect(unit.result.counts.comparisonComplete).toBe(3)
    expect(unit.result.validity).toBe('degraded')
    expect(unit.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['MIMICAI_PROBE_FAILED', 'INCOMPLETE_COMPARISON_GROUPS']),
    )
    expect(unit.result.gatewayLatency?.sampleSize).toBe(3)
    expect(analysis.observations.get('formal-4')).toMatchObject({
      mimicaiServiceLatencyMilliseconds: null,
      gatewayEmptyLatencyMilliseconds: null,
      gatewayPayloadLatencyMilliseconds: null,
      gatewayLatencyMilliseconds: null,
      validity: 'degraded',
    })
  })

  it('does not require throughput attribution when a protocol lacks input units', () => {
    const planWithoutInput: ObservationPlanFact = {
      ...simulationPlan,
      timing: {
        ...simulationPlan.timing,
        inputUnits: null,
      },
    }
    const analysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 1,
        formalLatency: 110,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        plan: planWithoutInput,
        throughputSpeed: null,
      })).flat(),
    )

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.speedLoss.generation?.sampleSize).toBe(3)
    expect(analysis.units[0]?.result.speedLoss.throughput).toBeNull()
    expect(analysis.observations.get('formal-1')?.throughputSpeedLoss).toBeNull()
  })

  it('summarizes signed losses and actual plan values', () => {
    const analysis = analyzeObservations(signedObservationRows(), {
      computedTime: '2026-12-15T00:00:00.000Z',
    })
    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.validity).toBe('valid')
    expect(summary.validityReasons).toEqual([])
    expect(summary.methodologyVersion).toBe('mimicai-attribution-v2')
    expect(summary.mimicaiServiceLatency).toMatchObject({
      sampleSize: 3,
      averageMilliseconds: 11,
      p50Milliseconds: 11,
      p95Milliseconds: 12,
    })
    expect(summary.gatewayEmptyLatency.averageMilliseconds).toBeCloseTo(17 / 3, 10)
    expect(summary.gatewayPayloadLatency.averageMilliseconds).toBe(-19)
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.gatewayLatency.averageMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(summary.gatewayLatency.p50Milliseconds).toBe(-14)
    expect(summary.gatewayLatency.p95Milliseconds).toBe(-10)
    expect(summary.generationSpeedLoss.average).toBeCloseTo(-0.15, 10)
    expect(summary.generationSpeedLoss.p50).toBeCloseTo(-0.15, 10)
    expect(summary.generationSpeedLoss.p95).toBeCloseTo(-0.1, 10)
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
      ...signedObservationRows(),
      ...pairedRows({
        index: 4,
        formalLatency: 80,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        context: invalidContext,
        plan: mismatchedPlan,
      }),
    ])
    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.validity).toBe('invalid')
    expect(summary.units).toHaveLength(2)
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.gatewayLatency.averageMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(summary.generationSpeedLoss.sampleSize).toBe(3)
    expect(summary.plan.sampleSize).toBe(3)
    expect(new Set(
      summary.validityReasons.map((reason) => (
        `${reason.severity}:${reason.code}:${reason.message}`
      )),
    ).size).toBe(summary.validityReasons.length)
  })

  it('handles degraded, empty, and mixed-methodology analyses explicitly', () => {
    const base = analyzeObservations(signedObservationRows())
    const unit = base.units[0]!
    const warning = {
      code: 'OBSERVATION_WRITE_RETRIED',
      severity: 'warning' as const,
      message: '观测写入发生重试',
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
          key: `${unit.key}:v3`,
          result: {
            ...unit.result,
            methodologyVersion: 'mimicai-attribution-v3',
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
      ...Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 1,
        formalLatency: 110 + index,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        context: stableContext,
      })).flat(),
      ...pairedRows({
        index: 4,
        formalLatency: 140,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        context: unstableContext,
      }),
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
      .toContain('INSUFFICIENT_COMPARISON_GROUPS')
  })
})
