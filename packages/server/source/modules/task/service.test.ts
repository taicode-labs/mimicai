import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import {
  inferProtocolFromPath,
  inspectProtocolRequest,
  requireProtocolAdapter,
} from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

interface CapturedRequest {
  readonly method: string
  readonly url: string
  readonly emptyTask: boolean
  readonly authorization: string | undefined
  readonly body: Record<string, unknown>
}

interface TestExecutionDetailResponse {
  data: {
    status: string
    summary: {
      total: number
      success: number
      attribution: {
        comparisons: {
          total: number
          complete: number
        }
        probes: {
          gatewayTotal: number
          gatewaySuccessful: number
          gatewayFailed: number
          mimicaiTotal: number
          mimicaiSuccessful: number
          mimicaiFailed: number
        }
        mimicaiServiceLatency: {
          sampleSize: number
        }
        gatewayLatency: {
          sampleSize: number
        }
        units: Array<{
          context: {
            concurrency: number | null
          } | null
          result: {
            validity: 'valid' | 'degraded' | 'invalid'
            validityReasons: Array<{ code: string }>
            counts: {
              formalTotal: number
              formalUsable: number
              comparisonComplete: number
              gatewayProbeTotal: number
              gatewayProbeSuccessful: number
              mimicaiProbeTotal: number
              mimicaiProbeSuccessful: number
            }
          }
        }>
      }
      turbo: {
        enabled: boolean
        maxStableConcurrency: number | null
        peakThroughputSpeed: number | null
        stopReason: 'request_failure' | 'throughput_drop' | 'concurrency_limit' | null
        stages: Array<{
          concurrency: number
          total: number
          success: number
          failed: number
          complete: boolean
          throughputSpeedAverage: number | null
          throughputSpeedP50: number | null
        }>
      } | null
    }
    requestCount: number
    probeRequestCount: number
    formalRequestCount: number
    requests: Array<{
      phase: 'probe' | 'formal'
      sequence: number
      statusCode: number | null
      succeeded: boolean
      requestProtocol: string | null
      model: string | null
      streaming: boolean
      probeEndpoint: 'gateway' | 'mimicai' | null
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      attribution: {
        gatewayLatencyMilliseconds: number | null
        gatewayDurationMilliseconds: number | null
        validity: 'valid' | 'degraded' | 'invalid'
      } | null
      inputUnits: number | null
      outputUnits: number | null
      generationSpeed: number | null
      throughputSpeed: number | null
      concurrency: number | null
      errorCode: string | null
      details: Record<string, unknown> | null
    }>
  }
}

interface TaskSpecificationOptions {
  model?: string
  prompt?: string
  concurrency?: number
  turbo?: boolean
  requestsPerStage?: number
  timeoutMilliseconds?: number
  expectedLatencyMilliseconds?: number
  expectedLatencyJitter?: number
  expectedGenerationSpeed?: number
  expectedGenerationSpeedJitter?: number
  startupComparisonGroupCount?: number
}

function taskCreatePayload(name: string, gatewayEndpointId: string, options: TaskSpecificationOptions = {}): Record<string, unknown> {
  return {
    name,
    testSpecification: {
      gatewayEndpointId,
      requestConfiguration: {
        model: options.model ?? 'mimicai-test',
        ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
      },
      executionConfiguration: {
        ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
        ...(options.turbo === undefined ? {} : { turbo: options.turbo }),
        ...(options.requestsPerStage === undefined
          ? {}
          : { requestsPerStage: options.requestsPerStage }),
        ...(options.timeoutMilliseconds === undefined
          ? {}
          : { timeoutMilliseconds: options.timeoutMilliseconds }),
      },
      measurementConfiguration: {
        ...(options.expectedLatencyMilliseconds === undefined
          ? {}
          : { expectedLatencyMilliseconds: options.expectedLatencyMilliseconds }),
        ...(options.expectedLatencyJitter === undefined
          ? {}
          : { expectedLatencyJitter: options.expectedLatencyJitter }),
        ...(options.expectedGenerationSpeed === undefined
          ? {}
          : { expectedGenerationSpeed: options.expectedGenerationSpeed }),
        ...(options.expectedGenerationSpeedJitter === undefined
          ? {}
          : { expectedGenerationSpeedJitter: options.expectedGenerationSpeedJitter }),
        ...(options.startupComparisonGroupCount === undefined
          ? {}
          : { startupComparisonGroupCount: options.startupComparisonGroupCount }),
      },
    },
  }
}

