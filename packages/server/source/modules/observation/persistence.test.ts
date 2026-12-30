import {
  createExecutedObservationContext,
  type ExecutedRequest,
  observationContextDigest,
} from '@modules/execution'
import { summarizeObservationAnalysis } from '@modules/measurement'
import {
  loadExecutionObservationFacts,
  type ObservationWriteRecord,
  persistObservation,
  persistObservationBatch,
  refreshExecutionAnalysis,
  refreshExecutionAnalysisFromFacts,
} from '@modules/observation'
import { createSimulationPlan } from '@modules/simulation'
import { ensureTestSpecification } from '@modules/specification/persistence'
import { createTestApp } from '@root/server.test-support'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const FORBIDDEN_OBSERVATION_FIELDS = [
  'gatewayLatencyMilliseconds',
  'mimicaiServiceLatencyMilliseconds',
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'gatewayDurationMilliseconds',
  'generationSpeedLoss',
  'throughputSpeedLoss',
  'plannedLatencyMilliseconds',
  'expectedLatencyMilliseconds',
] as const

interface ExecutedRequestTestInput {
  readonly id: string
  readonly batchId: string
  readonly startedTime: Date
  readonly kind: 'probe' | 'formal'
  readonly probeEndpoint?: 'gateway' | 'mimicai'
  readonly totalDurationMilliseconds?: number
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
            id: 'gateway-observation-openai-chat-completions',
            protocol: 'openai-chat-completions',
            baseUrl: 'http://gateway.test',
          },
        },
      },
    })
    const testSpecification = await ensureTestSpecification(database, {
      gatewayEndpointId: 'gateway-observation-openai-chat-completions',
      requestDatasetRevisionId: null,
      responseSource: 'generated',
      responseSampleId: null,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
      },
      executionConfiguration: {
        concurrency: 1,
        turbo: false,
        requestsPerStage: 3,
        timeoutMilliseconds: 120_000,
        connectionMode: 'fresh-connection',
      },
      measurementConfiguration: {
        timingPresetId: null,
        timingPresetName: null,
        expectedLatencyMilliseconds: 100.25,
        expectedLatencyJitter: 0,
        expectedGenerationSpeed: 100.025,
        expectedGenerationSpeedJitter: 0,
        startupComparisonGroupCount: 3,
      },
    })
    const environment = {
      gatewayId: 'gateway-observation',
      gatewayName: '观测测试网关',
      gatewayEndpointId: 'gateway-observation-openai-chat-completions',
      gatewayBaseUrl: 'http://gateway.test',
      mimicaiBaseUrl: 'http://mimicai.test',
      requestProtocol: 'openai-chat-completions',
      requestDatasetRevisionId: null,
      requestDatasetName: null,
      responseSource: 'generated',
      responseSampleId: null,
    } as const
    return database.testExecution.create({
      data: {
        taskName: '观测事实持久化',
        testSpecificationId: testSpecification.id,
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
        connectionMode: 'fresh-connection',
      },
      protocol: 'openai-chat-completions',
      path: '/v1/chat/completions',
      streaming: true,
      requestDigest: requestDigestValue,
    })
    const plan = input.kind === 'probe'
      ? null
      : createSimulationPlan({
          id: `plan:${input.id}`,
          requestProtocol: 'openai-chat-completions',
          responseSource: 'generated',
          expectedResponseProtocol: null,
          requestDatasetEntryId: 'dataset-entry-1',
          responseSampleId: null,
          timingPresetId: 'timing-preset-1',
          specificationDigest: digestJson({ testSpecification: 'observation-test' }),
          timing: {
            latencyMilliseconds: 100.25,
            generationSpeed: 100.025,
            generationDurationMilliseconds: 999.75,
            totalDurationMilliseconds: 1_100,
            inputUnits: 50,
            outputUnits: 100,
          },
          payload: { kind: 'generated' },
          seed: input.id,
          createdTime: '1970-01-01T00:00:01.000Z',
          expireTime: '1970-01-01T00:02:00.000Z',
        })
    const totalDurationMilliseconds = input.totalDurationMilliseconds ?? (
      input.kind === 'probe'
        ? 10.125 + Number(input.id.at(-1)) * 2.25
        : 120.5 + Number(input.id.at(-1)) * 1.25
    )
    return {
      requestId: input.id,
      context,
      contextDigest: observationContextDigest(context),
      requestDigest: requestDigestValue,
      startedTime: input.startedTime,
      finishedTime: new Date(input.startedTime.getTime() + Math.round(totalDurationMilliseconds)),
      method: 'POST',
      path: '/v1/chat/completions',
      protocol: 'openai-chat-completions',
      model: 'mimicai-demo',
      streaming: true,
      requestBytes: 123,
      responseBytes: 456,
      statusCode: 200,
      succeeded: true,
      probeEndpoint: input.kind === 'probe' ? input.probeEndpoint ?? null : null,
      latencyMilliseconds: totalDurationMilliseconds,
      latencySource: input.kind === 'probe' ? 'response_complete' : 'first_content',
      totalDurationMilliseconds,
      firstByteMilliseconds: input.kind === 'probe' ? null : 4.125,
      firstContentMilliseconds: input.kind === 'probe' ? null : totalDurationMilliseconds - 1.375,
      lastChunkMilliseconds: input.kind === 'probe' ? null : totalDurationMilliseconds - 0.375,
      rawUsage: input.kind === 'formal'
        ? { prompt_tokens: 50, completion_tokens: 100, total_tokens: 150 }
        : null,
      inputUnits: input.kind === 'formal' ? 50 : null,
      outputUnits: input.kind === 'formal' ? 100 : null,
      inputUnitsSource: input.kind === 'formal' ? 'reported' : 'unavailable',
      outputUnitsSource: input.kind === 'formal' ? 'reported' : 'unavailable',
      generationDurationMilliseconds: input.kind === 'formal' ? 1_100.625 : null,
      generationSpeed: input.kind === 'formal' ? 90.5 : null,
      throughputSpeed: input.kind === 'formal' ? 136.25 : null,
      plan: plan === null
        ? null
        : {
            id: plan.id,
            requestProtocol: plan.requestProtocol,
            source: plan.responseSource,
            expectedResponseProtocol: plan.expectedResponseProtocol,
            responseProtocol: 'openai-chat-completions',
            streaming: true,
            timing: plan.timing,
            expireTime: plan.expireTime,
            associationValid: true,
            immutablePlan: plan,
          },
      issues: [],
      errorCode: null,
      details: { responseHeadersMilliseconds: 2.5 },
    }
  }

  interface SeedPairedRunInput {
    readonly executionId: string
    readonly startedTime: Date
  }

  async function seedPairedRun(database: Database, input: SeedPairedRunInput): Promise<void> {
    const { executionId, startedTime } = input
    let probeSequence = 0
    for (let sequence = 0; sequence < 3; sequence += 1) {
      const comparisonGroup = {
        id: `comparison-group-${sequence}`,
        purpose: 'measurement' as const,
        sequence,
        batchId: 'formal-batch',
        startedTime: new Date(startedTime.getTime() + 1_000 + sequence * 100),
      }
      for (const [probeEndpoint, totalDurationMilliseconds] of [
        ['gateway', 15.125 + sequence * 1.25],
        ['mimicai', 12.125 + sequence * 0.25],
      ] as const) {
        await persistObservation(database, {
          source: 'Test',
          phase: 'Probe',
          trigger: 'manual',
          executionId,
          sequence: probeSequence,
          result: executedRequest({
            id: `${probeEndpoint}-${sequence}`,
            batchId: 'formal-batch',
            startedTime: new Date(startedTime.getTime() + 1_000 + sequence * 100),
            kind: 'probe',
            probeEndpoint,
            totalDurationMilliseconds,
          }),
          comparisonGroup,
        })
        probeSequence += 1
      }
      await persistObservation(database, {
        source: 'Test',
        phase: 'Formal',
        trigger: 'manual',
        executionId,
        sequence,
        result: executedRequest({
          id: `formal-${sequence}`,
          batchId: `formal-batch-${sequence}`,
          startedTime: new Date(startedTime.getTime() + 1_500 + sequence * 100),
          kind: 'formal',
        }),
        comparisonGroup,
      })
    }
  }

  it('persists paired probes outside test units without derived columns', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    await seedPairedRun(database, { executionId: run.id, startedTime: started })

    const units = await database.measurementUnit.findMany({ where: { executionId: run.id } })
    expect(units).toHaveLength(1)
    const observations = await database.observation.findMany({
      where: { executionId: run.id },
      orderBy: [{ phase: 'asc' }, { sequence: 'asc' }],
    })
    expect(observations).toHaveLength(9)
    expect(observations.filter((row) => row.phase === 'Probe')).toHaveLength(6)
    expect(observations
      .filter((row) => row.phase === 'Probe')
      .every((row) => row.unitId === null)).toBe(true)
    expect(observations
      .filter((row) => row.phase === 'Formal')
      .every((row) => row.unitId === units[0]!.id)).toBe(true)
    expect(await database.comparisonGroup.count({ where: { executionId: run.id } })).toBe(3)

    const probes = observations.filter((row) => row.phase === 'Probe')
    expect(probes.map((row) => row.probeEndpoint)).toEqual([
      'TargetGateway',
      'MimicaiService',
      'TargetGateway',
      'MimicaiService',
      'TargetGateway',
      'MimicaiService',
    ])
    for (const groupSequence of [0, 1, 2]) {
      const groupObservations = probes.filter(
        (row) => row.comparisonGroupId === `comparison-group-${groupSequence}`,
      )
      expect(groupObservations).toHaveLength(2)
      expect(groupObservations.map((row) => row.probeEndpoint).sort()).toEqual([
        'MimicaiService',
        'TargetGateway',
      ])
    }

    const formalRow = await database.observation.findFirstOrThrow({
      where: { executionId: run.id, phase: 'Formal', sequence: 0 },
      include: {
        timing: true,
        usage: true,
        plan: true,
        issues: true,
      },
    })
    expect(formalRow.timing).toMatchObject({
      totalDurationMilliseconds: 120.5,
      firstByteMilliseconds: 4.125,
      firstContentMilliseconds: 119.125,
      lastChunkMilliseconds: 120.125,
      responseHeadersMilliseconds: 2.5,
    })
    expect(formalRow.timing).not.toHaveProperty('latencyMilliseconds')
    expect(formalRow.timing).not.toHaveProperty('generationDurationMilliseconds')
    expect(formalRow.usage).toMatchObject({
      rawUsage: {
        prompt_tokens: 50,
        completion_tokens: 100,
        total_tokens: 150,
      },
      inputUnits: 50,
      outputUnits: 100,
      inputUnitsSource: 'Reported',
      outputUnitsSource: 'Reported',
    })
    expect(formalRow.usage).not.toHaveProperty('generationSpeed')
    expect(formalRow.usage).not.toHaveProperty('throughputSpeed')
    expect(formalRow.plan).toMatchObject({
      simulationPlanId: 'plan:formal-0',
      requestProtocol: 'openai-chat-completions',
      responseProtocol: 'openai-chat-completions',
      associationValid: true,
    })
    expect(formalRow.plan).not.toHaveProperty('totalDurationMilliseconds')
    expect(formalRow.plan).not.toHaveProperty('generationDurationMilliseconds')
    expect(formalRow.issues).toEqual([])
    expect(formalRow.comparisonGroupId).toBe('comparison-group-0')
    for (const field of FORBIDDEN_OBSERVATION_FIELDS) {
      expect(formalRow).not.toHaveProperty(field)
    }

    const events = await database.observationEvent.findMany({
      where: { observationId: formalRow.id },
      orderBy: { sequence: 'asc' },
    })
    expect(events.map((event) => event.elapsedMilliseconds)).toEqual([
      2.5,
      4.125,
      119.125,
      120.125,
      120.5,
    ])
  })

  it('persists an observation batch atomically and keeps replays idempotent', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    const records: ObservationWriteRecord[] = [0, 1, 2].map((sequence) => ({
      id: `batch-observation-${sequence}`,
      input: {
        source: 'Test',
        phase: 'Formal',
        trigger: 'manual',
        executionId: run.id,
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
      where: { executionId: run.id },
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
    expect(await database.observation.count({ where: { executionId: run.id } })).toBe(3)
    expect(await database.observationEvent.count({
      where: { observationId: { in: storedBeforeReplay.map((row) => row.id) } },
    })).toBe(15)
    expect(await database.measurementUnit.count({ where: { executionId: run.id } })).toBe(1)
  })

  it('drops queued observations whose monitor was deleted before persistence', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    const deletedMonitorId = 'deleted-monitor'
    const deletedComparisonGroupId = 'deleted-monitor-group'
    const records: ObservationWriteRecord[] = [
      {
        id: 'stale-monitor-observation',
        input: {
          source: 'Monitor',
          phase: 'Monitor',
          trigger: 'manual',
          monitorId: deletedMonitorId,
          sequence: 0,
          result: executedRequest({
            id: 'monitor-formal-0',
            batchId: 'deleted-monitor-batch',
            startedTime: started,
            kind: 'formal',
          }),
          comparisonGroup: {
            id: deletedComparisonGroupId,
            purpose: 'measurement',
            sequence: 0,
            batchId: 'deleted-monitor-batch',
            startedTime: started,
          },
        },
      },
      {
        id: 'valid-run-observation',
        input: {
          source: 'Test',
          phase: 'Formal',
          trigger: 'manual',
          executionId: run.id,
          sequence: 0,
          result: executedRequest({
            id: 'valid-run-formal-0',
            batchId: 'valid-run-batch',
            startedTime: new Date(started.getTime() + 1_000),
            kind: 'formal',
          }),
        },
      },
    ]

    const persisted = await persistObservationBatch(database, records)
    expect(persisted.observations.map((row) => row.observationId)).toEqual([
      'valid-run-observation',
    ])
    expect(await database.observation.count({ where: { executionId: run.id } })).toBe(1)
    expect(await database.observation.count({ where: { monitorId: deletedMonitorId } })).toBe(0)
    expect(await database.comparisonGroup.count({
      where: { id: deletedComparisonGroupId },
    })).toBe(0)
  })

  it('computes attribution from raw facts and reflects changed timestamps without persisted results', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    await seedPairedRun(database, { executionId: run.id, startedTime: started })

    const analysis = await refreshExecutionAnalysis(database, run.id)
    expect(analysis.units).toHaveLength(1)
    expect(analysis.units[0]?.result.validity).toBe('valid')
    expect(analysis.units[0]?.result.mimicaiServiceLatency?.estimateMilliseconds)
      .toBeCloseTo(12.375, 10)
    expect(analysis.units[0]?.result.gatewayEmptyLatency?.estimateMilliseconds)
      .toBeCloseTo(4, 10)
    expect(analysis.units[0]?.result.gatewayPayloadLatency?.estimateMilliseconds)
      .toBeCloseTo(3.75, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .toBeCloseTo(7.75, 10)

    await Promise.all([
      refreshExecutionAnalysis(database, run.id),
      refreshExecutionAnalysis(database, run.id),
    ])
    const aggregate = analysis.units[0]?.result
    expect(aggregate?.mimicaiServiceLatency).toMatchObject({
      estimateMilliseconds: 12.375,
      sampleSize: 3,
    })
    expect(aggregate?.gatewayEmptyLatency).toMatchObject({
      estimateMilliseconds: 4,
      sampleSize: 3,
    })
    expect(aggregate?.gatewayPayloadLatency).toMatchObject({
      estimateMilliseconds: 3.75,
      sampleSize: 3,
    })
    expect(aggregate?.gatewayLatency).toMatchObject({
      estimateMilliseconds: 7.75,
      sampleSize: 3,
    })
    const plannedTotalDurationMilliseconds = 100.25 + (100 / 100.025) * 1_000
    const expectedGatewayDurations = [0, 1, 2]
      .map((sequence) => (
        (120.5 + sequence * 1.25)
        - plannedTotalDurationMilliseconds
        - (12.125 + sequence * 0.25)
      ))
      .sort((left, right) => left - right)
    const expectedGatewayDurationAverage = expectedGatewayDurations.reduce(
      (sum, value) => sum + value,
      0,
    ) / expectedGatewayDurations.length
    expect(aggregate?.gatewayDuration).toMatchObject({
      sampleSize: 3,
    })
    expect(aggregate?.gatewayDuration?.estimateMilliseconds)
      .toBeCloseTo(expectedGatewayDurations[1]!, 10)
    const formalDurationsMilliseconds = [120.5, 121.75, 123]
    const expectedThroughputSpeedLoss = formalDurationsMilliseconds.reduce(
      (sum, duration) => sum + (1 - plannedTotalDurationMilliseconds / duration),
      0,
    ) / formalDurationsMilliseconds.length
    const generationDurationMilliseconds = 1.375
    const expectedGenerationSpeedLoss = formalDurationsMilliseconds.reduce(
      (sum) => sum + (1 - (100 / (generationDurationMilliseconds / 1_000)) / 100.025),
      0,
    ) / formalDurationsMilliseconds.length
    expect(aggregate?.speedLoss.generation?.estimate).toBeCloseTo(
      expectedGenerationSpeedLoss,
      10,
    )
    expect(aggregate?.speedLoss.throughput?.estimate).toBeCloseTo(
      expectedThroughputSpeedLoss,
      10,
    )
    expect(aggregate?.validityReasons).toEqual([])
    const summary = summarizeObservationAnalysis(analysis)
    expect(summary).toMatchObject({
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v6',
      mimicaiServiceLatency: { sampleSize: 3 },
      gatewayEmptyLatency: { sampleSize: 3 },
      gatewayPayloadLatency: { sampleSize: 3 },
      gatewayLatency: {
        sampleSize: 3,
        averageMilliseconds: 7.75,
        p50Milliseconds: 7.75,
        p95Milliseconds: 8.75,
      },
      gatewayDuration: {
        sampleSize: 3,
      },
      generationSpeedLoss: { sampleSize: 3 },
      throughputSpeedLoss: { sampleSize: 3 },
      plan: {
        sampleSize: 3,
        latencyAverageMilliseconds: 100.25,
      },
    })
    expect(summary.plan.generationSpeedAverage).toBeCloseTo(
      100.025,
      10,
    )
    expect(summary.plan.throughputSpeedAverage).toBeCloseTo(
      150 / (plannedTotalDurationMilliseconds / 1_000),
      10,
    )
    expect(summary.gatewayDuration.averageMilliseconds)
      .toBeCloseTo(expectedGatewayDurationAverage, 10)
    expect(summary.gatewayDuration.p50Milliseconds)
      .toBeCloseTo(expectedGatewayDurations[1]!, 10)
    expect(summary.gatewayDuration.p95Milliseconds)
      .toBeCloseTo(expectedGatewayDurations[2]!, 10)

    const firstFormal = await database.observation.findFirstOrThrow({
      where: { executionId: run.id, phase: 'Formal', sequence: 0 },
    })
    await database.observationTiming.update({
      where: { observationId: firstFormal.id },
      data: { firstContentMilliseconds: 121 },
    })
    const updated = await refreshExecutionAnalysis(database, run.id)

    expect(updated.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .toBeCloseTo(8.375, 10)
    expect(updated.units[0]?.result.gatewayLatency?.estimateMilliseconds)
      .not.toBeCloseTo(aggregate?.gatewayLatency?.estimateMilliseconds ?? 0, 10)
  })

  it('keeps concurrent analyses on distinct observation snapshots', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')
    await seedPairedRun(database, { executionId: run.id, startedTime: started })

    const staleFacts = await loadExecutionObservationFacts(database, run.id)
    expect(staleFacts.filter((row) => row.phase === 'Formal')).toHaveLength(3)
    const staleAnalysisPromise = refreshExecutionAnalysisFromFacts(database, run.id, staleFacts)

    const comparisonGroup = {
      id: 'comparison-group-3',
      purpose: 'measurement' as const,
      sequence: 3,
      batchId: 'formal-batch',
      startedTime: new Date(started.getTime() + 1_300),
    }
    for (const [probeEndpoint, totalDurationMilliseconds] of [
      ['gateway', 18.875],
      ['mimicai', 12.875],
    ] as const) {
      await persistObservation(database, {
        source: 'Test',
        phase: 'Probe',
        trigger: 'manual',
        executionId: run.id,
        sequence: probeEndpoint === 'gateway' ? 6 : 7,
        result: executedRequest({
          id: `${probeEndpoint}-3`,
          batchId: 'formal-batch',
          startedTime: new Date(started.getTime() + 1_300),
          kind: 'probe',
          probeEndpoint,
          totalDurationMilliseconds,
        }),
        comparisonGroup,
      })
    }
    await persistObservation(database, {
      source: 'Test',
      phase: 'Formal',
      trigger: 'manual',
      executionId: run.id,
      sequence: 3,
      result: executedRequest({
        id: 'formal-3',
        batchId: 'formal-batch-3',
        startedTime: new Date(started.getTime() + 1_600),
        kind: 'formal',
      }),
      comparisonGroup,
    })

    const currentFacts = await loadExecutionObservationFacts(database, run.id)
    expect(currentFacts.filter((row) => row.phase === 'Formal')).toHaveLength(4)
    const currentAnalysis = await refreshExecutionAnalysisFromFacts(database, run.id, currentFacts)
    const staleAnalysis = await staleAnalysisPromise

    expect(currentAnalysis.units[0]?.result.counts.formalTotal).toBe(4)
    expect(staleAnalysis.units[0]?.result.counts.formalTotal).toBe(3)
  })
})
