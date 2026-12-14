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
    summary: Record<string, number | null>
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
      expectedLatencyMs: number | null
      expectedGenerationSpeed: number | null
      baselineLatencyMs: number | null
      gatewayLatencyMs: number | null
      totalMs: number
      errorCode: string | null
    }>
  }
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

    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' }, finish_reason: null }],
      })}\n\n`)
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      })}\n\n`)
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-target',
        object: 'chat.completion.chunk',
        choices: [],
        usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 },
      })}\n\n`)
      response.end('data: [DONE]\n\n')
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
  let gatewayId = ''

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
    gatewayId = gateway.json<{ data: { id: string } }>().data.id
  })

  afterAll(async () => {
    await target.close()
    await testApp.app.close()
  })

  it('persists every phase, exposes live progress, and corrects gateway latency', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'baseline-check',
        gatewayId,
        model: 'mimicai-test',
        path: '/v1/chat/completions',
        prompt: 'x'.repeat(16_000),
        expectedLatencyMs: 40,
        expectedGenerationSpeed: 40,
        concurrency: 1,
        totalRequests: 4,
        warmupRequests: 1,
        baselineRequests: 2,
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{ data: { id: string; baselineRequests: number } }>().data
    expect(task.baselineRequests).toBe(2)

    const run = await testApp.app.inject({ method: 'POST', url: '/test/task/run', payload: { taskId: task.id } })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetailResponse | null = null
    let sawLiveFormalProgress = false
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const response = await testApp.app.inject({ method: 'POST', url: '/test/run/get', payload: { runId } })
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
    expect(detail.data.baselineRequestCount).toBe(2)
    expect(detail.data.warmupRequestCount).toBe(1)
    expect(detail.data.formalRequestCount).toBe(4)
    expect(detail.data.requestCount).toBe(7)
    expect(detail.data.summary.total).toBe(4)
    expect(detail.data.summary.success).toBe(4)

    const baseline = detail.data.requests.filter((request) => request.phase === 'baseline')
    const warmup = detail.data.requests.filter((request) => request.phase === 'warmup')
    const formal = detail.data.requests.filter((request) => request.phase === 'test')
    expect(baseline).toHaveLength(2)
    expect(warmup).toHaveLength(1)
    expect(formal).toHaveLength(4)
    expect(baseline.map((request) => request.sequence)).toEqual([0, 1])
    expect(baseline.every((request) => (
      request.ok
      && request.statusCode === 200
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.expectedLatencyMs === null
      && request.expectedGenerationSpeed === null
    ))).toBe(true)
    expect(warmup[0]).toMatchObject({
      sequence: 0,
      ok: true,
      protocol: 'openai-chat',
      model: 'mimicai-test',
      streaming: true,
      expectedLatencyMs: null,
      expectedGenerationSpeed: null,
    })
    expect(formal.every((request) => (
      request.ok
      && request.protocol === 'openai-chat'
      && request.model === 'mimicai-test'
      && request.streaming
      && request.expectedLatencyMs === 40
      && request.expectedGenerationSpeed === 40
    ))).toBe(true)

    expect(detail.data.summary?.baselineP50Ms).not.toBeNull()
    expect(detail.data.summary?.baselineErrorRate).toBe(0)
    expect(detail.data.summary?.gatewayLatencyP50Ms).not.toBeNull()

    const baselineP50 = detail.data.summary?.baselineP50Ms ?? 0
    for (const request of formal) {
      expect(request.baselineLatencyMs).toBe(Math.round(baselineP50))
      expect(request.gatewayLatencyMs).toBe(
        Math.max(0, Math.round((request.latencyMs ?? 0) - 40 - (request.baselineLatencyMs ?? 0))),
      )
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    const formalRequests = target.requests.filter((request) => !request.baseline)
    expect(baselineRequests).toHaveLength(2)
    expect(baselineRequests.every((request) => (
      request.method === 'POST'
      && request.url === '/v1/chat/completions'
      && request.authorization === 'Bearer sk-baseline-gateway'
      && request.body.model === 'mimicai-test'
      && request.body.stream === true
      && JSON.stringify(request.body)
        === JSON.stringify({ model: 'mimicai-test', stream: true, messages: [{ role: 'user', content: 'ping' }] })
    ))).toBe(true)
    expect(formalRequests).toHaveLength(5)

    await testApp.services.observation.flush()
    const observations = await testApp.app.inject({ method: 'POST', url: '/replay/summary/get', payload: { hours: 1 } })
    expect(observations.json<{ data: { total: number } }>().data.total).toBe(0)
  })
})
