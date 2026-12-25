import type { ExecutedRequest } from '@modules/execution'
import type {
  InstrumentationService,
  InstrumentCaptureOverrides,
  InstrumentCaptureScope,
} from '@modules/instrumentation'
import { createInstrumentationService } from '@modules/instrumentation'
import {
  analyzeObservations,
  evaluateInstrumentHealth,
  type InstrumentSampleFacts,
  instrumentSamplesForScope,
  measurementUnitKey,
  type ObservationAnalysisRow,
  type ObservationContextFact,
  type ObservationPlanFact,
  summarizeObservationAnalysis,
} from '@modules/measurement'
import {
  createObservationPipeline,
  type ObservationWriteRecord,
  type PersistedObservationBatch,
  type PersistObservationInput,
} from '@modules/observation'
import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

const observationContext: ObservationContextFact = {
  phase: 'formal',
  batchId: 'batch-fixed',
  stage: 'fixed',
  concurrency: 4,
  connectionMode: 'fresh-connection',
  protocol: 'openai-chat-completions',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: 'request-fixed',
}

const observationPlan: ObservationPlanFact = {
  source: 'generated',
  requestProtocol: 'openai-chat-completions',
  expectedResponseProtocol: null,
  responseProtocol: 'openai-chat-completions',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMilliseconds: 100,
    generationSpeed: 50,
    generationDurationMilliseconds: 1_000,
    totalDurationMilliseconds: 1_100,
    inputUnits: 50,
    outputUnits: 50,
  },
}

function instrumentSample(overrides: Partial<InstrumentSampleFacts> = {}): InstrumentSampleFacts {
  return {
    role: 'combined',
    executionId: 'run-instrument',
    monitorId: null,
    comparisonGroupId: null,
    recordedTime: new Date('2026-12-16T01:00:00.000Z'),
    eventLoopDelayMilliseconds: 4,
    timerDriftMilliseconds: 2,
    queueDepth: 2,
    writeLatencyMilliseconds: 8,
    metadata: {
      queueCapacity: 100,
      memoryUsedRatio: 0.2,
      cpuPercent: 20,
    },
    ...overrides,
  }
}

function analysisObservations(): ObservationAnalysisRow[] {
  return [0, 1, 2].flatMap((index): ObservationAnalysisRow[] => {
    const comparisonGroupId = `group-${index}`
    const probe = (id: string, probeEndpoint: 'gateway' | 'mimicai', totalDurationMilliseconds: number): ObservationAnalysisRow => ({
      id,
      kind: 'probe',
      comparisonGroupId,
      probeEndpoint,
      succeeded: true,
      protocol: 'openai-chat-completions',
      model: 'test-model',
      streaming: true,
      latencyMilliseconds: totalDurationMilliseconds,
      totalDurationMilliseconds,
      inputUnits: null,
      outputUnits: null,
      context: observationContext,
      plan: null,
      issues: [],
      startedTime: new Date(1_000 + index),
      finishedTime: new Date(1_010 + index),
    })
    return [
      probe(`gateway-${index}`, 'gateway', 10 + index),
      probe(`mimicai-${index}`, 'mimicai', 8 + index),
      {
        id: `formal-${index}`,
        kind: 'formal',
        comparisonGroupId,
        probeEndpoint: null,
        succeeded: true,
        protocol: 'openai-chat-completions',
        model: 'test-model',
        streaming: true,
        latencyMilliseconds: 120,
        totalDurationMilliseconds: 1_100,
        inputUnits: 50,
        outputUnits: 50,
        context: observationContext,
        plan: observationPlan,
        issues: [],
        startedTime: new Date(2_000 + index),
        finishedTime: new Date(2_100 + index),
      },
    ]
  })
}

