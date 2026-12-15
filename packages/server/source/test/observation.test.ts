import {
  createExecutedObservationContext,
  type ExecutedRequest,
  observationContextDigest,
} from '@modules/execution'
import { ensureExperimentSpec } from '@modules/experiment/persistence'
import {
  persistObservation,
  refreshRunAnalysis,
} from '@modules/observation'
import {
  createSimulationPlan,
  digestJson,
} from '@modules/simulation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const FORBIDDEN_OBSERVATION_FIELDS = [
  'gatewayLatencyMs',
  'baselineMeanMs',
  'generationSpeedLoss',
  'throughputSpeedLoss',
  'plannedLatencyMs',
  'expectedLatencyMs',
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
    const spec = await ensureExperimentSpec(database, {
      gatewayEndpointId: 'gateway-observation-openai-chat',
      model: 'mimicai-demo',
      prompt: null,
      datasetRevisionId: null,
      timingPresetId: null,
      timingPresetName: null,
      streaming: true,
      concurrency: 1,
      turbo: false,
      requestsPerStage: 3,
      warmupRequests: 0,
      timeoutMs: 120_000,
      expectedLatencyMs: 100,
      expectedLatencyJitter: 0,
      expectedGenerationSpeed: 100,
      expectedGenerationSpeedJitter: 0,
      baselineRequests: 3,
      connectionMode: 'shared-agent',
    })
    return database.experimentRun.create({
      data: {
        taskName: '观测事实持久化',
        experimentSpecId: spec.id,
        environment: { version: 1 },
        environmentFingerprint: digestJson({ version: 1 }),
        status: 'Running',
      },
    })
  }

  function executedRequest(input: ExecutedRequestTestInput): ExecutedRequest {
    const body = { model: 'mimicai-demo', messages: [{ role: 'user', content: input.id }] }
    const requestDigest = digestJson(body)
    const requestShapeDigest = digestJson({ shape: 'openai-chat', streaming: true })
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
      requestShapeDigest,
      requestDigest,
    })
    const plan = input.kind === 'baseline'
      ? null
      : createSimulationPlan({
          id: `plan:${input.id}`,
          specDigest: digestJson({ spec: 'observation-test' }),
          binding: {
            protocol: 'openai-chat',
            method: 'POST',
            path: '/v1/chat/completions',
            streaming: true,
            requestDigest,
          },
          timing: {
            latencyMs: 100.25,
            generationSpeed: 100.025,
            generationDurationMs: 999.75,
            totalDurationMs: 1_100,
            inputUnits: 50,
            outputUnits: 100,
          },
          payload: { source: 'synthetic' },
          seed: input.id,
          createdAtMs: 1_000,
          expiresAtMs: 120_000,
        })
    const totalDurationMs = input.kind === 'baseline'
      ? 10.125 + Number(input.id.at(-1)) * 2.25
      : 120.5 + Number(input.id.at(-1)) * 1.25
    return {
      requestId: input.id,
      context,
      contextDigest: observationContextDigest(context),
      requestShapeDigest,
      requestDigest,
      startedTime: input.startedTime,
      finishedTime: new Date(input.startedTime.getTime() + Math.round(totalDurationMs)),
      method: 'POST',
      path: '/v1/chat/completions',
      protocol: 'openai-chat',
      model: 'mimicai-demo',
      streaming: true,
      requestBytes: 123,
      responseBytes: 456,
      statusCode: 200,
      ok: true,
      latencyMs: totalDurationMs,
      latencySource: 'first_content',
      totalDurationMs,
      firstByteMs: 4.125,
      firstContentMs: totalDurationMs - 1.375,
      lastChunkMs: totalDurationMs - 0.375,
      inputUnits: input.kind === 'formal' ? 50 : null,
      outputUnits: input.kind === 'formal' ? 100 : null,
      generationDurationMs: input.kind === 'formal' ? 1_100.625 : null,
      generationSpeed: input.kind === 'formal' ? 90.5 : null,
      throughputSpeed: input.kind === 'formal' ? 136.25 : null,
      plan: plan === null
        ? null
        : {
            id: plan.id,
            protocol: 'openai-chat',
            source: 'cassette',
            streaming: true,
            timing: plan.timing,
            expiresAtMs: plan.expiresAtMs,
            associationValid: true,
            immutablePlan: plan,
          },
      issues: [],
      errorCode: null,
      details: { responseHeadersMs: 2.5 },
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
    })
    expect(baselineRows.map((row) => row.totalDurationMs)).toEqual([
      10.125,
      12.375,
      14.625,
    ])
    const formalRow = await database.observation.findFirstOrThrow({
      where: { runId: run.id, phase: 'Formal', sequence: 0 },
    })
    expect(formalRow).toMatchObject({
      latencyMs: 120.5,
      totalDurationMs: 120.5,
      firstByteMs: 4.125,
      firstContentMs: 119.125,
      lastChunkMs: 120.125,
      responseHeadersMs: 2.5,
      generationSpeed: 90.5,
      throughputSpeed: 136.25,
    })
    for (const field of FORBIDDEN_OBSERVATION_FIELDS) {
      expect(formalRow).not.toHaveProperty(field)
    }

    const events = await database.observationEvent.findMany({
      where: { observationId: formalRow.id },
      orderBy: { sequence: 'asc' },
    })
    expect(events.map((event) => event.atMs)).toEqual([2.5, 4.125, 119.125, 120.125, 120.5])
  })

  it('writes idempotent analysis snapshots and appends new versions when facts change', async () => {
    const database = testApp.stores.database
    const run = await seedRun()
    const started = new Date('2026-12-15T01:00:00.000Z')

    for (let sequence = 0; sequence < 3; sequence += 1) {
      await persistObservation(database, {
        source: 'Experiment',
        phase: 'Baseline',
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
    expect(analysis.units[0]?.result.gatewayLatency?.baselineMeanMs).toBeCloseTo(12.375, 10)
    expect(analysis.units[0]?.result.gatewayLatency?.estimateMs).toBeCloseTo(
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
    })
    const aggregateResult = aggregate.result as {
      validity: string
      methodologyVersion: string
      gatewayLatency: {
        sampleSize: number
        averageMs: number
        p50Ms: number
        p95Ms: number
      }
      generationSpeedLoss: { sampleSize: number }
      throughputSpeedLoss: { sampleSize: number }
      plan: {
        sampleSize: number
        latencyAvgMs: number
        generationSpeedAvg: number
        throughputSpeedAvg: number
      }
    }
    expect(aggregateResult).toMatchObject({
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v1',
      gatewayLatency: {
        sampleSize: 3,
        averageMs: 9.125,
        p50Ms: 9.125,
        p95Ms: 10.375,
      },
      generationSpeedLoss: { sampleSize: 3 },
      throughputSpeedLoss: { sampleSize: 3 },
      plan: {
        sampleSize: 3,
        latencyAvgMs: 100.25,
      },
    })
    expect(aggregateResult.plan.generationSpeedAvg).toBeCloseTo(100.025, 10)
    expect(aggregateResult.plan.throughputSpeedAvg).toBeCloseTo(
      150 / (999.75 / 1000),
      10,
    )

    const firstFormal = await database.observation.findFirstOrThrow({
      where: { runId: run.id, phase: 'Formal', sequence: 0 },
    })
    await database.observation.update({
      where: { id: firstFormal.id },
      data: { latencyMs: 121.75 },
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
