import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface CapturedRequest {
  readonly method: string
  readonly url: string
  readonly baseline: boolean
  readonly authorization: string | undefined
  readonly body: Record<string, unknown>
}

interface TestRunDetailResponse {
  data: {
    status: string
    summary: {
      total: number
      success: number
      baselineP50Milliseconds: number | null
      baselineErrorRate: number | null
      attribution: {
        units: Array<{
          result: {
            validity: 'valid' | 'degraded' | 'invalid'
            validityReasons: Array<{ code: string }>
            counts: {
              formalTotal: number
              formalUsable: number
              baselineUsable: number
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
        }>
      } | null
    }
    requestCount: number
    formalRequestCount: number
    baselineRequestCount: number
    warmupRequestCount: number
    requests: Array<{
      phase: 'baseline' | 'warmup' | 'formal'
      sequence: number
      statusCode: number | null
      succeeded: boolean
      protocol: string | null
      model: string | null
      streaming: boolean
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      attribution: {
        gatewayLatencyMilliseconds: number | null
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
  streaming?: boolean
  concurrency?: number
  turbo?: boolean
  requestsPerStage?: number
  warmupRequests?: number
  timeoutMilliseconds?: number
  expectedLatencyMilliseconds?: number
  expectedLatencyJitter?: number
  expectedGenerationSpeed?: number
  expectedGenerationSpeedJitter?: number
  baselineRequests?: number
  probeRequestsPerBatch?: number
}

function taskCreatePayload(name: string, gatewayEndpointId: string, options: TaskSpecificationOptions = {}): Record<string, unknown> {
  return {
    name,
    experimentSpecification: {
      gatewayEndpointId,
      requestConfiguration: {
        model: options.model ?? 'mimicai-test',
        ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
        ...(options.streaming === undefined ? {} : { streaming: options.streaming }),
      },
      executionConfiguration: {
        ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
        ...(options.turbo === undefined ? {} : { turbo: options.turbo }),
        ...(options.requestsPerStage === undefined
          ? {}
          : { requestsPerStage: options.requestsPerStage }),
        ...(options.warmupRequests === undefined
          ? {}
          : { warmupRequests: options.warmupRequests }),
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
        ...(options.baselineRequests === undefined
          ? {}
          : { baselineRequests: options.baselineRequests }),
        ...(options.probeRequestsPerBatch === undefined
          ? {}
          : { probeRequestsPerBatch: options.probeRequestsPerBatch }),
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
  async function forwardToUpstream(request: IncomingMessage, rawBody: Buffer): Promise<Response> {
    const headers = new Headers()
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      if (['host', 'connection', 'content-length'].includes(key)) continue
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
    const baseline = request.headers['x-mimicai-baseline'] === '1'
    requests.push({
      method: request.method ?? '',
      url: request.url ?? '',
      baseline,
      authorization: request.headers.authorization,
      body,
    })

    if (baseline) {
      const upstream = await forwardToUpstream(request, rawBody)
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()))
      response.end(Buffer.from(await upstream.arrayBuffer()))
      return
    }

    const upstream = await forwardToUpstream(request, rawBody)
    if (!upstream.ok) {
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()))
      response.end(Buffer.from(await upstream.arrayBuffer()))
      return
    }
    await upstream.body?.cancel().catch(() => {})

    const formalSequence = requests.filter((captured) => !captured.baseline).length - 1
    const generationDelay = generationDelayMilliseconds(formalSequence)
    setTimeout(() => {
      const planId = request.headers['x-mimicai-plan-id']
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-mimicai-planned': '1',
        'x-mimicai-plan-id': Array.isArray(planId) ? planId.join(',') : planId ?? '',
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

describe('test task baseline and gateway latency correction', () => {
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
        name: 'baseline-target',
        apiKey: 'sk-baseline-gateway',
        endpoints: [{ protocol: 'openai-chat', baseUrl: target.url }],
      },
    })
    expect(gateway.statusCode).toBe(200)
    gatewayEndpointId = gateway.json<{
      data: { endpoints: Array<{ id: string; protocol: string }> }
    }>().data.endpoints.find((endpoint) => endpoint.protocol === 'openai-chat')!.id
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
        experimentSpecification: { requestConfiguration: { model: string } }
      }
    }>().data
    expect(first).toMatchObject({
      name: 'unique-task',
      experimentSpecification: {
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

  it('persists every phase, exposes live progress, and records immutable plan facts', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('baseline-check', gatewayEndpointId, {
          prompt: 'x'.repeat(16_000),
          expectedLatencyMilliseconds: 40,
          expectedLatencyJitter: 0.1,
          expectedGenerationSpeed: 40,
          expectedGenerationSpeedJitter: 0.2,
          concurrency: 1,
          requestsPerStage: 4,
          warmupRequests: 1,
          baselineRequests: 3,
          probeRequestsPerBatch: 0,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{
      data: {
        id: string
        experimentSpecification: {
          measurementConfiguration: { baselineRequests: number }
        }
      }
    }>().data
    expect(task.experimentSpecification.measurementConfiguration.baselineRequests).toBe(3)

    const run = await testApp.app.inject({ method: 'POST', url: `/test/task/run/${task.id}` })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    let sawLiveFormalProgress = false
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      const response = await testApp.app.inject({ method: 'POST', url: `/test/run/get/${runId}` })
      const current = response.json<TestRunDetailResponse>()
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
    expect(detail.data.baselineRequestCount).toBe(3)
    expect(detail.data.warmupRequestCount).toBe(1)
    expect(detail.data.formalRequestCount).toBe(4)
    expect(detail.data.requestCount).toBe(8)
    expect(detail.data.summary.total).toBe(4)
    expect(detail.data.summary.success).toBe(4)

    const baseline = detail.data.requests.filter((request) => request.phase === 'baseline')
    const warmup = detail.data.requests.filter((request) => request.phase === 'warmup')
    const formal = detail.data.requests.filter((request) => request.phase === 'formal')
    expect(baseline).toHaveLength(3)
    expect(warmup).toHaveLength(1)
    expect(formal).toHaveLength(4)
    expect(baseline.map((request) => request.sequence)).toEqual([0, 1, 2])
    expect(baseline.every((request) => (
      request.succeeded
      && request.statusCode === 200
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.totalDurationMilliseconds > 0
    ))).toBe(true)
    expect(warmup[0]).toMatchObject({
      sequence: 0,
      succeeded: true,
      protocol: 'openai-chat',
      model: 'mimicai-test',
      streaming: true,
      attribution: null,
    })
    expect(formal.every((request) => (
      request.succeeded
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.attribution !== null
      && request.attribution.validity === 'degraded'
      && request.attribution.gatewayLatencyMilliseconds !== null
      && request.inputUnits === 2
      && request.outputUnits === 8
      && request.concurrency === 1
    ))).toBe(true)
    for (const request of formal) {
      const generationDurationMilliseconds = request.details?.generationDurationMilliseconds
      expect(generationDurationMilliseconds).toBeTypeOf('number')
      expect(generationDurationMilliseconds as number).toBeGreaterThan(0)
      expect(request.throughputSpeed).toBe(
        ((request.inputUnits ?? 0) + (request.outputUnits ?? 0)) / ((generationDurationMilliseconds as number) / 1000),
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

    expect(detail.data.summary?.baselineP50Milliseconds).not.toBeNull()
    expect(detail.data.summary?.baselineErrorRate).toBe(0)
    expect(detail.data.summary?.attribution.units).toHaveLength(1)
    expect(detail.data.summary?.attribution.units[0]?.result).toMatchObject({
      validity: 'degraded',
      counts: {
        formalTotal: 4,
        formalUsable: 4,
        baselineUsable: 3,
      },
    })
    expect(detail.data.summary?.attribution.units[0]?.result.validityReasons
      .map((reason) => reason.code)).toContain('BASELINE_SAMPLE_SIZE_LOW')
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
          lastRun: {
            runId: string
            status: string
            requestCount: number
            formalRequestCount: number
            baselineRequestCount: number
            warmupRequestCount: number
            conclusion: {
              validity: string
              formal: { total: number }
            }
            turbo: unknown
          } | null
        }>
      }
    }>().data.list.find((item) => item.id === task.id)
    expect(listedTask?.lastRun).toMatchObject({
      runId,
      status: 'Success',
      requestCount: 8,
      formalRequestCount: 4,
      baselineRequestCount: 3,
      warmupRequestCount: 1,
      conclusion: {
        validity: 'degraded',
        formal: {
          total: 4,
        },
      },
      turbo: null,
    })
    expect(listedTask).not.toHaveProperty('lastRunTime')
    expect(listedTask).not.toHaveProperty('lastRunStatus')
    const formalContextDigests = new Set(formal.map((request) => request.details?.contextDigest))
    expect(baseline.some((request) => formalContextDigests.has(request.details?.contextDigest))).toBe(true)
    expect(baseline.every((request) => (
      request.details?.baselineSampleCount === 3
      && typeof request.details?.baselineSampleIndex === 'number'
      && typeof request.details?.contextDigest === 'string'
    ))).toBe(true)
    expect(warmup[0]?.attribution).toBeNull()
    for (const request of formal) {
      expect(request.attribution).toMatchObject({
        validity: 'degraded',
      })
      expect(request.attribution?.gatewayLatencyMilliseconds).not.toBeNull()
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    const formalRequests = target.requests.filter((request) => !request.baseline)
    expect(baselineRequests).toHaveLength(3)
    expect(baselineRequests.every((request) => (
      request.method === 'POST'
      && request.url === '/v1/chat/completions'
      && request.authorization === 'Bearer sk-baseline-gateway'
      && request.body.model === 'mimicai-test'
      && request.body.stream === true
      && JSON.stringify(request.body) === JSON.stringify(formalRequests[0]?.body)
    ))).toBe(true)
    expect(formalRequests).toHaveLength(5)
  }, 15_000)

  it('intersperses probes between formal request batches', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('interspersed-probes', gatewayEndpointId, {
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 40,
          concurrency: 2,
          requestsPerStage: 4,
          warmupRequests: 0,
          baselineRequests: 2,
          probeRequestsPerBatch: 1,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const taskId = created.json<{ data: { id: string } }>().data.id

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/run/${taskId}`,
    })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      detail = (await testApp.app.inject({
        method: 'POST',
        url: `/test/run/get/${runId}`,
      })).json<TestRunDetailResponse>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(detail?.data.status).toBe('Success')
    expect(detail?.data.baselineRequestCount).toBe(3)
    expect(detail?.data.formalRequestCount).toBe(4)
    expect(target.requests.map((request) => request.baseline)).toEqual([
      true,
      true,
      false,
      false,
      true,
      false,
      false,
    ])
    expect(detail?.data.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'degraded',
      counts: {
        baselineTotal: 3,
        baselineUsable: 3,
        formalTotal: 4,
      },
    })
  }, 15_000)

  it('keeps attribution valid after the recommended 100 startup baseline probes', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        ...taskCreatePayload('recommended-baseline', gatewayEndpointId, {
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 40,
          concurrency: 1,
          requestsPerStage: 3,
          warmupRequests: 0,
          baselineRequests: 100,
          probeRequestsPerBatch: 0,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const taskId = created.json<{ data: { id: string } }>().data.id

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/run/${taskId}`,
    })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      detail = (await testApp.app.inject({
        method: 'POST',
        url: `/test/run/get/${runId}`,
      })).json<TestRunDetailResponse>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(detail?.data.status).toBe('Success')
    expect(detail?.data.baselineRequestCount).toBe(100)
    expect(detail?.data.formalRequestCount).toBe(3)
    expect(detail?.data.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      counts: {
        baselineTotal: 100,
        baselineUsable: 100,
        formalTotal: 3,
      },
    })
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
          warmupRequests: 0,
          baselineRequests: 1,
          probeRequestsPerBatch: 0,
        }),
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{
      data: {
        id: string
        experimentSpecification: {
          executionConfiguration: { turbo: boolean }
        }
      }
    }>().data
    expect(task.experimentSpecification.executionConfiguration.turbo).toBe(true)

    const run = await testApp.app.inject({
      method: 'POST',
      url: `/test/task/run/${task.id}`,
    })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/run/get/${runId}`,
      })
      detail = response.json<TestRunDetailResponse>()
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
    expect(turbo.stages[1]?.throughputSpeedAverage ?? 0).toBeGreaterThan(
      turbo.stages[0]?.throughputSpeedAverage ?? 0,
    )
    expect(turbo.stages[2]?.throughputSpeedAverage ?? 0).toBeLessThan(
      turbo.stages[1]?.throughputSpeedAverage ?? 0,
    )
    expect(turbo.maxStableConcurrency).toBe(4)
    expect(turbo.stopReason).toBe('throughput_drop')
    expect(detail?.data.formalRequestCount).toBe(24)
    expect(detail?.data.baselineRequestCount).toBe(3)
  })
})