function executedRequest(sequence: number): ExecutedRequest {
  const startedTime = new Date(1_700_000_000_000 + sequence * 1_000)
  const resultContext: ExecutedRequest['context'] = {
    phase: 'formal',
    batchId: observationContext.batchId,
    stage: observationContext.stage,
    concurrency: observationContext.concurrency,
    connectionMode: 'fresh-connection',
    protocol: observationContext.protocol,
    method: 'POST',
    path: observationContext.path,
    streaming: observationContext.streaming,
    requestDigest: observationContext.requestDigest,
  }
  return {
    requestId: `request-${sequence}`,
    context: resultContext,
    contextDigest: `context-${sequence}`,
    requestDigest: resultContext.requestDigest,
    startedTime,
    finishedTime: new Date(startedTime.getTime() + 120),
    method: 'POST',
    path: resultContext.path,
    protocol: resultContext.protocol,
    model: 'mimicai-demo',
    streaming: true,
    requestBytes: 120,
    responseBytes: 240,
    statusCode: 200,
    succeeded: true,
    probeEndpoint: null,
    latencyMilliseconds: 120,
    latencySource: 'first_content',
    totalDurationMilliseconds: 120,
    firstByteMilliseconds: 5,
    firstContentMilliseconds: 110,
    lastChunkMilliseconds: 119,
    rawUsage: null,
    inputUnits: 50,
    outputUnits: 50,
    inputUnitsSource: 'reported',
    outputUnitsSource: 'reported',
    generationDurationMilliseconds: 100,
    generationSpeed: 50,
    throughputSpeed: 100,
    plan: null,
    issues: [],
    errorCode: null,
    details: {},
  }
}

function observationInput(sequence: number): PersistObservationInput {
  return {
    source: 'Test',
    phase: 'Formal',
    trigger: 'manual',
    executionId: 'run-pipeline',
    sequence,
    result: executedRequest(sequence),
  }
}

function monitorObservationInput(sequence: number, comparisonGroupId: string, purpose: 'startup' | 'measurement'): PersistObservationInput {
  const input = observationInput(sequence)
  return {
    ...input,
    executionId: undefined,
    source: 'Monitor',
    phase: purpose === 'startup' ? 'Probe' : 'Monitor',
    monitorId: 'monitor-pipeline',
    comparisonGroup: {
      id: comparisonGroupId,
      purpose,
      sequence,
      batchId: `monitor-batch-${sequence}`,
      startedTime: input.result.startedTime,
    },
  }
}

function emptyBatch(records: readonly ObservationWriteRecord[]): PersistedObservationBatch {
  return {
    observations: records.map((record) => ({
      observationId: record.id,
      unitId: 'unit-pipeline',
      eventCount: 0,
    })),
    eventCount: 0,
    unitCount: 1,
  }
}

function fakeInstrumentation() {
  const captures: Array<{
    readonly scope: InstrumentCaptureScope
    readonly overrides: InstrumentCaptureOverrides
  }> = []
  const service = {
    capture(scope: InstrumentCaptureScope, overrides: InstrumentCaptureOverrides = {}) {
      captures.push({ scope, overrides })
    },
  } as unknown as InstrumentationService
  return { service, captures }
}

interface PipelineWithOptions {
  readonly capacity?: number
  readonly batchSize?: number
  readonly maxWriteAttempts?: number
}

interface FakeInstrumentSampleInput {
  readonly data: readonly Record<string, unknown>[]
}

function pipelineWith(writer: (db: Database, records: readonly ObservationWriteRecord[]) => Promise<PersistedObservationBatch>, options: PipelineWithOptions = {}) {
  const instrumentation = fakeInstrumentation()
  const pipeline = createObservationPipeline(
    {} as Database,
    instrumentation.service,
    {
      capacity: options.capacity ?? 10,
      batchSize: options.batchSize ?? 5,
      flushIntervalMilliseconds: 10_000,
      maxWriteAttempts: options.maxWriteAttempts ?? 1,
      writer,
    },
  )
  return { pipeline, captures: instrumentation.captures }
}

