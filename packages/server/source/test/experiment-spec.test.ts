import { digestJson } from '@modules/simulation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface GatewayCreateResponse {
  readonly data: {
    readonly id: string
    readonly endpoints: Array<{
      readonly id: string
      readonly protocol: string
    }>
  }
}

describe('immutable experiment specifications', () => {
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

  async function createGateway(name: string, apiKey = 'sk-experiment-secret'): Promise<{ gatewayId: string; endpointId: string }> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name,
        apiKey,
        endpoints: [{ protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9' }],
      },
    })
    expect(response.statusCode).toBe(200)
    const gateway = response.json<GatewayCreateResponse>().data
    const endpoint = gateway.endpoints.find((item) => item.protocol === 'openai-chat')
    if (endpoint === undefined) throw new Error('openai-chat endpoint missing')
    return { gatewayId: gateway.id, endpointId: endpoint.id }
  }

  async function createTask(name: string, endpointId: string, overrides: Record<string, unknown> = {}): Promise<string> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name,
        gatewayEndpointId: endpointId,
        model: 'mimicai-demo',
        concurrency: 2,
        requestsPerStage: 3,
        warmupRequests: 0,
        baselineRequests: 0,
        expectedLatencyMs: 120,
        expectedGenerationSpeed: 50,
        ...overrides,
      },
    })
    expect(response.statusCode).toBe(200)
    return response.json<{ data: { id: string } }>().data.id
  }

  async function waitForRun(runId: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const run = await testApp.stores.database.experimentRun.findUniqueOrThrow({
        where: { id: runId },
        select: { status: true },
      })
      if (run.status !== 'Pending' && run.status !== 'Running') return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`run ${runId} did not settle`)
  }

  it('versions task specs only for semantic changes and reuses prior versions', async () => {
    const { endpointId } = await createGateway('experiment-version-gateway')
    const taskId = await createTask('experiment-version-task', endpointId)
    const database = testApp.stores.database
    const first = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    expect(first.experimentSpec).toMatchObject({
      version: 1,
      model: 'mimicai-demo',
      concurrency: 2,
    })

    const metadataUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        name: 'renamed-experiment-task',
        description: 'metadata and scheduling do not change the experiment',
        mode: 'cron',
        cron: '0 0 * * *',
        enabled: false,
      },
    })
    expect(metadataUpdate.statusCode).toBe(200)
    const afterMetadata = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    expect(afterMetadata.experimentSpecId).toBe(first.experimentSpecId)

    const semanticUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        concurrency: 3,
        expectedLatencyMs: 180,
      },
    })
    expect(semanticUpdate.statusCode).toBe(200)
    const afterSemanticUpdate = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    expect(afterSemanticUpdate.experimentSpecId).not.toBe(first.experimentSpecId)
    expect(afterSemanticUpdate.experimentSpec).toMatchObject({
      lineageId: first.experimentSpec.lineageId,
      version: 2,
      concurrency: 3,
      expectedLatencyMs: 180,
    })

    const revertedUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        concurrency: 2,
        expectedLatencyMs: 120,
      },
    })
    expect(revertedUpdate.statusCode).toBe(200)
    const afterRevert = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    expect(afterRevert.experimentSpecId).toBe(first.experimentSpecId)
    const versions = await database.experimentSpec.findMany({
      where: { lineageId: first.experimentSpec.lineageId },
      orderBy: { version: 'asc' },
      select: { version: true },
    })
    expect(versions.map((spec) => spec.version)).toEqual([1, 2])
  })

  it('pins runs to immutable specs and keeps api keys out of environment snapshots', async () => {
    const { endpointId } = await createGateway('snapshot-gateway', 'sk-never-in-snapshot')
    const taskId = await createTask('snapshot-task', endpointId)
    const database = testApp.stores.database
    const taskBeforeRun = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })

    async function startRun(): Promise<string> {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/task/run/${taskId}`,
      })
      expect(response.statusCode).toBe(200)
      return response.json<{ data: { runId: string } }>().data.runId
    }

    const firstRunId = await startRun()
    await waitForRun(firstRunId)
    const secondRunId = await startRun()
    await waitForRun(secondRunId)
    const [firstRun, secondRun] = await Promise.all([
      database.experimentRun.findUniqueOrThrow({ where: { id: firstRunId } }),
      database.experimentRun.findUniqueOrThrow({ where: { id: secondRunId } }),
    ])
    expect(firstRun.experimentSpecId).toBe(taskBeforeRun.experimentSpecId)
    expect(secondRun.experimentSpecId).toBe(taskBeforeRun.experimentSpecId)
    expect(secondRun.environmentFingerprint).toBe(firstRun.environmentFingerprint)
    expect(firstRun.environmentFingerprint).toBe(digestJson(firstRun.environment))
    const serializedEnvironment = JSON.stringify(firstRun.environment)
    expect(serializedEnvironment).not.toContain('sk-never-in-snapshot')
    expect(serializedEnvironment).not.toContain('apiKey')

    const update = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: { model: 'mimicai-demo-v2' },
    })
    expect(update.statusCode).toBe(200)
    const afterUpdate = await database.experimentRun.findUniqueOrThrow({
      where: { id: firstRunId },
    })
    expect(afterUpdate.experimentSpecId).toBe(taskBeforeRun.experimentSpecId)
  })

  it('clears timing preset snapshots while preserving effective timing values', async () => {
    const { endpointId } = await createGateway('preset-detach-gateway')
    const database = testApp.stores.database
    const preset = await database.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } })
    const taskId = await createTask('preset-detach-task', endpointId, {
      timingProfileId: preset.id,
    })
    const update = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: { timingProfileId: null },
    })
    expect(update.statusCode).toBe(200)
    const task = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    expect(task.experimentSpec).toMatchObject({
      version: 2,
      timingPresetId: null,
      timingPresetName: null,
      expectedLatencyMs: 120,
      expectedGenerationSpeed: 50,
    })
  })

  it('prunes unreferenced specs while preserving versions pinned by historical runs', async () => {
    const { endpointId } = await createGateway('spec-retention-gateway')
    const database = testApp.stores.database
    const taskId = await createTask('spec-retention-task', endpointId)
    const initial = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { experimentSpec: true },
    })
    await database.experimentRun.create({
      data: {
        taskId,
        taskName: initial.name,
        experimentSpecId: initial.experimentSpecId,
        environment: {},
        environmentFingerprint: digestJson({}),
        status: 'Failed',
      },
    })
    await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: { concurrency: 4 },
    })
    expect(await database.experimentSpec.count({
      where: { lineageId: initial.experimentSpec.lineageId },
    })).toBe(2)

    const deleted = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/delete/${taskId}`,
    })
    expect(deleted.statusCode).toBe(200)
    const retained = await database.experimentSpec.findMany({
      where: { lineageId: initial.experimentSpec.lineageId },
      select: { id: true },
    })
    expect(retained.map((spec) => spec.id)).toEqual([initial.experimentSpecId])
    const archivedRun = await database.experimentRun.findFirstOrThrow({
      where: { experimentSpecId: initial.experimentSpecId },
    })
    expect(archivedRun.taskId).toBeNull()

    const disposableTaskId = await createTask('disposable-spec-task', endpointId)
    const disposable = await database.testTask.findUniqueOrThrow({
      where: { id: disposableTaskId },
      include: { experimentSpec: true },
    })
    await testApp.app.inject({
      method: 'POST',
      url: `/test/task/delete/${disposableTaskId}`,
    })
    expect(await database.experimentSpec.count({
      where: { id: disposable.experimentSpecId },
    })).toBe(0)
  })

  it('applies the same immutable versioning rules to monitors', async () => {
    const { endpointId } = await createGateway('monitor-spec-gateway')
    const database = testApp.stores.database
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: 'monitor-spec',
        gatewayEndpointId: endpointId,
        model: 'mimicai-demo',
        baselineRequests: 0,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const first = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { experimentSpec: true },
    })
    expect(first.experimentSpec.version).toBe(1)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { description: 'display metadata only' },
    })
    const afterMetadata = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { experimentSpec: true },
    })
    expect(afterMetadata.experimentSpecId).toBe(first.experimentSpecId)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { model: 'mimicai-demo-v2' },
    })
    const afterModel = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { experimentSpec: true },
    })
    expect(afterModel.experimentSpec).toMatchObject({
      lineageId: first.experimentSpec.lineageId,
      version: 2,
      model: 'mimicai-demo-v2',
    })

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { model: 'mimicai-demo' },
    })
    const afterRevert = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { experimentSpec: true },
    })
    expect(afterRevert.experimentSpecId).toBe(first.experimentSpecId)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/delete/${monitorId}`,
    })
    expect(await database.experimentSpec.count({
      where: { lineageId: first.experimentSpec.lineageId },
    })).toBe(0)
  })
})
