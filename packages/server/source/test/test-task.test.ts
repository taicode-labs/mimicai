import { createServer } from 'node:http'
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
      baselineP50Ms: number | null
      baselineErrorRate: number | null
      attribution: {
        units: Array<{
          result: {
            validity: 'valid' | 'degraded' | 'invalid'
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
          throughputSpeedAvg: number | null
        }>
      } | null
    }
    requestCount: number
    formalRequestCount: number
    baselineRequestCount: number
    warmupRequestCount: number
    requests: Array<{
      phase: 'baseline' | 'warmup' | 'test'
      sequence: number
      statusCode: number | null
      ok: boolean
      protocol: string | null
      model: string | null
      streaming: boolean
      latencyMs: number | null
      totalDurationMs: number
      attribution: {
        gatewayLatencyMs: number | null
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

function generationDelayMs(body: Record<string, unknown>): number {
  const messages = body.messages
  if (!Array.isArray(messages)) return 60
  const first = messages[0]
  if (typeof first !== 'object' || first === null) return 60
  const content = (first as Record<string, unknown>).content
  if (typeof content !== 'string') return 60
  const match = content.match(/#(\d+)/)
  if (match === null) return 60
  const sequence = Number(match[1])
  if (sequence >= 17) return 240
  if (sequence >= 9) return 60
  return 120
}

function startTargetServer(upstreamUrl: string): Promise<{
  url: string
  requests: CapturedRequest[]
  close: () => Promise<void>
}> {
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
      const forwardedHeaders = new Headers()
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue
        if (['host', 'connection', 'content-length'].includes(key)) continue
        forwardedHeaders.set(key, Array.isArray(value) ? value.join(',') : value)
      }
      const upstream = await fetch(`${upstreamUrl}${request.url}`, {
        method: request.method,
        headers: forwardedHeaders,
        body: rawBody,
      })
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()))
      response.end(Buffer.from(await upstream.arrayBuffer()))
      return
    }

    const generationDelay = generationDelayMs(body)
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
          name: `removed-task-field-${Object.keys(removed)[0]}`,
          gatewayEndpointId,
          model: 'mimicai-test',
          expectedLatencyMs: 40,
          expectedGenerationSpeed: 40,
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
      payload: {
        name: '   ',
        gatewayEndpointId,
        model: 'mimicai-test',
      },
    })
    expect(blankName.statusCode).toBe(400)

    const invalidCron = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'invalid-cron',
        gatewayEndpointId,
        model: 'mimicai-test',
        mode: 'cron',
        cron: 'not cron',
        enabled: false,
      },
    })
    expect(invalidCron.statusCode).toBe(400)
    expect(invalidCron.body).toContain('INVALID_CRON')

    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: '  unique-task  ',
        gatewayEndpointId,
        model: '  mimicai-test  ',
      },
    })
    expect(created.statusCode).toBe(200)
    const first = created.json<{ data: { id: string; name: string; model: string } }>().data
    expect(first).toMatchObject({ name: 'unique-task', model: 'mimicai-test' })

    const duplicate = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'unique-task',
        gatewayEndpointId,
        model: 'mimicai-test',
      },
    })
    expect(duplicate.statusCode).toBe(400)
    expect(duplicate.body).toContain('TEST_TASK_NAME_EXISTS')

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'second-task',
        gatewayEndpointId,
        model: 'mimicai-test',
      },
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
        name: 'baseline-check',
        gatewayEndpointId,
        model: 'mimicai-test',
        prompt: 'x'.repeat(16_000),
        expectedLatencyMs: 40,
        expectedLatencyJitter: 0.1,
        expectedGenerationSpeed: 40,
        expectedGenerationSpeedJitter: 0.2,
        concurrency: 1,
        requestsPerStage: 4,
        warmupRequests: 1,
        baselineRequests: 3,
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{ data: { id: string; baselineRequests: number } }>().data
    expect(task.baselineRequests).toBe(3)

    const run = await testApp.app.inject({ method: 'POST', url: `/test/task/run/${task.id}` })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    let sawLiveFormalProgress = false
    for (let attempt = 0; attempt < 50; attempt += 1) {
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
    expect(detail.data.status).toBe('Success')
    expect(sawLiveFormalProgress).toBe(true)
    expect(detail.data.baselineRequestCount).toBe(6)
    expect(detail.data.warmupRequestCount).toBe(1)
    expect(detail.data.formalRequestCount).toBe(4)
    expect(detail.data.requestCount).toBe(11)
    expect(detail.data.summary.total).toBe(4)
    expect(detail.data.summary.success).toBe(4)

    const baseline = detail.data.requests.filter((request) => request.phase === 'baseline')
    const warmup = detail.data.requests.filter((request) => request.phase === 'warmup')
    const formal = detail.data.requests.filter((request) => request.phase === 'test')
    expect(baseline).toHaveLength(6)
    expect(warmup).toHaveLength(1)
    expect(formal).toHaveLength(4)
    expect(baseline.map((request) => request.sequence)).toEqual([0, 1, 2, 3, 4, 5])
    expect(baseline.every((request) => (
      request.ok
      && request.statusCode === 200
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.totalDurationMs > 0
    ))).toBe(true)
    expect(warmup[0]).toMatchObject({
      sequence: 0,
      ok: true,
      protocol: 'openai-chat',
      model: 'mimicai-test',
      streaming: true,
      attribution: null,
    })
    expect(formal.every((request) => (
      request.ok
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.attribution !== null
      && request.attribution.validity === 'valid'
      && request.attribution.gatewayLatencyMs !== null
      && request.inputUnits === 2
      && request.outputUnits === 8
      && request.concurrency === 1
    ))).toBe(true)
    for (const request of formal) {
      const generationDurationMs = request.details?.generationDurationMs
      expect(generationDurationMs).toBeTypeOf('number')
      expect(generationDurationMs as number).toBeGreaterThan(0)
      expect(request.throughputSpeed).toBe(
        ((request.inputUnits ?? 0) + (request.outputUnits ?? 0)) / ((generationDurationMs as number) / 1000),
      )
      expect(request.totalDurationMs).toBe(Math.round(request.details?.totalDurationMs as number))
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

    expect(detail.data.summary?.baselineP50Ms).not.toBeNull()
    expect(detail.data.summary?.baselineErrorRate).toBe(0)
    expect(detail.data.summary?.attribution.units).toHaveLength(1)
    expect(detail.data.summary?.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      counts: {
        formalTotal: 4,
        formalUsable: 4,
        baselineUsable: 3,
      },
    })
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
        validity: 'valid',
      })
      expect(request.attribution?.gatewayLatencyMs).not.toBeNull()
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    const formalRequests = target.requests.filter((request) => !request.baseline)
    expect(baselineRequests).toHaveLength(6)
    expect(baselineRequests.every((request) => (
      request.method === 'POST'
      && request.url === '/v1/chat/completions'
      && request.authorization === 'Bearer sk-baseline-gateway'
      && request.body.model === 'mimicai-test'
      && request.body.stream === true
      && JSON.stringify(request.body) === JSON.stringify(formalRequests[0]?.body)
    ))).toBe(true)
    expect(formalRequests).toHaveLength(5)
  })

  it('ramps turbo concurrency and stops after throughput declines', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'turbo-check',
        gatewayEndpointId,
        model: 'mimicai-test',
        expectedLatencyMs: 40,
        expectedGenerationSpeed: 40,
        concurrency: 2,
        turbo: true,
        requestsPerStage: 8,
        warmupRequests: 0,
        baselineRequests: 1,
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{ data: { id: string; turbo: boolean } }>().data
    expect(task.turbo).toBe(true)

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
    expect(turbo.stages[1]?.throughputSpeedAvg ?? 0).toBeGreaterThan(
      turbo.stages[0]?.throughputSpeedAvg ?? 0,
    )
    expect(turbo.stages[2]?.throughputSpeedAvg ?? 0).toBeLessThan(
      turbo.stages[1]?.throughputSpeedAvg ?? 0,
    )
    expect(turbo.maxStableConcurrency).toBe(4)
    expect(turbo.stopReason).toBe('throughput_drop')
    expect(detail?.data.formalRequestCount).toBe(24)
    expect(detail?.data.baselineRequestCount).toBe(3)
  })
})
