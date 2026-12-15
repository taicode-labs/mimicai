import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface TaskRunDetail {
  status: string
  baselineRequestCount: number
  formalRequestCount: number
  requests: Array<{
    phase: 'baseline' | 'warmup' | 'test'
    protocol: string | null
    path: string
    ok: boolean
    statusCode: number | null
    latencyMs: number | null
    totalDurationMs: number
    attribution: {
      gatewayLatencyMs: number | null
      validity: 'valid' | 'degraded' | 'invalid'
    } | null
    outputUnits: number | null
    generationSpeed: number | null
    details: Record<string, unknown> | null
  }>
}

interface MonitorDetail {
  summary: {
    total: number
    success: number
    failed: number
    baselineCount: number
    baselineSuccess: number
  }
  samples: Array<{
    kind: 'baseline' | 'test'
    ok: boolean
    statusCode: number | null
    outputUnits: number | null
    generationSpeed: number | null
  }>
}

const PROTOCOLS = [
  {
    protocol: 'openai-chat',
    model: 'mimicai-synthetic',
    path: '/v1/chat/completions',
  },
  {
    protocol: 'openai-responses',
    model: 'mimicai-synthetic',
    path: '/v1/responses',
  },
  {
    protocol: 'anthropic-messages',
    model: 'mimicai-synthetic',
    path: '/v1/messages',
  },
  {
    protocol: 'google-gemini',
    model: 'gemini-synthetic',
    path: '/v1beta/models/gemini-synthetic:streamGenerateContent',
  },
] as const