describe('instrument health evaluation', () => {
  it('keeps diagnostic load signals valid and only invalidates actual data loss', () => {
    expect(evaluateInstrumentHealth([instrumentSample()]).validity).toBe('valid')

    const diagnostic = evaluateInstrumentHealth([
      instrumentSample({
        eventLoopDelayMilliseconds: 300,
        timerDriftMilliseconds: 150,
      }),
    ])
    expect(diagnostic.validity).toBe('valid')
    expect(diagnostic.issues).toEqual([])
    expect(diagnostic.metrics).toMatchObject({
      eventLoopDelayMilliseconds: 300,
      timerDriftMilliseconds: 150,
    })

    const retriedWrite = evaluateInstrumentHealth([
      instrumentSample({
        metadata: {
          queueCapacity: 100,
          writeFailureCount: 2,
        },
      }),
    ])
    expect(retriedWrite.validity).toBe('valid')
    expect(retriedWrite.issues).toEqual([])
    expect(retriedWrite.metrics.writeFailureCount).toBe(2)

    const queueInvalid = evaluateInstrumentHealth([
      instrumentSample({
        metadata: {
          queueCapacity: 100,
          queueOverflowCount: 2,
          queueDroppedCount: 2,
        },
      }),
    ])
    expect(queueInvalid.validity).toBe('invalid')
    expect(queueInvalid.issues.map((issue) => issue.code)).toContain(
      'INSTRUMENT_QUEUE_OVERFLOW',
    )
    expect(queueInvalid.metrics.queueDroppedCount).toBe(2)

    const bufferInvalid = evaluateInstrumentHealth([
      instrumentSample({
        metadata: {
          queueCapacity: 100,
          instrumentBufferOverflowCount: 1,
          instrumentBufferDroppedCount: 3,
        },
      }),
    ])
    expect(bufferInvalid.validity).toBe('invalid')
    expect(bufferInvalid.issues.map((issue) => issue.code)).toContain(
      'INSTRUMENT_BUFFER_OVERFLOW',
    )
    expect(bufferInvalid.metrics.instrumentBufferDroppedCount).toBe(3)
  })

  it('allows a declared unit scope and rejects another unit', () => {
    const context = observationContext
    const unitKey = measurementUnitKey(context)
    const sample = instrumentSample({ metadata: { unitKey } })
    expect(instrumentSamplesForScope([sample], { unitKey })).toHaveLength(1)
    expect(instrumentSamplesForScope([sample], { unitKey: 'another-unit' })).toHaveLength(0)
  })
})

describe('instrument health attribution', () => {
  it('keeps event-loop and timer diagnostics from degrading paired measurements', () => {
    const unitKey = measurementUnitKey(observationContext)
    const eventLoopSample = instrumentSample({
      eventLoopDelayMilliseconds: 300,
      timerDriftMilliseconds: 150,
      comparisonGroupId: 'group-0',
      metadata: {
        unitKey,
        queueCapacity: 100,
        memoryUsedRatio: 0.2,
        cpuPercent: 20,
      },
    })
    const analysis = analyzeObservations(analysisObservations(), {
      instrumentSamples: [eventLoopSample],
    })

    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.validityReasons).toEqual([])
    expect(analysis.units[0]?.instrumentHealth.validity).toBe('valid')
    expect(analysis.units[0]?.instrumentHealth.metrics).toMatchObject({
      eventLoopDelayMilliseconds: 300,
      timerDriftMilliseconds: 150,
    })
    expect(analysis.observations.get('formal-0')?.gatewayLatencyMilliseconds).toBe(12)
  })

  it('invalidates a unit when the observation path actually drops data', () => {
    const unitKey = measurementUnitKey(observationContext)
    const sample = instrumentSample({
      comparisonGroupId: 'group-0',
      metadata: {
        unitKey,
        queueCapacity: 100,
        queueOverflowCount: 2,
        queueDroppedCount: 2,
        memoryUsedRatio: 0.2,
        cpuPercent: 20,
      },
    })
    const analysis = analyzeObservations(analysisObservations(), {
      instrumentSamples: [sample],
    })

    expect(analysis.units[0]?.result.validity).toBe('invalid')
    expect(analysis.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('INSTRUMENT_QUEUE_OVERFLOW')
    expect(summarizeObservationAnalysis(analysis).gatewayLatency.sampleSize).toBe(0)
  })

  it('does not apply a startup comparison group overflow to formal measurements', () => {
    const unitKey = measurementUnitKey(observationContext)
    const sample = instrumentSample({
      comparisonGroupId: 'startup-group',
      metadata: {
        comparisonGroupPurpose: 'startup',
        unitKey,
        stage: observationContext.stage,
        concurrency: observationContext.concurrency,
        connectionMode: observationContext.connectionMode,
        queueOverflowCount: 2,
        queueDroppedCount: 2,
      },
    })
    const analysis = analyzeObservations(analysisObservations(), {
      instrumentSamples: [sample],
    })

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.instrumentHealth.sampleCount).toBe(0)
  })

  it('keeps process diagnostics without a comparison group', () => {
    const sample = instrumentSample({
      recordedTime: new Date(2_050),
      eventLoopDelayMilliseconds: 250,
      timerDriftMilliseconds: 120,
      metadata: {
        stage: observationContext.stage,
        concurrency: observationContext.concurrency,
        connectionMode: observationContext.connectionMode,
        queueCapacity: 100,
      },
    })
    const analysis = analyzeObservations(analysisObservations(), {
      instrumentSamples: [sample],
    })

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.instrumentHealth).toMatchObject({
      validity: 'valid',
      sampleCount: 1,
      metrics: {
        eventLoopDelayMilliseconds: 250,
        timerDriftMilliseconds: 120,
      },
    })
  })

  it('does not apply a data-loss signal without a comparison group', () => {
    const sample = instrumentSample({
      recordedTime: new Date(2_050),
      metadata: {
        stage: observationContext.stage,
        concurrency: observationContext.concurrency,
        connectionMode: observationContext.connectionMode,
        queueCapacity: 100,
        queueOverflowCount: 2,
        queueDroppedCount: 2,
      },
    })
    const analysis = analyzeObservations(analysisObservations(), {
      instrumentSamples: [sample],
    })

    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.instrumentHealth.sampleCount).toBe(0)
  })
})

