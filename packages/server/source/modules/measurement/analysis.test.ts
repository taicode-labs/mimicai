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
  meanConfidenceInterval,
  measurementUnitKey,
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
  readonly observedTotalDuration?: number
  readonly plannedTotalDuration?: number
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
      observedTotalDurationMilliseconds: input.observedTotalDuration ?? 1200,
      plannedTotalDurationMilliseconds: input.plannedTotalDuration ?? 1000,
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
    expect(result.methodologyVersion).toBe('mimicai-attribution-v6')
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
    expect(result.gatewayDuration?.estimateMilliseconds).toBeCloseTo(189, 10)
    expect(result.speedLoss.generation!.estimate).toBeCloseTo(-0.15, 10)
    expect(result.speedLoss.generation!.upper).toBeLessThan(0)
    expect(result.speedLoss.throughput!.estimate).toBeCloseTo(-0.35 / 3, 10)
  })

  it('counts shared batch probes once while keeping every formal request', () => {
    const gatewayProbe = probe('gateway-shared', 15)
    const mimicaiProbe = probe('mimicai-shared', 10)
    const groups = Array.from({ length: 6 }, (_, index) => ({
      id: 'shared-batch',
      formal: {
        id: `formal-shared-${index}`,
        succeeded: true,
        validPlan: true,
        observedLatencyMilliseconds: 100 + index,
        plannedLatencyMilliseconds: 100,
        observedTotalDurationMilliseconds: 1200,
        plannedTotalDurationMilliseconds: 1000,
        observedGenerationSpeed: 100,
        plannedGenerationSpeed: 100,
        observedThroughputSpeed: 200,
        plannedThroughputSpeed: 200,
      },
      gatewayProbe,
      mimicaiProbe,
    })) satisfies ComparisonGroupObservation[]

    const result = attributeMeasurement({
      groups,
      requiredSpeedMetrics: ['generation', 'throughput'],
    })

    expect(result.validity).toBe('valid')
    expect(result.counts).toMatchObject({
      formalTotal: 6,
      formalSuccessful: 6,
      comparisonComplete: 6,
      gatewayProbeTotal: 1,
      gatewayProbeSuccessful: 1,
      mimicaiProbeTotal: 1,
      mimicaiProbeSuccessful: 1,
    })
    expect(result.mimicaiServiceLatency?.sampleSize).toBe(1)
    expect(result.gatewayEmptyLatency?.sampleSize).toBe(1)
    expect(result.gatewayPayloadLatency?.sampleSize).toBe(6)
    expect(result.gatewayLatency?.sampleSize).toBe(6)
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

  it('excludes a probe from another test context and warns for partial groups', () => {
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

  it('does not let a failed formal request invalidate complete comparison groups', () => {
    const failed = comparisonGroup('4', {
      formalObserved: 100,
      gatewayProbe: 16,
      mimicaiProbe: 10,
    })
    const groups = [
      ...signedGroups(),
      {
        ...failed,
        formal: {
          ...failed.formal,
          succeeded: false,
          validPlan: false,
          issues: [{
            code: 'PLAN_ASSOCIATION_INVALID',
            severity: 'error' as const,
            message: '模拟数据面未认领执行计划（当前状态：prepared）',
          }],
        },
      },
    ]

    const result = attributeMeasurement({
      groups,
      requiredSpeedMetrics: ['generation', 'throughput'],
    })

    expect(result.validity).toBe('valid')
    expect(result.validityReasons).toEqual([])
    expect(result.counts).toMatchObject({
      formalTotal: 4,
      formalSuccessful: 3,
      formalFailed: 1,
      comparisonComplete: 3,
    })
    expect(result.gatewayLatency?.sampleSize).toBe(3)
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

const testContext: ObservationContextFact = {
  phase: 'formal',
  batchId: 'batch-a',
  stage: 'fixed',
  concurrency: 1,
  connectionMode: 'fresh-connection',
  protocol: 'openai-chat-completions',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: 'sha256-request',
}

const simulationPlan: ObservationPlanFact = {
  source: 'generated',
  requestProtocol: 'openai-chat-completions',
  expectedResponseProtocol: null,
  responseProtocol: 'openai-chat-completions',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMilliseconds: 100,
    generationSpeed: 1000 / 9,
    generationDurationMilliseconds: 900,
    totalDurationMilliseconds: 1000,
    inputUnits: 100,
    outputUnits: 100,
  },
}

function probeRow(id: string, comparisonGroupId: string, probeEndpoint: 'gateway' | 'mimicai', totalDurationMilliseconds: number, context: ObservationContextFact = testContext, succeeded = true): ObservationAnalysisRow {
  return {
    id,
    kind: 'probe',
    comparisonGroupId,
    probeEndpoint,
    succeeded,
    protocol: context.protocol,
    model: 'test-model',
    streaming: context.streaming,
    latencyMilliseconds: totalDurationMilliseconds,
    totalDurationMilliseconds,
    inputUnits: null,
    outputUnits: null,
    context,
    plan: null,
    issues: [],
  }
}

interface FormalRowOptions {
  readonly totalDurationMilliseconds?: number
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly context?: ObservationContextFact
  readonly plan?: ObservationPlanFact | null
}

function formalRow(id: string, comparisonGroupId: string, latencyMilliseconds: number, options: FormalRowOptions = {}): ObservationAnalysisRow {
  const context = options.context ?? testContext
  const plan = options.plan === undefined ? simulationPlan : options.plan
  return {
    id,
    kind: 'formal',
    comparisonGroupId,
    probeEndpoint: null,
    succeeded: true,
    protocol: context.protocol,
    model: 'test-model',
    streaming: context.streaming,
    latencyMilliseconds,
    totalDurationMilliseconds: options.totalDurationMilliseconds ?? 1000,
    inputUnits: options.inputUnits === undefined ? 100 : options.inputUnits,
    outputUnits: options.outputUnits === undefined ? 100 : options.outputUnits,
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
  readonly totalDurationMilliseconds?: number
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly formalSucceeded?: boolean
  readonly gatewaySucceeded?: boolean
  readonly mimicaiSucceeded?: boolean
}

function pairedRows(input: PairedRowsInput): ObservationAnalysisRow[] {
  const context = input.context ?? testContext
  const groupId = `group-${input.index}`
  const formal = formalRow(
    `formal-${input.index}`,
    groupId,
    input.formalLatency,
    {
      totalDurationMilliseconds: input.totalDurationMilliseconds,
      inputUnits: input.inputUnits,
      outputUnits: input.outputUnits,
      context,
      plan: input.plan,
    },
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
      totalDurationMilliseconds: 1200,
      inputUnits: 120,
      outputUnits: 144,
    }),
    ...pairedRows({
      index: 2,
      formalLatency: 95,
      gatewayProbe: 17,
      mimicaiProbe: 11,
      totalDurationMilliseconds: 1200,
      inputUnits: 132,
      outputUnits: 132,
    }),
    ...pairedRows({
      index: 3,
      formalLatency: 98,
      gatewayProbe: 18,
      mimicaiProbe: 12,
      totalDurationMilliseconds: 1200,
      inputUnits: 138,
      outputUnits: 138,
    }),
  ]
}

describe('observation attribution analysis', () => {
  it('builds stable unit keys from batch-independent semantic request digests', () => {
    const first = { ...testContext, batchId: 'batch-a' }
    const second = { ...testContext, batchId: 'batch-b' }

    expect(measurementUnitKey(first)).toBe(measurementUnitKey(second))
    expect(measurementUnitKey({
      ...second,
      requestDigest: 'sha256-other-request',
    })).not.toBe(measurementUnitKey(second))
    expect(measurementUnitKey({
      ...second,
      concurrency: 8,
    })).not.toBe(measurementUnitKey(second))
  })

  it('pairs each formal request with its batch probes', () => {
    const analysis = analyzeObservations(signedObservationRows(), {
      computedTime: '2026-12-15T00:00:00.000Z',
    })

    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.methodologyVersion).toBe('mimicai-attribution-v6')
    expect(analysis.units[0]?.result.mimicaiServiceLatency?.estimateMilliseconds)
      .toBeCloseTo(11, 10)
    expect(analysis.units[0]?.result.gatewayEmptyLatency?.estimateMilliseconds)
      .toBeCloseTo(17 / 3, 10)
    expect(analysis.units[0]?.result.gatewayPayloadLatency?.estimateMilliseconds)
      .toBeCloseTo(-19, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .toBeCloseTo(-40 / 3, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.sampleSize).toBe(3)
    expect(analysis.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(-0.126_778_894_213_505_08, 10)
    expect(analysis.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(-0.35 / 3, 10)
    expect(analysis.observations.get('formal-1')).toMatchObject({
      comparisonGroupId: 'group-1',
      mimicaiServiceLatencyMilliseconds: 10,
      gatewayEmptyLatencyMilliseconds: 5,
      gatewayPayloadLatencyMilliseconds: -15,
      gatewayLatencyMilliseconds: -10,
      gatewayDurationMilliseconds: 190,
      planAssociationValid: true,
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v6',
    })
    expect(analysis.observations.get('formal-2')?.gatewayLatencyMilliseconds).toBe(-16)
    expect(analysis.observations.get('formal-3')?.gatewayLatencyMilliseconds).toBe(-14)
    expect(analysis.observations.has('gateway-1')).toBe(false)
    expect(analysis.observations.has('mimicai-1')).toBe(false)
  })

  it('shares one batch baseline without inflating baseline distributions', () => {
    const rows = [
      probeRow('gateway-shared', 'shared-batch', 'gateway', 15),
      probeRow('mimicai-shared', 'shared-batch', 'mimicai', 10),
      ...Array.from({ length: 6 }, (_, index) => formalRow(
        `formal-shared-${index}`,
        'shared-batch',
        100 + index,
      )),
    ]

    const analysis = analyzeObservations(rows)
    const summary = summarizeObservationAnalysis(analysis)
    const unit = analysis.units[0]!

    expect(unit.result.counts).toMatchObject({
      formalTotal: 6,
      formalSuccessful: 6,
      comparisonComplete: 6,
      gatewayProbeTotal: 1,
      gatewayProbeSuccessful: 1,
      mimicaiProbeTotal: 1,
      mimicaiProbeSuccessful: 1,
    })
    expect(summary.mimicaiServiceLatency.sampleSize).toBe(1)
    expect(summary.gatewayEmptyLatency.sampleSize).toBe(1)
    expect(summary.comparisons).toEqual({ total: 6, complete: 6 })
    expect(summary.probes).toEqual({
      gatewayTotal: 1,
      gatewaySuccessful: 1,
      gatewayFailed: 0,
      mimicaiTotal: 1,
      mimicaiSuccessful: 1,
      mimicaiFailed: 0,
    })
    expect(summary.gatewayLatency.sampleSize).toBe(6)
    expect(analysis.observations.get('formal-shared-0')).toMatchObject({
      comparisonGroupId: 'shared-batch',
      mimicaiServiceLatencyMilliseconds: 10,
      gatewayEmptyLatencyMilliseconds: 5,
      gatewayPayloadLatencyMilliseconds: -15,
      gatewayLatencyMilliseconds: -10,
      validity: 'valid',
    })
  })

  it('deduplicates one physical batch probe across test units', () => {
    const firstContext = {
      ...testContext,
      requestDigest: 'sha256-request-a',
    }
    const secondContext = {
      ...testContext,
      requestDigest: 'sha256-request-b',
    }
    const rows = [
      probeRow('gateway-shared-unit', 'shared-unit-batch', 'gateway', 15, firstContext),
      probeRow('mimicai-shared-unit', 'shared-unit-batch', 'mimicai', 10, firstContext),
      ...Array.from({ length: 3 }, (_, index) => formalRow(
        `formal-a-${index}`,
        'shared-unit-batch',
        100 + index,
        { context: firstContext },
      )),
      ...Array.from({ length: 3 }, (_, index) => formalRow(
        `formal-b-${index}`,
        'shared-unit-batch',
        110 + index,
        { context: secondContext },
      )),
    ]

    const summary = summarizeObservationAnalysis(analyzeObservations(rows))

    expect(summary.units).toHaveLength(2)
    expect(summary.units.every((unit) => unit.result.validity === 'valid')).toBe(true)
    expect(summary.mimicaiServiceLatency.sampleSize).toBe(1)
    expect(summary.gatewayEmptyLatency.sampleSize).toBe(1)
    expect(summary.comparisons).toEqual({ total: 6, complete: 6 })
    expect(summary.probes).toEqual({
      gatewayTotal: 1,
      gatewaySuccessful: 1,
      gatewayFailed: 0,
      mimicaiTotal: 1,
      mimicaiSuccessful: 1,
      mimicaiFailed: 0,
    })
    expect(summary.gatewayLatency.sampleSize).toBe(6)
  })

  it('summarizes every turbo stage while excluding unreferenced startup probes', () => {
    const turboTwoContext: ObservationContextFact = {
      ...testContext,
      stage: 'turbo',
      concurrency: 2,
      batchId: 'turbo-stage-2',
    }
    const turboFourContext: ObservationContextFact = {
      ...testContext,
      stage: 'turbo',
      concurrency: 4,
      batchId: 'turbo-stage-4',
    }
    const startupContext: ObservationContextFact = {
      ...testContext,
      stage: 'startup',
      concurrency: 2,
      batchId: 'startup-batch',
    }
    const rows = [
      probeRow('startup-gateway', 'startup-group', 'gateway', 15, startupContext),
      probeRow('startup-mimicai', 'startup-group', 'mimicai', 10, startupContext),
      probeRow('turbo-two-gateway', 'turbo-stage-2-group', 'gateway', 15, turboTwoContext),
      probeRow('turbo-two-mimicai', 'turbo-stage-2-group', 'mimicai', 10, turboTwoContext),
      ...Array.from({ length: 3 }, (_, index) => formalRow(
        `formal-turbo-two-${index}`,
        'turbo-stage-2-group',
        100 + index,
        { context: turboTwoContext },
      )),
      probeRow('turbo-four-gateway', 'turbo-stage-4-group', 'gateway', 18, turboFourContext),
      probeRow('turbo-four-mimicai', 'turbo-stage-4-group', 'mimicai', 11, turboFourContext),
      ...Array.from({ length: 4 }, (_, index) => formalRow(
        `formal-turbo-four-${index}`,
        'turbo-stage-4-group',
        104 + index,
        { context: turboFourContext },
      )),
    ]

    const analysis = analyzeObservations(rows)
    const summary = summarizeObservationAnalysis(analysis)

    expect(summary.units.map((unit) => ({
      stage: unit.context?.stage,
      concurrency: unit.context?.concurrency,
    }))).toEqual([
      { stage: 'turbo', concurrency: 2 },
      { stage: 'turbo', concurrency: 4 },
    ])
    expect(summary.comparisons).toEqual({ total: 7, complete: 7 })
    expect(summary.probes).toEqual({
      gatewayTotal: 2,
      gatewaySuccessful: 2,
      gatewayFailed: 0,
      mimicaiTotal: 2,
      mimicaiSuccessful: 2,
      mimicaiFailed: 0,
    })
    expect(summary.mimicaiServiceLatency.sampleSize).toBe(2)
    expect(summary.gatewayLatency.sampleSize).toBe(7)
    expect(analysis.probes).toEqual(summary.probes)
  })

  it('uses semantic request digests for context identity but keeps batch ids out', () => {
    const firstExecution = createExecutedObservationContext({
      context: {
        phase: 'formal',
        batchId: 'batch-a',
        stage: 'fixed',
        concurrency: 1,
        connectionMode: 'fresh-connection',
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
        connectionMode: 'fresh-connection',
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
    expect(measurementUnitKey({
      ...testContext,
      streaming: false,
    })).toBe(measurementUnitKey(testContext))
  })

  it('isolates test units by concurrency and stage', () => {
    const lowContext = { ...testContext, batchId: 'low', concurrency: 1, stage: 'fixed' }
    const highContext = { ...testContext, batchId: 'high', concurrency: 8, stage: 'fixed' }
    const stagedContext = { ...testContext, batchId: 'staged', concurrency: 8, stage: 'turbo' }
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

  it('requires matching request protocol while allowing generated response conversion', () => {
    const differentTransportPlan: ObservationPlanFact = {
      ...simulationPlan,
      streaming: false,
    }
    const transportAnalysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 4,
        formalLatency: 125,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        plan: differentTransportPlan,
      })).flat(),
    )
    const transportUnit = transportAnalysis.units[0]!

    expect(transportUnit.result.validity).toBe('valid')
    expect(transportAnalysis.observations.get('formal-4')).toMatchObject({
      planAssociationValid: true,
      validity: 'valid',
    })

    const convertedResponsePlan: ObservationPlanFact = {
      ...simulationPlan,
      responseProtocol: 'anthropic-messages',
    }
    const conversionAnalysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 13,
        formalLatency: 125,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        plan: convertedResponsePlan,
      })).flat(),
    )
    expect(conversionAnalysis.units[0]?.result.validity).toBe('valid')
    expect(conversionAnalysis.observations.get('formal-13')).toMatchObject({
      planAssociationValid: true,
      validity: 'valid',
    })

    const mismatchedSamplePlan: ObservationPlanFact = {
      ...simulationPlan,
      source: 'sample',
      expectedResponseProtocol: 'anthropic-messages',
      responseProtocol: 'openai-chat-completions',
    }
    const sampleAnalysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 16,
        formalLatency: 125,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        plan: mismatchedSamplePlan,
      })).flat(),
    )
    expect(sampleAnalysis.units[0]?.result.validity).toBe('invalid')
    expect(sampleAnalysis.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('RESPONSE_PROTOCOL_MISMATCH')

    const mismatchedProtocolPlan: ObservationPlanFact = {
      ...simulationPlan,
      requestProtocol: 'anthropic-messages',
    }
    const protocolAnalysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 7,
        formalLatency: 125,
        gatewayProbe: 18,
        mimicaiProbe: 10,
        plan: mismatchedProtocolPlan,
      })).flat(),
    )
    expect(protocolAnalysis.units[0]?.result.validity).toBe('invalid')
    expect(protocolAnalysis.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('PLAN_REQUEST_PROTOCOL_MISMATCH')
    expect(protocolAnalysis.observations.get('formal-7')).toMatchObject({
      planAssociationValid: false,
      validity: 'invalid',
    })
    expect(protocolAnalysis.observations.get('formal-7')?.gatewayLatencyMilliseconds).toBeNull()

    const missingPlanContext = {
      ...testContext,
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

  it('does not use response transport mode to match comparison probes', () => {
    const rows = Array.from({ length: 3 }, (_, index) => pairedRows({
      index: index + 13,
      formalLatency: 120,
      gatewayProbe: 18,
      mimicaiProbe: 10,
    })).flat().map((row) => (
      row.kind === 'probe' && row.context !== null
        ? {
            ...row,
            streaming: false,
            context: { ...row.context, streaming: false },
          }
        : row
    ))

    const analysis = analyzeObservations(rows)

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .toBeCloseTo(10, 10)
    expect(analysis.observations.get('formal-13')?.gatewayLatencyMilliseconds)
      .toBeCloseTo(10, 10)
  })

  it('keeps non-streaming throughput speed and leaves generation speed unavailable', () => {
    const nonStreamingContext: ObservationContextFact = {
      ...testContext,
      streaming: false,
      requestDigest: 'sha256-non-streaming-request',
    }
    const nonStreamingPlan: ObservationPlanFact = {
      ...simulationPlan,
      streaming: false,
    }
    const analysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 20,
        formalLatency: 110,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        context: nonStreamingContext,
        plan: nonStreamingPlan,
      })).flat(),
    )
    const unit = analysis.units[0]!

    expect(unit.result.validity).toBe('valid')
    expect(unit.result.speedLoss.generation).toBeNull()
    expect(unit.result.speedLoss.throughput?.sampleSize).toBe(3)
    expect(analysis.observations.get('formal-20')).toMatchObject({
      plannedGenerationSpeed: 100 / 0.9,
      plannedThroughputSpeed: 200,
      generationSpeedLoss: null,
      throughputSpeedLoss: 0,
    })
  })

  it('normalizes speed loss to planned workload when protocol conversion rewrites usage', () => {
    const convertedContext: ObservationContextFact = {
      ...testContext,
      protocol: 'google-gemini',
      path: '/v1beta/models/test:streamGenerateContent',
      requestDigest: 'sha256-gemini-converted-request',
    }
    const convertedPlan: ObservationPlanFact = {
      ...simulationPlan,
      source: 'sample',
      requestProtocol: 'google-gemini',
      expectedResponseProtocol: 'openai-chat-completions',
      responseProtocol: 'openai-chat-completions',
      timing: {
        latencyMilliseconds: 10_000,
        generationSpeed: 150,
        generationDurationMilliseconds: 6_826.666666666667,
        totalDurationMilliseconds: 16_826.666666666668,
        inputUnits: 16_503,
        outputUnits: 1_024,
      },
    }
    const observedTotalDuration = 17_034.412401
    const analysis = analyzeObservations(
      Array.from({ length: 3 }, (_, index) => pairedRows({
        index: index + 30,
        formalLatency: 10_050,
        gatewayProbe: 93.4,
        mimicaiProbe: 14.7,
        totalDurationMilliseconds: observedTotalDuration,
        inputUnits: 25,
        outputUnits: 1_172,
        context: convertedContext,
        plan: convertedPlan,
      })).flat(),
    )
    const unit = analysis.units[0]!
    const observation = analysis.observations.get('formal-30')
    const plannedTotalDuration = convertedPlan.timing.totalDurationMilliseconds
    expect(plannedTotalDuration).not.toBeNull()
    if (plannedTotalDuration === null) throw new Error('expected planned total duration')
    const expectedThroughputLoss = 1
      - plannedTotalDuration / observedTotalDuration
    const observedGenerationDuration = observedTotalDuration - 10_050
    const expectedGenerationLoss = 1
      - (1_024 / (observedGenerationDuration / 1_000)) / 150

    expect(unit.result.validity).toBe('valid')
    expect(observation?.plannedGenerationSpeed).toBeCloseTo(150, 10)
    expect(observation?.generationSpeedLoss).toBeCloseTo(expectedGenerationLoss, 10)
    expect(observation?.throughputSpeedLoss).toBeCloseTo(expectedThroughputLoss, 10)
    expect(observation?.generationSpeedLoss).not.toBeCloseTo(expectedThroughputLoss, 6)
    expect(unit.result.speedLoss.generation?.estimate)
      .toBeCloseTo(expectedGenerationLoss, 10)
    expect(unit.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(expectedThroughputLoss, 10)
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
    expect(analysis.observations.get('formal-1')?.validity).toBe('valid')
  })

  it('keeps a failed request from invalidating valid per-request observations', () => {
    const rows = [
      ...signedObservationRows(),
      ...pairedRows({
        index: 4,
        formalLatency: 100,
        gatewayProbe: 16,
        mimicaiProbe: 10,
        formalSucceeded: false,
        plan: null,
      }),
    ]

    const analysis = analyzeObservations(rows)
    const failed = analysis.observations.get('formal-4')

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.observations.get('formal-1')?.validity).toBe('valid')
    expect(failed?.validity).toBe('invalid')
    expect(failed?.validityReasons).toEqual([])
    expect(failed?.gatewayLatencyMilliseconds).toBeNull()
  })

  it('rejects a baseline whose model differs from the formal request', () => {
    const rows = [
      ...signedObservationRows(),
      ...pairedRows({
        index: 4,
        formalLatency: 100,
        gatewayProbe: 16,
        mimicaiProbe: 10,
      }),
    ].map((row) => (
      row.id === 'mimicai-4'
        ? { ...row, model: 'different-model' }
        : row
    ))

    const analysis = analyzeObservations(rows)
    const unit = analysis.units[0]!

    expect(unit.result.validity).toBe('invalid')
    expect(unit.result.validityReasons.map((reason) => reason.code)).toContain('PROBE_CONTEXT_MISMATCH')
    expect(analysis.observations.get('formal-4')).toMatchObject({
      validity: 'invalid',
    })
    expect(analysis.observations.get('formal-4')?.validityReasons.map((reason) => reason.code))
      .toContain('PROBE_CONTEXT_MISMATCH')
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
        inputUnits: null,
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
    expect(summary.methodologyVersion).toBe('mimicai-attribution-v6')
    expect(summary.mimicaiServiceLatency).toMatchObject({
      sampleSize: 3,
      averageMilliseconds: 11,
      p50Milliseconds: 11,
      p90Milliseconds: 12,
      p95Milliseconds: 12,
      p99Milliseconds: 12,
    })
    expect(summary.gatewayEmptyLatency.averageMilliseconds).toBeCloseTo(17 / 3, 10)
    expect(summary.gatewayEmptyLatency.p90Milliseconds).toBe(6)
    expect(summary.gatewayEmptyLatency.p99Milliseconds).toBe(6)
    expect(summary.gatewayPayloadLatency.averageMilliseconds).toBe(-19)
    expect(summary.gatewayPayloadLatency.p90Milliseconds).toBe(-15)
    expect(summary.gatewayPayloadLatency.p99Milliseconds).toBe(-15)
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.gatewayLatency.averageMilliseconds).toBeCloseTo(-40 / 3, 10)
    expect(summary.gatewayLatency.p50Milliseconds).toBe(-14)
    expect(summary.gatewayLatency.p90Milliseconds).toBe(-10)
    expect(summary.gatewayLatency.p95Milliseconds).toBe(-10)
    expect(summary.gatewayLatency.p99Milliseconds).toBe(-10)
    expect(summary.gatewayDuration.sampleSize).toBe(3)
    expect(summary.gatewayDuration.averageMilliseconds).toBe(189)
    expect(summary.generationSpeedLoss.average)
      .toBeCloseTo(-0.126_778_894_213_505_08, 10)
    expect(summary.generationSpeedLoss.p50)
      .toBeCloseTo(-0.127_041_742_286_751_36, 10)
    expect(summary.generationSpeedLoss.p90)
      .toBeCloseTo(-0.075_113_122_171_945_66, 10)
    expect(summary.generationSpeedLoss.p95)
      .toBeCloseTo(-0.075_113_122_171_945_66, 10)
    expect(summary.generationSpeedLoss.p99)
      .toBeCloseTo(-0.075_113_122_171_945_66, 10)
    expect(summary.throughputSpeedLoss.average).toBeCloseTo(-0.35 / 3, 10)
    expect(summary.throughputSpeedLoss.p50).toBeCloseTo(-0.1, 10)
    expect(summary.throughputSpeedLoss.p90).toBeCloseTo(-0.1, 10)
    expect(summary.throughputSpeedLoss.p95).toBeCloseTo(-0.1, 10)
    expect(summary.throughputSpeedLoss.p99).toBeCloseTo(-0.1, 10)
    expect(summary.plan).toMatchObject({
      sampleSize: 3,
      latencyAverageMilliseconds: 100,
      throughputSpeedAverage: 200,
    })
    expect(summary.plan.generationSpeedAverage).toBeCloseTo(100 / 0.9, 10)
  })

  it('keeps invalid units visible while excluding them from summary distributions', () => {
    const invalidContext = {
      ...testContext,
      requestDigest: 'sha256-other-request',
    }
    const mismatchedPlan: ObservationPlanFact = {
      ...simulationPlan,
      requestProtocol: 'anthropic-messages',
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
      probes: base.probes,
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
          key: `${unit.key}:v5`,
          result: {
            ...unit.result,
            methodologyVersion: 'mimicai-attribution-v7',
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
      ...testContext,
      stage: 'turbo',
      concurrency: 2,
    }
    const unstableContext = {
      ...testContext,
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
