import { digestJson } from '@helpers/canonical-json'
import { requestDigest } from '@helpers/request-identity'
import {
  createExecutedObservationContext,
  type ExecutedRequest,
  observationContextDigest,
} from '@modules/execution'
import { ensureExperimentSpecification } from '@modules/experiment/persistence'
import {
  type ObservationWriteRecord,
  persistObservation,
  persistObservationBatch,
  refreshRunAnalysis,
} from '@modules/observation'
import { createSimulationPlan } from '@modules/simulation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const FORBIDDEN_OBSERVATION_FIELDS = [
  'gatewayLatencyMilliseconds',
  'baselineMeanMilliseconds',
  'generationSpeedLoss',
  'throughputSpeedLoss',
  'plannedLatencyMilliseconds',
  'expectedLatencyMilliseconds',
] as const

interface ExecutedRequestTestInput {
  readonly id: string
  readonly batchId: string
  readonly startedTime: Date
  readonly kind: 'baseline' | 'formal'
}

describe('unified observation persistence', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  async function seedRun() {
    const database = testApp.stores.database
    await database.gateway.create({
      data: {
        id: 'gateway-observation',
        name: '观测测试网关',
        endpoints: {
          create: {
            id: 'gateway-observation-openai-chat',
            protocol: 'openai-chat',
            baseUrl: 'http://gateway.test',
          },
        },
      },
    })
    const experimentSpecification = await ensureExperimentSpecification(database, {
      gatewayEndpointId: 'gateway-observation-openai-chat',
      datasetRevisionId: null,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
        streaming: true,
      },
      executionConfiguration: {
        concurrency: 1,
        turbo: false,
        requestsPerStage: 3,
        warmupRequests: 0,
        timeoutMilliseconds: 120_000,
        connectionMode: 'shared-agent',
      },
      measurementConfiguration: {
        timingPresetId: null,
        timingPresetName: null,
        expectedLatencyMilliseconds: 100,
        expectedLatencyJitter: 0,
        expectedGenerationSpeed: 100,
        expectedGenerationSpeedJitter: 0,
        baselineRequests: 3,
        probeRequestsPerBatch: 0,
      },
    })
    const environment = {
      version: 1,
      gatewayId: 'gateway-observation',
      gatewayName: '观测测试网关',
      gatewayEndpointId: 'gateway-observation-openai-chat',
      gatewayBaseUrl: 'http://gateway.test',
      protocol: 'openai-chat',
      datasetRevisionId: null,
      datasetName: null,
    } as const
    return database.experimentRun.create({
      data: {
        taskName: '观测事实持久化',
        experimentSpecificationId: experimentSpecification.id,
        environment,
        environmentFingerprint: digestJson(environment),
        status: 'Running',
      },
    })
  }

  function executedRequest(input: ExecutedRequestTestInput): ExecutedRequest {
    const body = {
      model: 'mimicai-demo',
      messages: [{ role: 'user', content: 'shared request' }],
    }
    const requestDigestValue = requestDigest(body)
    const context = createExecutedObservationContext({
      context: {
        phase: 'formal',
        batchId: input.batchId,
        stage: 'fixed',
        concurrency: 1,
        connectionMode: 'shared-agent',
      },
      protocol: 'openai-chat',
      path: '/v1/chat/completions',
      streaming: true,
      requestDigest: requestDigestValue,
    })
    const plan = input.kind === 'baseline'
      ? null
      : createSimulationPlan({
          id: `plan:${input.id}`,
          specificationDigest: digestJson({ experimentSpecification: 'observation-test' }),
          binding: {
            protocol: 'openai-chat',
            method: 'POST',
            path: '/v1/chat/completions',
            streaming: true,
            requestDigest: requestDigestValue,
          },
          timing: {
            latencyMilliseconds: 100.25,
            generationSpeed: 100.025,
            generationDurationMilliseconds: 999.75,
            totalDurationMilliseconds: 1_100,
            inputUnits: 50,
            outputUnits: 100,
          },
          payload: { source: 'synthetic' },
          seed: input.id,
          createdTimeMilliseconds: 1_000,
          expiresTimeMilliseconds: 120_000,
        })
    const totalDurationMilliseconds = input.kind === 'baseline'
      ? 10.125 + Number(input.id.at(-1)) * 2.25
      : 120.5 + Number(input.id.at(-1)) * 1.25
    return {
      requestId: input.id,
      context,
      contextDigest: observationContextDigest(context),
      requestDigest: requestDigestValue,
      startedTime: input.startedTime,
      finishedTime: new Date(input.startedTime.getTime() + Math.round(totalDurationMilliseconds)),
      method: 'POST',
      path: '/v1/chat/completions',
      protocol: 'openai-chat',
      model: 'mimicai-demo',
      streaming: true,
      requestBytes: 123,
      responseBytes: 456,
      statusCode: 200,
      succeeded: true,
      latencyMilliseconds: totalDurationMilliseconds,
      latencySource: 'first_content',
      totalDurationMilliseconds,
      firstByteMilliseconds: 4.125,
      firstContentMilliseconds: totalDurationMilliseconds - 1.375,
      lastChunkMilliseconds: totalDurationMilliseconds - 0.375,
      inputUnits: input.kind === 'formal' ? 50 : null,
      outputUnits: input.kind === 'formal' ? 100 : null,
      generationDurationMilliseconds: input.kind === 'formal' ? 1_100.625 : null,
      generationSpeed: input.kind === 'formal' ? 90.5 : null,
      throughputSpeed: input.kind === 'formal' ? 136.25 : null,
      plan: plan === null
        ? null
        : {
            id: plan.id,
            protocol: 'openai-chat',
            source: 'datasetRevision',
            streaming: true,
            timing: plan.timing,
            expiresTimeMilliseconds: plan.expiresTimeMilliseconds,
            associationValid: true,
            immutablePlan: plan,
          },
      issues: [],
      errorCode: null,
      details: { responseHeadersMilliseconds: 2.5 },
    }
  }

  it('persists float milliseconds and binds baseline and formal facts to one unit', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    const unitIds = new Set<string>()

    for (let sequence = 0; sequence < 3; sequence += 1) {
      const baseline = await persistObservation(database, {
        source: 'Experiment',
        phase: 'Baseline',
        trigger: 'manual',
        runId: run.id,
        sequence,
        result: executedRequest({
          id: `baseline-${sequence}`,
          batchId: `baseline-batch-${sequence}`,
          startedTime: new Date(started.getTime() + sequence * 100),
          kind: 'baseline',
        }),
      })
      expect(baseline.unitId).not.toBeNull()
      unitIds.add(baseline.unitId ?? '')

      const formal = await persistObservation(database, {
        source: 'Experiment',
        phase: 'Formal',
        trigger: 'manual',
        runId: run.id,
        sequence,
        result: executedRequest({
          id: `formal-${sequence}`,
          batchId: 'formal-batch',
          startedTime: new Date(started.getTime() + 1_000 + sequence * 100),
          kind: 'formal',
        }),
      })
      expect(formal.unitId).toBe(baseline.unitId)
      unitIds.add(formal.unitId ?? '')
    }

    expect(unitIds.size).toBe(1)
    const units = await database.experimentUnit.findMany({ where: { runId: run.id } })
    expect(units).toHaveLength(1)

    const baselineRows = await database.observation.findMany({
      where: { runId: run.id, phase: 'Baseline' },
      orderBy: { sequence: 'asc' },
      include: { timing: true },
    })
    expect(baselineRows.map((row) => row.timing?.totalDurationMilliseconds)).toEqual([
      10.125,
      12.375,
      14.625,
    ])
    const formalRow = await database.observation.findFirstOrThrow({
      where: { runId: run.id, phase: 'Formal', sequence: 0 },
      include: {
        timing: true,
        usage: true,
        plan: true,
        issues: true,
      },
    })
    expect(formalRow.timing).toMatchObject({
      latencyMilliseconds: 120.5,
      totalDurationMilliseconds: 120.5,
      firstByteMilliseconds: 4.125,
      firstContentMilliseconds: 119.125,
      lastChunkMilliseconds: 120.125,
      responseHeadersMilliseconds: 2.5,
    })
    expect(formalRow.usage).toMatchObject({
      generationSpeed: 90.5,
      throughputSpeed: 136.25,
    })
    expect(formalRow.plan).toMatchObject({
      simulationPlanId: 'plan:formal-0',
      protocol: 'openai-chat',
      associationValid: true,
    })
    expect(formalRow.issues).toEqual([])
    for (const field of FORBIDDEN_OBSERVATION_FIELDS) {
      expect(formalRow).not.toHaveProperty(field)
    }

    const events = await database.observationEvent.findMany({
      where: { observationId: formalRow.id },
      orderBy: { sequence: 'asc' },
    })
    expect(events.map((event) => event.elapsedMilliseconds)).toEqual([2.5, 4.125, 119.125, 120.125, 120.5])
  })

  it('persists an observation batch atomically and keeps replays idempotent', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    const records: ObservationWriteRecord[] = [0, 1, 2].map((sequence) => ({
      id: `batch-observation-${sequence}`,
      input: {
        source: 'Experiment',
        phase: 'Formal',
        trigger: 'manual',
        runId: run.id,
        sequence,
        result: executedRequest({
          id: `formal-${sequence}`,
          batchId: 'formal-batch',
          startedTime: new Date(started.getTime() + 1_000 + sequence * 100),
          kind: 'formal',
        }),
      },
    }))

    const first = await persistObservationBatch(database, records)
    const storedBeforeReplay = await database.observation.findMany({
      where: { runId: run.id },
      orderBy: { sequence: 'asc' },
      select: { id: true },
    })

    expect(first.unitCount).toBe(1)
    expect(first.observations).toHaveLength(3)
    expect(first.eventCount).toBe(15)
    expect(storedBeforeReplay.map((row) => row.id)).toEqual(
      records.map((record) => record.id),
    )
    expect(await database.observationEvent.count({
      where: { observationId: { in: storedBeforeReplay.map((row) => row.id) } },
    })).toBe(15)

    const replay = await persistObservationBatch(database, records)
    expect(replay.observations.map((row) => row.observationId)).toEqual(
      first.observations.map((row) => row.observationId),
    )
    expect(await database.observation.count({ where: { runId: run.id } })).toBe(3)
    expect(await database.observationEvent.count({
      where: { observationId: { in: storedBeforeReplay.map((row) => row.id) } },
    })).toBe(15)
    expect(await database.experimentUnit.count({ where: { runId: run.id } })).toBe(1)
  })

  it('writes idempotent analysis snapshots and appends new versions when facts change', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')

    for (let sequence = 0; sequence < 3; sequence += 1) {
      await persistObservation(database, {
        source: 'Experiment',
        phase: 'Baseline',
        trigger: 'manual',
        runId: run.id,
        sequence,
        result: executedRequest({
          id: `baseline-${sequence}`,
          batchId: `baseline-batch-${sequence}`,
          startedTime: new Date(started.getTime() + sequence * 100),
          kind: 'baseline',
        }),
      })
      await persistObservation(database, {
        source: 'Experiment',
        phase: 'Formal',
        trigger: 'manual',
        runId: run.id,
        sequence,
        result: executedRequest({
          id: `formal-${sequence}`,
          batchId: 'formal-batch',
          startedTime: new Date(started.getTime() + 1_000 + sequence * 100),
          kind: 'formal',
        }),
      })
    }

    const analysis = await refreshRunAnalysis(database, run.id)
    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.gatewayLatency?.baselineMeanMilliseconds).toBeCloseTo(12.375, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds).toBeCloseTo(
      121.75 - 100.25 - 12.375,
      10,
    )

    await Promise.all([
      refreshRunAnalysis(database, run.id),
      refreshRunAnalysis(database, run.id),
    ])
    expect(await database.analysisResult.count({ where: { runId: run.id } })).toBe(2)
    const aggregate = await database.analysisResult.findFirstOrThrow({
      where: { runId: run.id, subjectKind: 'Run' },
      include: {
        gatewayLatency: true,
        generationSpeedLoss: true,
        throughputSpeedLoss: true,
        validityReasons: true,
      },
    })
    expect(aggregate.gatewayLatency).toMatchObject({
      estimateMilliseconds: 9.125,
      formalSampleSize: 3,
      baselineSampleSize: 3,
      baselineMeanMilliseconds: 12.375,
    })
    expect(aggregate.generationSpeedLoss?.estimateRatio).toBeCloseTo(
      1 - 90.5 / 100.025,
      10,
    )
    expect(aggregate.throughputSpeedLoss?.estimateRatio).toBeCloseTo(
      1 - 136.25 / (150 / (999.75 / 1000)),
      10,
    )
    expect(aggregate.validityReasons).toEqual([])
    const aggregateResult = aggregate.result as {
      validity: string
      methodologyVersion: string
      gatewayLatency: {
        sampleSize: number
        averageMilliseconds: number
        p50Milliseconds: number
        p95Milliseconds: number
      }
      generationSpeedLoss: { sampleSize: number }
      throughputSpeedLoss: { sampleSize: number }
      plan: {
        sampleSize: number
        latencyAverageMilliseconds: number
        generationSpeedAverage: number
        throughputSpeedAverage: number
      }
    }
    expect(aggregateResult).toMatchObject({
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v1',
      gatewayLatency: {
        sampleSize: 3,
        averageMilliseconds: 9.125,
        p50Milliseconds: 9.125,
        p95Milliseconds: 10.375,
      },
      generationSpeedLoss: { sampleSize: 3 },
      throughputSpeedLoss: { sampleSize: 3 },
      plan: {
        sampleSize: 3,
        latencyAverageMilliseconds: 100.25,
      },
    })
    expect(aggregateResult.plan.generationSpeedAverage).toBeCloseTo(100.025, 10)
    expect(aggregateResult.plan.throughputSpeedAverage).toBeCloseTo(
      150 / (999.75 / 1000),
      10,
    )

    const firstFormal = await database.observation.findFirstOrThrow({
      where: { runId: run.id, phase: 'Formal', sequence: 0 },
    })
    await database.observationTiming.update({
      where: { observationId: firstFormal.id },
      data: { latencyMilliseconds: 121.75 },
    })
    await refreshRunAnalysis(database, run.id)

    const results = await database.analysisResult.findMany({
      where: { runId: run.id },
      orderBy: [{ subjectKind: 'asc' }, { createdTime: 'asc' }],
    })
    expect(results).toHaveLength(4)
    for (const subjectKind of ['Run', 'Unit'] as const) {
      const subjectResults = results.filter((result) => result.subjectKind === subjectKind)
      expect(subjectResults).toHaveLength(2)
      expect(new Set(subjectResults.map((result) => result.inputDigest)).size).toBe(2)
    }
  })
})