describe('instrumentation service', () => {
  function instrumentationDatabase(stored: Record<string, unknown>[]): Database {
    const database = {
      instrumentSample: {
        createMany: async ({ data }: FakeInstrumentSampleInput) => {
          stored.push(...data)
          return { count: data.length }
        },
      },
    }
    return database as unknown as Database
  }

  it('binds run and monitor samples to their owning execution', async () => {
    const stored: Record<string, unknown>[] = []
    const db = instrumentationDatabase(stored)
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 1_000,
    })

    const run = service.beginExecution('run-1')
    run.setContext({
      stage: 'turbo',
      concurrency: 16,
      connectionMode: 'fresh-connection',
      unitKey: 'unit-turbo',
    })
    run.end()
    const monitor = service.beginMonitor('monitor-1', {
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
    })
    monitor.end()

    expect(service.activeExecutionCount()).toBe(0)
    expect(service.activeMonitorCount()).toBe(0)
    await service.flush()
    await service.dispose()

    const runSamples = stored.filter((sample) => sample.executionId === 'run-1')
    const monitorSamples = stored.filter((sample) => sample.monitorId === 'monitor-1')
    expect(runSamples).toHaveLength(2)
    expect(runSamples[1]?.metadata).toMatchObject({
      stage: 'turbo',
      concurrency: 16,
      unitKey: 'unit-turbo',
    })
    expect(runSamples[1]?.comparisonGroupId).toBeNull()
    expect(monitorSamples).toHaveLength(2)
    expect(monitorSamples[1]?.metadata).toMatchObject({
      stage: 'monitor',
      concurrency: 1,
    })
  })

  it('periodically records active monitor health and timer drift', async () => {
    const stored: Record<string, unknown>[] = []
    const db = instrumentationDatabase(stored)
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 20,
    })
    service.start()
    const monitor = service.beginMonitor('monitor-periodic', {
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
    })

    await new Promise((resolve) => setTimeout(resolve, 55))
    monitor.end()
    await service.dispose()

    const monitorSamples = stored.filter(
      (sample) => sample.monitorId === 'monitor-periodic',
    )
    expect(monitorSamples.length).toBeGreaterThanOrEqual(2)
    expect(monitorSamples.some(
      (sample) => typeof sample.timerDriftMilliseconds === 'number',
    )).toBe(true)
    expect(monitorSamples.every(
      (sample) => typeof (sample.metadata as Record<string, unknown>)?.cpuCount === 'number',
    )).toBe(true)
  })

  it('carries the latest timer drift into comparison-group captures', async () => {
    const stored: Record<string, unknown>[] = []
    const db = instrumentationDatabase(stored)
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 20,
    })
    service.start()
    const monitor = service.beginMonitor('monitor-group', {
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
      comparisonGroupId: 'group-1',
    })

    await new Promise((resolve) => setTimeout(resolve, 55))
    service.capture({ monitorId: 'monitor-group' }, {
      queueDepth: 1,
      writeLatencyMilliseconds: 5,
    })
    monitor.end()
    await service.dispose()

    const captured = stored.filter((sample) => (
      sample.comparisonGroupId === 'group-1'
      && sample.queueDepth === 1
    ))
    expect(captured.length).toBeGreaterThan(0)
    expect(typeof captured[0]?.timerDriftMilliseconds).toBe('number')
    expect(captured[0]?.metadata).not.toHaveProperty('comparisonGroupId')
  })

  it('stores comparison membership as an indexed column without bumping monitor analysis revisions', async () => {
    const stored: Record<string, unknown>[] = []
    const db = {
      instrumentSample: {
        createMany: async ({ data }: FakeInstrumentSampleInput) => {
          stored.push(...data)
          return { count: data.length }
        },
      },
      monitor: {
        updateMany: async () => {
          throw new Error('instrument samples must not invalidate monitor analysis snapshots')
        },
      },
    } as unknown as Database
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 1_000,
    })
    const monitor = service.beginMonitor('monitor-indexed', {
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
      comparisonGroupId: 'group-indexed',
    })
    monitor.end()

    await expect(service.flush()).resolves.toBeUndefined()
    await service.dispose()

    expect(stored).toHaveLength(2)
    expect(stored.every((sample) => sample.comparisonGroupId === 'group-indexed')).toBe(true)
  })

  it('uses the active monitor context when a capture only supplies monitorId', async () => {
    const stored: Record<string, unknown>[] = []
    const db = instrumentationDatabase(stored)
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 1_000,
    })

    const monitor = service.beginMonitor('monitor-fallback', {
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
    })
    service.capture({ monitorId: 'monitor-fallback' })
    monitor.end()
    await service.dispose()

    const monitorSamples = stored.filter(
      (sample) => sample.monitorId === 'monitor-fallback',
    )
    expect(monitorSamples).toHaveLength(3)
    expect(monitorSamples[1]?.metadata).toMatchObject({
      stage: 'monitor',
      concurrency: 1,
      connectionMode: 'fresh-connection',
    })
  })

  it('marks the active run when the instrument sample buffer itself overflows', async () => {
    const stored: Record<string, unknown>[] = []
    const db = instrumentationDatabase(stored)
    const service = createInstrumentationService(db, {
      role: 'test',
      sampleIntervalMilliseconds: 1_000,
      bufferCapacity: 2,
    })

    const run = service.beginExecution('run-overflow', {
      stage: 'fixed',
      concurrency: 4,
      connectionMode: 'fresh-connection',
    })
    for (let index = 0; index < 4; index += 1) {
      service.capture({ executionId: 'run-overflow' })
    }
    run.end()
    await service.dispose()

    const runSamples = stored.filter((sample) => sample.executionId === 'run-overflow')
    expect(runSamples.at(-1)?.metadata).toMatchObject({
      instrumentBufferOverflowCount: expect.any(Number),
      instrumentBufferDroppedCount: expect.any(Number),
    })
    const finalMetadata = runSamples.at(-1)?.metadata as Record<string, unknown>
    expect(finalMetadata.instrumentBufferOverflowCount).toBeGreaterThan(0)
    expect(finalMetadata.instrumentBufferDroppedCount).toBeGreaterThan(0)
    expect(service.stats()).toMatchObject({
      bufferCapacity: 2,
      bufferOverflowCount: expect.any(Number),
      bufferDroppedCount: expect.any(Number),
    })
    expect(service.stats().bufferDroppedCount).toBeGreaterThan(0)
  })
})