function generationDelayMilliseconds(sequence: number): number {
  if (sequence >= 16) return 240
  if (sequence >= 8) return 60
  return 120
}

function startTargetServer(upstreamUrl: string): Promise<{
  url: string
  requests: CapturedRequest[]
  close: () => Promise<void>
}> {
  function withoutMimicaiHeaders(headers: Headers): Record<string, string> {
    return Object.fromEntries(
      [...headers.entries()].filter(([key]) => !key.toLowerCase().startsWith('x-mimicai-')),
    )
  }

  async function forwardToUpstream(request: IncomingMessage, rawBody: Buffer): Promise<Response> {
    const headers = new Headers()
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      if (['host', 'connection', 'content-length'].includes(key)) continue
      if (key.toLowerCase().startsWith('x-mimicai-')) continue
      headers.set(key, Array.isArray(value) ? value.join(',') : value)
    }
    return fetch(`${upstreamUrl}${request.url}`, {
      method: request.method,
      headers,
      body: new Uint8Array(rawBody),
    })
  }

  const requests: CapturedRequest[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const rawBody = Buffer.concat(chunks)
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>
    } catch {
      body = {}
    }
    const path = (request.url ?? '').split('?')[0]!
    const protocol = inferProtocolFromPath(path)
    const requestControl = protocol === null
      ? null
      : requireProtocolAdapter(protocol.id).inspectRequestControl({
          path,
          body,
          headers: request.headers,
        })
    const semanticRequest = protocol === null
      ? null
      : requireProtocolAdapter(protocol.id).stripRequestControl({
          path,
          body,
          headers: request.headers,
        })
    const emptyTask = requestControl?.state === 'resolved'
      && protocol !== null
      && semanticRequest !== null
      && inspectProtocolRequest(protocol.id, semanticRequest).lastUserText === 'ping'
    requests.push({
      method: request.method ?? '',
      url: request.url ?? '',
      emptyTask,
      authorization: request.headers.authorization,
      body,
    })

    if (emptyTask) {
      const upstream = await forwardToUpstream(request, rawBody)
      response.writeHead(upstream.status, withoutMimicaiHeaders(upstream.headers))
      response.end(Buffer.from(await upstream.arrayBuffer()))
      return
    }

    const upstream = await forwardToUpstream(request, rawBody)
    if (!upstream.ok) {
      response.writeHead(upstream.status, withoutMimicaiHeaders(upstream.headers))
      response.end(Buffer.from(await upstream.arrayBuffer()))
      return
    }
    await upstream.body?.cancel().catch(() => {})

    const formalSequence = requests.filter((captured) => !captured.emptyTask).length - 1
    const generationDelay = generationDelayMilliseconds(formalSequence)
    setTimeout(() => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
      })
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' }, finish_reason: null }],
      })}\n\n`)
      setTimeout(() => {
        response.write(`data: ${JSON.stringify({
          id: 'chatcmpl-target',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`)
        response.write(`data: ${JSON.stringify({
          id: 'chatcmpl-target',
          object: 'chat.completion.chunk',
          choices: [],
          usage: { prompt_tokens: 2, completion_tokens: 8, total_tokens: 10 },
        })}\n\n`)
        response.end('data: [DONE]\n\n')
      }, generationDelay)
    }, 160)
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

describe('test task comparison groups and gateway latency attribution', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let upstreamUrl = ''
  let target: Awaited<ReturnType<typeof startTargetServer>>
  let gatewayEndpointId = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    upstreamUrl = `http://127.0.0.1:${address.port}`
    target = await startTargetServer(upstreamUrl)
  })

  beforeEach(async () => {
    await testApp.reset()
    target.requests.length = 0
    const gateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name: 'comparison-target',
        apiKey: 'sk-comparison-gateway',
        mimicaiBaseUrl: upstreamUrl,
        endpoints: [{ protocol: 'openai-chat-completions', baseUrl: target.url }],
      },
    })
    expect(gateway.statusCode).toBe(200)
    gatewayEndpointId = gateway.json<{
      data: { endpoints: Array<{ id: string; protocol: string }> }
    }>().data.endpoints.find((endpoint) => endpoint.protocol === 'openai-chat-completions')!.id
  })

  afterAll(async () => {
    await target.close()
    await testApp.app.close()
  })

  it('rejects removed protocol configuration fields instead of silently ignoring them', async () => {
    for (const removed of [
      { path: '/v1/chat/completions' },
      { protocolConfig: { temperature: 0.2 } },
    ]) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: '/test/task/create',
        payload: {
          ...taskCreatePayload(
            `removed-task-field-${Object.keys(removed)[0]}`,
            gatewayEndpointId,
            {
              expectedLatencyMilliseconds: 40,
              expectedGenerationSpeed: 40,
            },
          ),
          ...removed,
        },
      })
      expect(response.statusCode).toBe(400)
    }
  })

  it('rejects blank names, invalid cron expressions, and duplicate task names', async () => {
    const blankName = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: taskCreatePayload('   ', gatewayEndpointId),
    })
    expect(blankName.statusCode).toBe(400)

    const invalidCron = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('invalid-cron', gatewayEndpointId),
        mode: 'cron',
        cronExpression: 'not cron',
        enabled: false,
      },
    })
    expect(invalidCron.statusCode).toBe(400)
    expect(invalidCron.body).toContain('INVALID_CRON')

    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: taskCreatePayload('  unique-task  ', gatewayEndpointId, {
        model: '  mimicai-test  ',
      }),
    })
    expect(created.statusCode).toBe(200)
    const first = created.json<{
      data: {
        id: string
        name: string
        testSpecification: { requestConfiguration: { model: string } }
      }
    }>().data
    expect(first).toMatchObject({
      name: 'unique-task',
      testSpecification: {
        requestConfiguration: { model: 'mimicai-test' },
      },
    })

    const duplicate = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: taskCreatePayload('unique-task', gatewayEndpointId),
    })
    expect(duplicate.statusCode).toBe(400)
    expect(duplicate.body).toContain('TEST_TASK_NAME_EXISTS')

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: taskCreatePayload('second-task', gatewayEndpointId),
    })
    expect(second.statusCode).toBe(200)
    const secondId = second.json<{ data: { id: string } }>().data.id

    const duplicateUpdate = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/update/${secondId}`,
      payload: {
        name: 'unique-task',
      },
    })
    expect(duplicateUpdate.statusCode).toBe(400)
    expect(duplicateUpdate.body).toContain('TEST_TASK_NAME_EXISTS')
  })

  it('allows only one active run when the same task is triggered concurrently', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: taskCreatePayload('concurrent-launch', gatewayEndpointId, {
        expectedLatencyMilliseconds: 20,
        expectedGenerationSpeed: 100,
        concurrency: 1,
        requestsPerStage: 1,
        startupComparisonGroupCount: 0,
      }),
    })
    expect(created.statusCode).toBe(200)
    const taskId = created.json<{ data: { id: string } }>().data.id

    const responses = await Promise.all([
      testApp.app.inject({
        method: 'POST',
        url: `/test/task/execute/${taskId}`,
      }),
      testApp.app.inject({
        method: 'POST',
        url: `/test/task/execute/${taskId}`,
      }),
    ])
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 400])
    expect(responses.find((response) => response.statusCode === 400)?.body)
      .toContain('TEST_TASK_BUSY')

    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const active = await testApp.stores.database.testExecution.count({
        where: {
          taskId,
          status: { in: ['Pending', 'Running'] },
        },
      })
      if (active === 0) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(await testApp.stores.database.testExecution.count({
      where: {
        taskId,
        status: { in: ['Pending', 'Running'] },
      },
    })).toBe(0)
  })

  it('persists every request, exposes live progress, and records immutable plan facts', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('comparison-check', gatewayEndpointId, {
          prompt: 'x'.repeat(16_000),
          expectedLatencyMilliseconds: 40,
          expectedLatencyJitter: 0.1,
          expectedGenerationSpeed: 40,
          expectedGenerationSpeedJitter: 0.2,
          concurrency: 1,
          requestsPerStage: 4,
          startupComparisonGroupCount: 3,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{
      data: {
        id: string
        testSpecification: {
          measurementConfiguration: { startupComparisonGroupCount: number }
        }
      }
    }>().data
    expect(task.testSpecification.measurementConfiguration.startupComparisonGroupCount).toBe(3)

    const run = await testApp.app.inject({ method: 'POST', url: `/test/task/execute/${task.id}` })
    const executionId = run.json<{ data: { executionId: string } }>().data.executionId

    let detail: TestExecutionDetailResponse | null = null
    let sawLiveFormalProgress = false
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      const response = await testApp.app.inject({ method: 'POST', url: `/test/execution/get/${executionId}` })
      const current = response.json<TestExecutionDetailResponse>()
      detail = current
      if (
        current.data.status === 'Running'
        && current.data.formalRequestCount > 0
        && current.data.formalRequestCount < 4
        && current.data.summary.total === current.data.formalRequestCount
      ) {
        sawLiveFormalProgress = true
      }
      if (current.data.status !== 'Pending' && current.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(detail).not.toBeNull()
    if (detail === null) throw new Error('run detail missing')
    expect(detail.data.status, 'run did not reach a terminal state before polling timed out').toBe('Success')
    expect(sawLiveFormalProgress, 'formal progress was never visible while the run was active').toBe(true)
    expect(detail.data.probeRequestCount).toBe(14)
    expect(detail.data.formalRequestCount).toBe(4)
    expect(detail.data.requestCount).toBe(18)
    expect(detail.data.summary.total).toBe(4)
    expect(detail.data.summary.success).toBe(4)

    const probeRequests = detail.data.requests.filter((request) => request.phase === 'probe')
    const formal = detail.data.requests.filter((request) => request.phase === 'formal')
    expect(probeRequests).toHaveLength(14)
    expect(formal).toHaveLength(4)
    expect(new Set(probeRequests.map((request) => request.probeEndpoint))).toEqual(
      new Set(['gateway', 'mimicai']),
    )
    expect(probeRequests.map((request) => request.sequence)).toEqual(
      Array.from({ length: 14 }, (_, sequence) => sequence),
    )
    expect(probeRequests.every((request) => (
      request.succeeded
      && request.statusCode === 200
      && request.requestProtocol === 'openai-chat-completions'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.totalDurationMilliseconds > 0
    ))).toBe(true)
    expect(formal.every((request) => (
      request.succeeded
      && request.requestProtocol === 'openai-chat-completions'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.attribution !== null
      && request.attribution.validity === 'valid'
      && request.attribution.gatewayLatencyMilliseconds !== null
      && request.attribution.gatewayDurationMilliseconds !== null
      && request.inputUnits === 2
      && request.outputUnits === 8
      && request.concurrency === 1
    ))).toBe(true)
    for (const request of formal) {
      expect(request.generationSpeed).toBeCloseTo(
        (request.outputUnits ?? 0)
          / ((request.totalDurationMilliseconds - request.latencyMilliseconds!) / 1000),
        10,
      )
      expect(request.throughputSpeed).toBe(
        ((request.inputUnits ?? 0) + (request.outputUnits ?? 0))
          / (request.totalDurationMilliseconds / 1000),
      )
      expect(request.totalDurationMilliseconds).toBeCloseTo(request.details?.totalDurationMilliseconds as number, 10)
      expect(request.details).toMatchObject({
        latencySource: 'first_content',
        planAssociationValid: true,
        plan: {
          streaming: true,
          associationValid: true,
          timing: {
            outputUnits: 8,
          },
        },
      })
    }

    expect(detail.data.summary?.attribution.units).toHaveLength(1)
    expect(detail.data.summary?.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      counts: {
        formalTotal: 4,
        formalUsable: 4,
        comparisonComplete: 4,
        gatewayProbeTotal: 4,
        gatewayProbeSuccessful: 4,
        mimicaiProbeTotal: 4,
        mimicaiProbeSuccessful: 4,
      },
    })
    const listed = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/list',
      payload: {},
    })
    expect(listed.statusCode).toBe(200)
    const listedTask = listed.json<{
      data: {
        list: Array<{
          id: string
          lastExecution: {
            executionId: string
            status: string
            requestCount: number
            formalRequestCount: number
            probeRequestCount: number
            conclusion: {
              validity: string
              formal: { total: number }
            }
            turbo: unknown
          } | null
        }>
      }
    }>().data.list.find((item) => item.id === task.id)
    expect(listedTask?.lastExecution).toMatchObject({
      executionId,
      status: 'Success',
      requestCount: 18,
      formalRequestCount: 4,
      probeRequestCount: 14,
      conclusion: {
        validity: 'valid',
        formal: {
          total: 4,
        },
      },
      turbo: null,
    })
    expect(listedTask).not.toHaveProperty('lastExecutionTime')
    expect(listedTask).not.toHaveProperty('lastExecutionStatus')
    for (const request of formal) {
      expect(request.attribution).toMatchObject({
        validity: 'valid',
      })
      expect(request.attribution?.gatewayLatencyMilliseconds).not.toBeNull()
      expect(request.details?.comparisonGroupId).toBeTypeOf('string')
    }

    const groups = await testApp.stores.database.comparisonGroup.findMany({
      where: { executionId },
      include: { observations: { select: { phase: true, probeEndpoint: true } } },
    })
    const startupGroups = groups.filter((group) => group.purpose === 'Startup')
    const measurementGroups = groups.filter((group) => group.purpose === 'Measurement')
    expect(startupGroups).toHaveLength(3)
    expect(startupGroups.every((group) => (
      group.observations.length === 2
      && group.observations.every((observation) => observation.phase === 'Probe')
      && new Set(group.observations.map((observation) => observation.probeEndpoint)).size === 2
    ))).toBe(true)
    expect(measurementGroups).toHaveLength(4)
    expect(measurementGroups.every((group) => (
      group.observations.length === 3
      && group.observations.filter((observation) => observation.phase === 'Formal').length === 1
      && group.observations.filter((observation) => observation.phase === 'Probe').length === 2
    ))).toBe(true)
    expect(probeRequests.every((request) => (
      typeof request.details?.comparisonGroupId === 'string'
      && typeof request.details?.contextDigest === 'string'
      && request.details?.probeValidationIssues !== undefined
    ))).toBe(true)

    const emptyTaskRequests = target.requests.filter((request) => request.emptyTask)
    const nonEmptyTaskRequests = target.requests.filter((request) => !request.emptyTask)
    expect(emptyTaskRequests).toHaveLength(7)
    expect(emptyTaskRequests.every((request) => (
      request.method === 'POST'
      && request.url === '/v1/chat/completions'
      && request.authorization === 'Bearer sk-comparison-gateway'
      && request.body.model === 'mimicai-test'
      && request.body.stream === true
    ))).toBe(true)
    expect(nonEmptyTaskRequests).toHaveLength(4)
  }, 15_000)

  it('runs a shared pre-batch probe for each formal batch', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('concurrent-comparison-groups', gatewayEndpointId, {
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 40,
          concurrency: 2,
          requestsPerStage: 4,
          startupComparisonGroupCount: 2,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const taskId = created.json<{ data: { id: string } }>().data.id

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/execute/${taskId}`,
    })
    const executionId = run.json<{ data: { executionId: string } }>().data.executionId

    let detail: TestExecutionDetailResponse | null = null
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      detail = (await testApp.app.inject({
        method: 'POST',
        url: `/test/execution/get/${executionId}`,
      })).json<TestExecutionDetailResponse>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(detail?.data.status).toBe('Success')
    expect(detail?.data.probeRequestCount).toBe(8)
    expect(detail?.data.formalRequestCount).toBe(4)
    expect(detail?.data.requestCount).toBe(12)
    expect(target.requests.filter((request) => request.emptyTask)).toHaveLength(4)
    expect(target.requests.filter((request) => !request.emptyTask)).toHaveLength(4)

    const groups = await testApp.stores.database.comparisonGroup.findMany({
      where: { executionId },
      include: {
        observations: {
          select: {
            phase: true,
            probeEndpoint: true,
          },
        },
      },
    })
    const startupGroups = groups.filter((group) => group.purpose === 'Startup')
    const measurementGroups = groups.filter((group) => group.purpose === 'Measurement')
    expect(startupGroups).toHaveLength(2)
    expect(startupGroups.every((group) => group.observations.length === 2)).toBe(true)
    expect(measurementGroups).toHaveLength(2)
    expect(measurementGroups.every((group) => (
      group.observations.length === 4
      && group.observations.filter((observation) => observation.phase === 'Formal').length === 2
      && group.observations.filter((observation) => observation.phase === 'Probe').length === 2
      && new Set(group.observations
        .filter((observation) => observation.phase === 'Probe')
        .map((observation) => observation.probeEndpoint)).size === 2
    ))).toBe(true)
    expect(detail?.data.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      counts: {
        formalTotal: 4,
        formalUsable: 4,
        comparisonTotal: 4,
        comparisonComplete: 4,
        gatewayProbeTotal: 2,
        gatewayProbeSuccessful: 2,
        mimicaiProbeTotal: 2,
        mimicaiProbeSuccessful: 2,
      },
    })
    expect(detail?.data.summary.attribution.comparisons).toEqual({ total: 4, complete: 4 })
    expect(detail?.data.summary.attribution.probes).toEqual({
      gatewayTotal: 2,
      gatewaySuccessful: 2,
      gatewayFailed: 0,
      mimicaiTotal: 2,
      mimicaiSuccessful: 2,
      mimicaiFailed: 0,
    })
    expect(detail?.data.summary.attribution.mimicaiServiceLatency.sampleSize).toBe(2)
    expect(detail?.data.summary.attribution.gatewayLatency.sampleSize).toBe(4)
  }, 15_000)

  it('keeps measurement attribution valid after 100 startup comparison groups', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('recommended-startup-comparison', gatewayEndpointId, {
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 40,
          concurrency: 1,
          requestsPerStage: 3,
          startupComparisonGroupCount: 100,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const taskId = created.json<{ data: { id: string } }>().data.id

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/execute/${taskId}`,
    })
    const executionId = run.json<{ data: { executionId: string } }>().data.executionId

    let detail: TestExecutionDetailResponse | null = null
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      detail = (await testApp.app.inject({
        method: 'POST',
        url: `/test/execution/get/${executionId}`,
      })).json<TestExecutionDetailResponse>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(detail?.data.status).toBe('Success')
    expect(detail?.data.probeRequestCount).toBe(206)
    expect(detail?.data.formalRequestCount).toBe(3)
    expect(detail?.data.requestCount).toBe(209)
    expect(target.requests.filter((request) => request.emptyTask)).toHaveLength(103)
    expect(target.requests.filter((request) => !request.emptyTask)).toHaveLength(3)

    const groups = await testApp.stores.database.comparisonGroup.findMany({
      where: { executionId },
      include: { observations: { select: { phase: true } } },
    })
    const startupGroups = groups.filter((group) => group.purpose === 'Startup')
    const measurementGroups = groups.filter((group) => group.purpose === 'Measurement')
    expect(startupGroups).toHaveLength(100)
    expect(startupGroups.every((group) => (
      group.observations.length === 2
      && group.observations.every((observation) => observation.phase === 'Probe')
    ))).toBe(true)
    expect(measurementGroups).toHaveLength(3)
    expect(measurementGroups.every((group) => (
      group.observations.length === 3
      && group.observations.filter((observation) => observation.phase === 'Formal').length === 1
    ))).toBe(true)
    expect(detail?.data.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      counts: {
        formalTotal: 3,
        formalUsable: 3,
        comparisonComplete: 3,
        gatewayProbeTotal: 3,
        mimicaiProbeTotal: 3,
      },
    })
    expect(detail?.data.summary.attribution.comparisons).toEqual({ total: 3, complete: 3 })
    expect(detail?.data.summary.attribution.probes).toEqual({
      gatewayTotal: 3,
      gatewaySuccessful: 3,
      gatewayFailed: 0,
      mimicaiTotal: 3,
      mimicaiSuccessful: 3,
      mimicaiFailed: 0,
    })
    expect(detail?.data.summary.attribution.mimicaiServiceLatency.sampleSize).toBe(3)
  }, 15_000)

  it('ramps turbo concurrency and stops after throughput declines', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('turbo-check', gatewayEndpointId, {
          expectedLatencyMilliseconds: 40,
          expectedGenerationSpeed: 40,
          concurrency: 2,
          turbo: true,
          requestsPerStage: 8,
          startupComparisonGroupCount: 1,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{
      data: {
        id: string
        testSpecification: {
          executionConfiguration: { turbo: boolean }
        }
      }
    }>().data
    expect(task.testSpecification.executionConfiguration.turbo).toBe(true)

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/execute/${task.id}`,
    })
    const executionId = run.json<{ data: { executionId: string } }>().data.executionId

    let detail: TestExecutionDetailResponse | null = null
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/execution/get/${executionId}`,
      })
      detail = response.json<TestExecutionDetailResponse>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 30))
    }

    expect(detail?.data.status).toBe('Success')
    const turbo = detail?.data.summary.turbo ?? null
    expect(turbo).not.toBeNull()
    if (turbo === null) throw new Error('turbo summary missing')
    expect(turbo.stages.map((stage) => stage.concurrency)).toEqual([2, 4, 8])
    expect(turbo.stages.map((stage) => stage.total)).toEqual([8, 8, 8])
    expect(turbo.stages.every((stage) => stage.complete && stage.failed === 0)).toBe(true)
    expect(turbo.stages[1]?.throughputSpeedP50 ?? 0).toBeGreaterThan(
      turbo.stages[0]?.throughputSpeedP50 ?? 0,
    )
    expect(turbo.stages[2]?.throughputSpeedP50 ?? 0).toBeLessThan(
      turbo.stages[1]?.throughputSpeedP50 ?? 0,
    )
    expect(turbo.maxStableConcurrency).toBe(4)
    expect(turbo.stopReason).toBe('concurrency_limit')
    expect(detail?.data.formalRequestCount).toBe(24)
    expect(detail?.data.probeRequestCount).toBe(16)
    expect(detail?.data.requestCount).toBe(40)
    expect(detail?.data.summary.attribution.units).toHaveLength(3)
    expect(detail?.data.summary.attribution.units.map((unit) => ({
      concurrency: unit.context?.concurrency,
      formal: unit.result.counts.comparisonComplete,
      gatewayProbes: unit.result.counts.gatewayProbeSuccessful,
      mimicaiProbes: unit.result.counts.mimicaiProbeSuccessful,
    }))).toEqual([
      { concurrency: 2, formal: 8, gatewayProbes: 4, mimicaiProbes: 4 },
      { concurrency: 4, formal: 8, gatewayProbes: 2, mimicaiProbes: 2 },
      { concurrency: 8, formal: 8, gatewayProbes: 1, mimicaiProbes: 1 },
    ])
    expect(detail?.data.summary.attribution.comparisons).toEqual({ total: 24, complete: 24 })
    expect(detail?.data.summary.attribution.probes).toEqual({
      gatewayTotal: 7,
      gatewaySuccessful: 7,
      gatewayFailed: 0,
      mimicaiTotal: 7,
      mimicaiSuccessful: 7,
      mimicaiFailed: 0,
    })
    expect(detail?.data.summary.attribution.mimicaiServiceLatency.sampleSize).toBe(7)
    expect(detail?.data.summary.attribution.gatewayLatency.sampleSize).toBe(24)
    expect(target.requests.filter((request) => request.emptyTask)).toHaveLength(8)
    expect(target.requests.filter((request) => !request.emptyTask)).toHaveLength(24)
  })
})