function startProxyServer(upstreamUrl: string): Promise<{
  url: string
  close: () => Promise<void>
}> {
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const rawBody = Buffer.concat(chunks)
      const headers = new Headers()
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue
        if (['host', 'connection', 'content-length'].includes(key)) continue
        headers.set(key, Array.isArray(value) ? value.join(',') : value)
      }
      const upstream = await fetch(`${upstreamUrl}${request.url}`, {
        method: request.method,
        headers,
        ...(rawBody.byteLength === 0 ? {} : { body: rawBody }),
      })
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()))
      if (upstream.body !== null) {
        const reader = upstream.body.getReader()
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          response.write(Buffer.from(next.value))
        }
      }
      response.end()
    } catch (error) {
      response.writeHead(502, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    }
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

describe('generic prompt synthetic replay', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let upstreamUrl = ''
  let proxy: Awaited<ReturnType<typeof startProxyServer>>
  let endpointIds = new Map<string, string>()

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    upstreamUrl = `http://127.0.0.1:${address.port}`
    proxy = await startProxyServer(upstreamUrl)
  })

  beforeEach(async () => {
    await testApp.services.monitor.flush()
    await testApp.reset()
    const gateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name: '通用 Prompt 透传网关',
        endpoints: PROTOCOLS.map((item) => ({
          protocol: item.protocol,
          baseUrl: proxy.url,
        })),
      },
    })
    expect(gateway.statusCode).toBe(200)
    const data = gateway.json<{
      data: { endpoints: Array<{ id: string; protocol: string }> }
    }>().data
    endpointIds = new Map(data.endpoints.map((endpoint) => [endpoint.protocol, endpoint.id]))
  })

  afterAll(async () => {
    await testApp.services.monitor.flush()
    await proxy.close()
    await testApp.app.close()
  })

  it('executes generic prompt tasks through every built-in protocol with configured timing', async () => {
    for (const item of PROTOCOLS) {
      const created = await testApp.app.inject({
        method: 'POST',
        url: '/test/task/create',
        payload: {
          name: `通用 Prompt · ${item.protocol}`,
          gatewayEndpointId: endpointIds.get(item.protocol),
          model: item.model,
          prompt: `mimicai generic prompt ${item.protocol}`,
          expectedLatencyMs: 25,
          expectedGenerationSpeed: 100,
          streaming: true,
          concurrency: 1,
          requestsPerStage: 2,
          warmupRequests: 0,
          baselineRequests: 1,
        },
      })
      expect(created.statusCode).toBe(200)
      const taskId = created.json<{ data: { id: string; cassetteName: string | null } }>().data
      expect(taskId.cassetteName).toBeNull()

      const run = await testApp.app.inject({
        method: 'POST',
        url: `/test/task/run/${taskId.id}`,
      })
      expect(run.statusCode).toBe(200)
      const runId = run.json<{ data: { runId: string } }>().data.runId

      let detail: TaskRunDetail | null = null
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const response = await testApp.app.inject({
          method: 'POST',
          url: `/test/run/get/${runId}`,
        })
        detail = response.json<{ data: TaskRunDetail }>().data
        if (detail.status !== 'Pending' && detail.status !== 'Running') break
        await new Promise((resolve) => setTimeout(resolve, 15))
      }

      expect(detail).not.toBeNull()
      expect(detail?.status).toBe('Success')
      expect(detail?.baselineRequestCount).toBe(1)
      expect(detail?.formalRequestCount).toBe(2)
      const formal = detail?.requests.filter((request) => request.phase === 'test') ?? []
      expect(formal).toHaveLength(2)
      for (const request of formal) {
        expect(request).toMatchObject({
          protocol: item.protocol,
          path: item.path,
          ok: true,
          statusCode: 200,
          outputUnits: 8,
        })
        expect(request.latencyMs).not.toBeNull()
        expect(request.latencyMs!).toBeGreaterThanOrEqual(20)
        expect(request.latencyMs!).toBeLessThan(110)
        expect(request.generationSpeed).not.toBeNull()
        expect(request.generationSpeed!).toBeGreaterThan(70)
        expect(request.generationSpeed!).toBeLessThan(135)
        expect(request.totalDurationMs).toBeGreaterThan(0)
        expect(request.attribution).toMatchObject({
          gatewayLatencyMs: null,
          validity: 'invalid',
        })
        expect(request.details).toMatchObject({
          planAssociationValid: true,
          plan: {
            protocol: item.protocol,
            streaming: true,
            associationValid: true,
            timing: {
              latencyMs: 25,
              generationSpeed: 100,
              outputUnits: 8,
            },
          },
        })
      }
    }
  })

  it('samples generic prompt monitors without requiring a cassette', async () => {
    for (const item of PROTOCOLS) {
      const created = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: {
          name: `通用 Prompt 监控 · ${item.protocol}`,
          gatewayEndpointId: endpointIds.get(item.protocol),
          model: item.model,
          prompt: `mimicai monitor prompt ${item.protocol}`,
          expectedLatencyMs: 20,
          expectedGenerationSpeed: 100,
          streaming: true,
          intervalMs: 60_000,
          baselineRequests: 1,
          enabled: false,
        },
      })
      expect(created.statusCode).toBe(200)
      const monitorId = created.json<{ data: { id: string; cassetteName: string | null } }>().data
      expect(monitorId.cassetteName).toBeNull()

      const sampled = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/sample/${monitorId.id}`,
      })
      expect(sampled.statusCode).toBe(200)
      expect(sampled.json<{ data: { started: boolean } }>().data.started).toBe(true)
      await testApp.services.monitor.flush()

      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/get/${monitorId.id}`,
      })
      expect(response.statusCode).toBe(200)
      const detail = response.json<{ data: MonitorDetail }>().data
      expect(detail.summary).toMatchObject({
        total: 1,
        success: 1,
        failed: 0,
        baselineCount: 1,
        baselineSuccess: 1,
      })
      const sample = detail.samples.find((entry) => entry.kind === 'test')
      expect(sample).toMatchObject({
        ok: true,
        statusCode: 200,
        outputUnits: 8,
      })
      expect(sample?.generationSpeed).not.toBeNull()
      expect(sample!.generationSpeed!).toBeGreaterThan(65)
      expect(sample!.generationSpeed!).toBeLessThan(140)
    }
  })
})