describe('bounded observation pipeline', () => {
  it('returns immediately while the writer is still blocked', async () => {
    const gateControl: { release?: () => void } = {}
    const gate = new Promise<void>((resolve) => {
      gateControl.release = resolve
    })
    const { pipeline } = pipelineWith(async (_db, records) => {
      await gate
      return emptyBatch(records)
    }, { batchSize: 5 })

    const results = [0, 1, 2, 3, 4].map((sequence) => (
      pipeline.enqueue(observationInput(sequence))
    ))
    expect(results.every((result) => result.accepted)).toBe(true)

    let settled = false
    const flushing = pipeline.flush().then((result) => {
      settled = true
      return result
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    gateControl.release?.()
    await expect(flushing).resolves.toMatchObject({ flushed: 5, batches: 1 })
  })

  it('serializes concurrent flushes and leaves no duplicate writes', async () => {
    let writes = 0
    let activeWrites = 0
    let peakWrites = 0
    const { pipeline } = pipelineWith(async (_db, records) => {
      writes += 1
      activeWrites += 1
      peakWrites = Math.max(peakWrites, activeWrites)
      await new Promise((resolve) => setTimeout(resolve, 5))
      activeWrites -= 1
      return emptyBatch(records)
    }, { batchSize: 100 })

    for (let sequence = 0; sequence < 5; sequence += 1) {
      pipeline.enqueue(observationInput(sequence))
    }
    const [first, second] = await Promise.all([pipeline.flush(), pipeline.flush()])

    expect(writes).toBe(1)
    expect(peakWrites).toBe(1)
    expect(first.flushed).toBe(5)
    expect(second.flushed).toBe(5)
    expect(pipeline.stats().queueDepth).toBe(0)
  })

  it('retries with the same record identities and reports exhaustion when writes never recover', async () => {
    const attempts: string[][] = []
    let shouldFail = true
    const { pipeline, captures } = pipelineWith(async (_db, records) => {
      attempts.push(records.map((record) => record.id))
      if (shouldFail) throw new Error('database unavailable')
      return emptyBatch(records)
    }, { maxWriteAttempts: 2 })

    pipeline.enqueue(observationInput(0))
    await expect(pipeline.flush()).rejects.toThrow('database unavailable')
    expect(attempts).toHaveLength(2)
    expect(attempts[0]).toEqual(attempts[1])
    expect(pipeline.stats()).toMatchObject({
      queueDepth: 1,
      writeFailures: 1,
    })
    expect(captures.some(({ overrides }) => overrides.writeFailureCount === 1)).toBe(true)

    shouldFail = false
    await expect(pipeline.flush()).resolves.toMatchObject({ flushed: 1 })
    expect(pipeline.stats().queueDepth).toBe(0)
  })

  it('records an attributable overflow for every rejected test unit', async () => {
    const { pipeline, captures } = pipelineWith(
      async (_db, records) => emptyBatch(records),
      { capacity: 2, batchSize: 2 },
    )

    const first = pipeline.enqueue(observationInput(0))
    const second = pipeline.enqueue(observationInput(1))
    const third = pipeline.enqueue(observationInput(2))

    expect(first.accepted).toBe(true)
    expect(second.accepted).toBe(true)
    expect(third).toMatchObject({
      accepted: false,
      reason: 'overflow',
      queueDepth: 2,
      capacity: 2,
    })

    const result = await pipeline.flush()
    expect(result).toMatchObject({ flushed: 2, overflowed: 1, dropped: 1 })
    expect(captures).toHaveLength(1)
    expect(captures[0]?.scope.executionId).toBe('run-pipeline')
    expect(captures[0]?.scope.context?.unitKey)
      .toBe(measurementUnitKey(observationContext))
    expect(captures[0]?.overrides).toMatchObject({
      queueCapacity: 2,
      queueOverflowCount: 1,
      queueDroppedCount: 1,
    })
    expect(pipeline.stats()).toMatchObject({
      totalAccepted: 2,
      totalOverflowed: 1,
      totalDropped: 1,
    })
  })

  it('keeps queue overflow on the rejected comparison group instead of the measurement group', async () => {
    const { pipeline, captures } = pipelineWith(
      async (_db, records) => emptyBatch(records),
      { capacity: 1, batchSize: 10 },
    )

    expect(pipeline.enqueue(
      monitorObservationInput(0, 'measurement-group', 'measurement'),
    ).accepted).toBe(true)
    expect(pipeline.enqueue(
      monitorObservationInput(1, 'startup-group', 'startup'),
    ).accepted).toBe(false)
    await pipeline.flush()

    const measurementCapture = captures.find(
      ({ scope }) => scope.context?.comparisonGroupId === 'measurement-group',
    )
    const startupCapture = captures.find(
      ({ scope }) => scope.context?.comparisonGroupId === 'startup-group',
    )
    expect(measurementCapture?.overrides.queueOverflowCount).toBe(0)
    expect(startupCapture?.overrides.queueOverflowCount).toBe(1)
    expect(startupCapture?.scope.context?.comparisonGroupPurpose).toBe('startup')
  })

  it('keeps enqueueing requests while a tenfold slower observation writer is blocked', async () => {
    const gateControl: { release?: () => void } = {}
    const gate = new Promise<void>((resolve) => {
      gateControl.release = resolve
    })
    const { pipeline } = pipelineWith(async (_db, records) => {
      await gate
      return emptyBatch(records)
    }, {
      capacity: 1_000,
      batchSize: 5,
      maxWriteAttempts: 1,
    })

    const startedMilliseconds = performance.now()
    const results = Array.from({ length: 500 }, (_, sequence) => (
      pipeline.enqueue(observationInput(sequence))
    ))
    const enqueueDurationMilliseconds = performance.now() - startedMilliseconds

    expect(results.every((result) => result.accepted)).toBe(true)
    expect(pipeline.stats().queueDepth).toBe(500)
    expect(enqueueDurationMilliseconds).toBeLessThan(100)

    gateControl.release?.()
    await expect(pipeline.flush()).resolves.toMatchObject({ flushed: 500 })
    expect(pipeline.stats().queueDepth).toBe(0)
  })
})
