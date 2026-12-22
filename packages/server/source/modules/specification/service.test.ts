import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

interface GatewayCreateResponse {
  readonly data: {
    readonly id: string
    readonly endpoints: Array<{
      readonly id: string
      readonly protocol: string
    }>
  }
}

describe('immutable test specifications', () => {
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

  async function createGateway(name: string, apiKey = 'sk-test-secret'): Promise<{ gatewayId: string; endpointId: string }> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name,
        apiKey,
        mimicaiBaseUrl: 'http://127.0.0.1:9',
        endpoints: [{ protocol: 'openai-chat-completions', baseUrl: 'http://127.0.0.1:9' }],
      },
    })
    expect(response.statusCode).toBe(200)
    const gateway = response.json<GatewayCreateResponse>().data
    const endpoint = gateway.endpoints.find((item) => item.protocol === 'openai-chat-completions')
    if (endpoint === undefined) throw new Error('openai-chat-completions endpoint missing')
    return { gatewayId: gateway.id, endpointId: endpoint.id }
  }

  interface CreateTaskOverrides {
      requestDatasetRevisionId?: string | null
      responseSource?: 'generated' | 'sample'
      responseSampleId?: string | null
      requestConfiguration?: Record<string, unknown>
      executionConfiguration?: Record<string, unknown>
      measurementConfiguration?: Record<string, unknown>
  }

  async function createTask(name: string, endpointId: string, overrides: CreateTaskOverrides = {}): Promise<string> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name,
        testSpecification: {
          gatewayEndpointId: endpointId,
          ...(overrides.requestDatasetRevisionId === undefined
            ? {}
            : { requestDatasetRevisionId: overrides.requestDatasetRevisionId }),
          ...(overrides.responseSource === undefined
            ? {}
            : { responseSource: overrides.responseSource }),
          ...(overrides.responseSampleId === undefined
            ? {}
            : { responseSampleId: overrides.responseSampleId }),
          requestConfiguration: {
            model: 'mimicai-demo',
            ...overrides.requestConfiguration,
          },
          executionConfiguration: {
            concurrency: 2,
            requestsPerStage: 3,
            ...overrides.executionConfiguration,
          },
          measurementConfiguration: {
            startupComparisonGroupCount: 0,
            expectedLatencyMilliseconds: 120,
            expectedGenerationSpeed: 50,
            ...overrides.measurementConfiguration,
          },
        },
      },
    })
    expect(response.statusCode).toBe(200)
    return response.json<{ data: { id: string } }>().data.id
  }

  async function waitForRun(executionId: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const run = await testApp.stores.database.testExecution.findUniqueOrThrow({
        where: { id: executionId },
        select: { status: true },
      })
      if (run.status !== 'Pending' && run.status !== 'Running') return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`run ${executionId} did not settle`)
  }

  async function importDataset(datasetName: string, protocol: 'openai-chat-completions' | 'anthropic-messages', responseBody: Record<string, unknown>): Promise<string> {
    const request = protocol === 'anthropic-messages'
      ? {
          method: 'POST',
          path: '/v1/messages',
          body: {
            model: 'sample-model',
            max_tokens: 16,
            messages: [{ role: 'user', content: 'ping' }],
          },
        }
      : {
          method: 'POST',
          path: '/v1/chat/completions',
          body: {
            model: 'sample-model',
            messages: [{ role: 'user', content: 'ping' }],
          },
        }
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        datasetName,
        protocol,
        replace: true,
        entries: [{
          request,
          response: { status: 200, body: responseBody },
          usage: { inputUnits: 1, outputUnits: 1, totalUnits: 2 },
        }],
      },
    })
    expect(imported.statusCode).toBe(200)
    return imported.json<{ data: { id: string } }>().data.id
  }

  async function responseSampleIdOf(datasetName: string): Promise<string> {
    const listed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/response-sample/list',
      payload: {},
    })
    expect(listed.statusCode).toBe(200)
    const sample = listed.json<{
      data: { list: Array<{ id: string; datasetName: string }> }
    }>().data.list.find((item) => item.datasetName === datasetName)
    if (sample === undefined) throw new Error(`response sample missing for ${datasetName}`)
    return sample.id
  }

  it('versions task test specifications only for semantic changes and reuses prior versions', async () => {
    const { endpointId } = await createGateway('test-version-gateway')
    const taskId = await createTask('test-version-task', endpointId)
    const database = testApp.stores.database
    const first = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    expect(first.testSpecification).toMatchObject({
      version: 1,
      requestConfiguration: {
        model: 'mimicai-demo',
      },
      executionConfiguration: {
        concurrency: 2,
        connectionMode: 'fresh-connection',
      },
    })

    const metadataUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        name: 'renamed-test-task',
        description: 'metadata and scheduling do not change the test',
        mode: 'cron',
        cronExpression: '0 0 * * *',
        enabled: false,
      },
    })
    expect(metadataUpdate.statusCode).toBe(200)
    const afterMetadata = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    expect(afterMetadata.testSpecificationId).toBe(first.testSpecificationId)

    const semanticUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        testSpecification: {
          executionConfiguration: { concurrency: 3 },
          measurementConfiguration: { expectedLatencyMilliseconds: 180 },
        },
      },
    })
    expect(semanticUpdate.statusCode).toBe(200)
    const afterSemanticUpdate = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    expect(afterSemanticUpdate.testSpecificationId).not.toBe(first.testSpecificationId)
    expect(afterSemanticUpdate.testSpecification).toMatchObject({
      lineageId: first.testSpecification.lineageId,
      version: 2,
      executionConfiguration: {
        concurrency: 3,
      },
      measurementConfiguration: {
        expectedLatencyMilliseconds: 180,
      },
    })

    const revertedUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        testSpecification: {
          executionConfiguration: { concurrency: 2 },
          measurementConfiguration: { expectedLatencyMilliseconds: 120 },
        },
      },
    })
    expect(revertedUpdate.statusCode).toBe(200)
    const afterRevert = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    expect(afterRevert.testSpecificationId).toBe(first.testSpecificationId)
    const versions = await database.testSpecification.findMany({
      where: { lineageId: first.testSpecification.lineageId },
      orderBy: { version: 'asc' },
      select: { version: true },
    })
    expect(versions.map((item) => item.version)).toEqual([1, 2])
  })

  it('pins runs to immutable test specifications and keeps api keys out of environment snapshots', async () => {
    const { endpointId } = await createGateway('snapshot-gateway', 'sk-never-in-snapshot')
    const taskId = await createTask('snapshot-task', endpointId)
    const database = testApp.stores.database
    const taskBeforeRun = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })

    async function startRun(): Promise<string> {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/task/execute/${taskId}`,
      })
      expect(response.statusCode).toBe(200)
      return response.json<{ data: { executionId: string } }>().data.executionId
    }

    const firstRunId = await startRun()
    await waitForRun(firstRunId)
    const secondRunId = await startRun()
    await waitForRun(secondRunId)
    const [firstRun, secondRun] = await Promise.all([
      database.testExecution.findUniqueOrThrow({ where: { id: firstRunId } }),
      database.testExecution.findUniqueOrThrow({ where: { id: secondRunId } }),
    ])
    expect(firstRun.testSpecificationId).toBe(taskBeforeRun.testSpecificationId)
    expect(secondRun.testSpecificationId).toBe(taskBeforeRun.testSpecificationId)
    expect(secondRun.environmentFingerprint).toBe(firstRun.environmentFingerprint)
    expect(firstRun.environmentFingerprint).toBe(digestJson(firstRun.environment))
    const serializedEnvironment = JSON.stringify(firstRun.environment)
    expect(serializedEnvironment).not.toContain('sk-never-in-snapshot')
    expect(serializedEnvironment).not.toContain('apiKey')

    const update = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        testSpecification: {
          requestConfiguration: { model: 'mimicai-demo-v2' },
        },
      },
    })
    expect(update.statusCode).toBe(200)
    const afterUpdate = await database.testExecution.findUniqueOrThrow({
      where: { id: firstRunId },
    })
    expect(afterUpdate.testSpecificationId).toBe(taskBeforeRun.testSpecificationId)
  })

  it('clears timing preset snapshots while preserving effective timing values', async () => {
    const { endpointId } = await createGateway('preset-detach-gateway')
    const database = testApp.stores.database
    const preset = await database.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } })
    const taskId = await createTask('preset-detach-task', endpointId, {
      measurementConfiguration: { timingPresetId: preset.id },
    })
    const update = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        testSpecification: {
          measurementConfiguration: { timingPresetId: null },
        },
      },
    })
    expect(update.statusCode).toBe(200)
    const task = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    expect(task.testSpecification).toMatchObject({
      version: 2,
      measurementConfiguration: {
        timingPresetId: null,
        timingPresetName: null,
        expectedLatencyMilliseconds: 120,
        expectedGenerationSpeed: 50,
      },
    })
  })

  it('prunes unreferenced test specifications while preserving versions pinned by historical runs', async () => {
    const { gatewayId, endpointId } = await createGateway('test-specification-retention-gateway')
    const database = testApp.stores.database
    const taskId = await createTask('test-specification-retention-task', endpointId)
    const initial = await database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: { testSpecification: true },
    })
    const environment = {
      gatewayId,
      gatewayName: 'test-specification-retention-gateway',
      gatewayEndpointId: endpointId,
      gatewayBaseUrl: 'http://127.0.0.1:9',
      mimicaiBaseUrl: 'http://127.0.0.1:8451',
      requestProtocol: 'openai-chat-completions',
      requestDatasetRevisionId: null,
      requestDatasetName: null,
      responseSource: 'generated',
      responseSampleId: null,
    }
    await database.testExecution.create({
      data: {
        taskId,
        taskName: initial.name,
        testSpecificationId: initial.testSpecificationId,
        environment,
        environmentFingerprint: digestJson(environment),
        status: 'Failed',
      },
    })
    await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${taskId}`,
      payload: {
        testSpecification: {
          executionConfiguration: { concurrency: 4 },
        },
      },
    })
    expect(await database.testSpecification.count({
      where: { lineageId: initial.testSpecification.lineageId },
    })).toBe(2)

    const deleted = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/delete/${taskId}`,
    })
    expect(deleted.statusCode).toBe(200)
    const retained = await database.testSpecification.findMany({
      where: { lineageId: initial.testSpecification.lineageId },
      select: { id: true },
    })
    expect(retained.map((item) => item.id)).toEqual([initial.testSpecificationId])
    const archivedRun = await database.testExecution.findFirstOrThrow({
      where: { testSpecificationId: initial.testSpecificationId },
    })
    expect(archivedRun.taskId).toBeNull()

    const disposableTaskId = await createTask('disposable-test-specification-task', endpointId)
    const disposable = await database.testTask.findUniqueOrThrow({
      where: { id: disposableTaskId },
      include: { testSpecification: true },
    })
    await testApp.app.inject({
      method: 'POST',
      url: `/test/task/delete/${disposableTaskId}`,
    })
    expect(await database.testSpecification.count({
      where: { id: disposable.testSpecificationId },
    })).toBe(0)
  })

  it('applies the same immutable versioning rules to monitors', async () => {
    const { endpointId } = await createGateway('monitor-test-specification-gateway')
    const database = testApp.stores.database
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: 'monitor-test-specification',
        testSpecification: {
          gatewayEndpointId: endpointId,
          requestConfiguration: { model: 'mimicai-demo' },
          measurementConfiguration: { startupComparisonGroupCount: 0 },
        },
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const first = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { testSpecification: true },
    })
    expect(first.testSpecification.version).toBe(1)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { description: 'display metadata only' },
    })
    const afterMetadata = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { testSpecification: true },
    })
    expect(afterMetadata.testSpecificationId).toBe(first.testSpecificationId)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: {
        testSpecification: {
          requestConfiguration: { model: 'mimicai-demo-v2' },
        },
      },
    })
    const afterModel = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { testSpecification: true },
    })
    expect(afterModel.testSpecification).toMatchObject({
      lineageId: first.testSpecification.lineageId,
      version: 2,
      requestConfiguration: {
        model: 'mimicai-demo-v2',
      },
    })

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: {
        testSpecification: {
          requestConfiguration: { model: 'mimicai-demo' },
        },
      },
    })
    const afterRevert = await database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      include: { testSpecification: true },
    })
    expect(afterRevert.testSpecificationId).toBe(first.testSpecificationId)

    await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/delete/${monitorId}`,
    })
    expect(await database.testSpecification.count({
      where: { lineageId: first.testSpecification.lineageId },
    })).toBe(0)
  })

  it('keeps the request dataset protocol bound to the client while response samples remain independent', async () => {
    const { endpointId } = await createGateway('protocol-conversion-gateway')
    const requestRevisionId = await importDataset(
      'request-chat-dataset',
      'openai-chat-completions',
      {
        id: 'chatcmpl-unused',
        object: 'chat.completion',
        created: 1,
        model: 'sample-model',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'unused' },
          finish_reason: 'stop',
        }],
      },
    )
    await importDataset(
      'response-anthropic-sample',
      'anthropic-messages',
      {
        id: 'msg_sample',
        type: 'message',
        role: 'assistant',
        model: 'sample-model',
        content: [{ type: 'text', text: 'converted response' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    )
    const responseSampleId = await responseSampleIdOf('response-anthropic-sample')

    const taskId = await createTask('converted-response-task', endpointId, {
      requestDatasetRevisionId: requestRevisionId,
      responseSource: 'sample',
      responseSampleId,
    })
    const stored = await testApp.stores.database.testTask.findUniqueOrThrow({
      where: { id: taskId },
      include: {
        testSpecification: {
          include: {
            requestDatasetRevision: true,
            responseSample: {
              include: {
                entry: {
                  include: {
                    revision: true,
                  },
                },
              },
            },
          },
        },
      },
    })
    expect(stored.testSpecification.requestDatasetRevision?.protocol)
      .toBe('openai-chat-completions')
    expect(stored.testSpecification.responseSource).toBe('sample')
    expect(stored.testSpecification.responseSample?.entry.revision.protocol)
      .toBe('anthropic-messages')

    const protocolMismatch = await importDataset(
      'request-anthropic-dataset',
      'anthropic-messages',
      {
        id: 'msg_unused',
        type: 'message',
        role: 'assistant',
        model: 'sample-model',
        content: [{ type: 'text', text: 'unused' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    )
    const rejected = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'request-protocol-mismatch',
        testSpecification: {
          gatewayEndpointId: endpointId,
          requestDatasetRevisionId: protocolMismatch,
          requestConfiguration: { model: 'sample-model' },
        },
      },
    })
    expect(rejected.statusCode).toBe(400)
    expect(rejected.body).toContain('PROTOCOL_DATASET_REVISION_MISMATCH')
  })

  it('rejects a response sample whose body does not match its declared protocol', async () => {
    const { endpointId } = await createGateway('invalid-response-sample-gateway')
    await importDataset(
      'invalid-anthropic-response',
      'anthropic-messages',
      {
        id: 'chatcmpl_wrong_protocol',
        object: 'chat.completion',
        created: 1,
        model: 'sample-model',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'wrong protocol' },
          finish_reason: 'stop',
        }],
      },
    )
    const responseSampleId = await responseSampleIdOf('invalid-anthropic-response')
    const rejected = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'invalid-response-sample-task',
        testSpecification: {
          gatewayEndpointId: endpointId,
          responseSource: 'sample',
          responseSampleId,
          requestConfiguration: { model: 'sample-model' },
        },
      },
    })

    expect(rejected.statusCode).toBe(400)
    expect(rejected.body).toContain('RESPONSE_SAMPLE_PROTOCOL_INVALID')
  })
})
