import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { Prisma } from '@prisma/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface MonitorDetailResponse {
  data: {
    id: string
    enabled: boolean
    baselineLatencyMs: number | null
    samplesSinceBaseline: number
    nextSampleTime: string | null
    analysisWindowDays: number
    summary: {
      total: number
      success: number
      failed: number
      successRate: number
      baselineCount: number
      baselineSuccess: number
      baselineP50Ms: number | null
      gatewayLatencyAvgMs: number | null
    }
    buckets: Array<{
      total: number
      baselineP50Ms: number | null
    }>
    errors: Array<{ code: string; count: number }>
    samples: Array<{
      kind: 'baseline' | 'test'
      sequence: number
      scheduledTime: string
      ok: boolean
      latencyMs: number | null
      baselineLatencyMs: number | null
      gatewayLatencyMs: number | null
      expectedLatencyMs: number | null
      expectedGenerationSpeed: number | null
      outputTokens: number | null
      details: Record<string, unknown> | null
    }>
    baselineSamples: Array<{ kind: 'baseline'; sequence: number }>
  }
}

interface TargetRequest {
  readonly baseline: boolean
  readonly url: string
}

function startTargetServer(upstreamUrl: string): Promise<{
  url: string
  requests: TargetRequest[]
  close: () => Promise<void>
}> {
  const requests: TargetRequest[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const rawBody = Buffer.concat(chunks)
    const baseline = request.headers['x-mimicai-baseline'] === '1'
    requests.push({ baseline, url: request.url ?? '' })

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
        id: 'chatcmpl-monitor-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' }, finish_reason: null }],
      })}\n\n`)
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-monitor-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      })}\n\n`)
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-monitor-target',
        object: 'chat.completion.chunk',
        choices: [],
        usage: { prompt_tokens: 2, completion_tokens: 6, total_tokens: 8 },
      })}\n\n`)
      response.end('data: [DONE]\n\n')
    }, 80)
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

function sampleData(input: {
  monitorId: string
  kind: 'baseline' | 'test'
  sequence: number
  startedTime: Date
  ok?: boolean
  latencyMs?: number | null
  baselineLatencyMs?: number | null
  gatewayLatencyMs?: number | null
  errorCode?: string | null
}): Prisma.MonitorSampleCreateManyInput {
  const ok = input.ok ?? true
  const finishedTime = new Date(input.startedTime.getTime() + (input.latencyMs ?? 100))
  return {
    monitorId: input.monitorId,
    kind: input.kind,
    sequence: input.sequence,
    scheduledTime: input.startedTime,
    startedTime: input.startedTime,
    finishedTime,
    method: 'POST',
    path: '/v1/chat/completions',
    protocol: 'openai-chat',
    model: 'mimicai-demo',
    streaming: true,
    requestBytes: 128,
    responseBytes: 64,
    statusCode: ok ? 200 : 500,
    ok,
    latencyMs: input.latencyMs ?? 100,
    expectedLatencyMs: input.kind === 'test' ? 25 : null,
    expectedGenerationSpeed: input.kind === 'test' ? 20 : null,
    baselineLatencyMs: input.baselineLatencyMs ?? null,
    gatewayLatencyMs: input.gatewayLatencyMs ?? null,
    totalMs: input.latencyMs ?? 100,
    outputTokens: input.kind === 'test' && ok ? 10 : null,
    generationSpeed: input.kind === 'test' && ok ? 15 : null,
    throughputSpeed: input.kind === 'test' && ok ? 12 : null,
    errorCode: input.errorCode ?? (ok ? null : 'HTTP_500'),
    details: {},
  }
}

describe('realtime gateway monitors', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let upstreamUrl = ''
  let target: Awaited<ReturnType<typeof startTargetServer>>
  let gatewayId = ''
  let openaiEndpointId = ''
  let anthropicEndpointId = ''

  async function createGateway(url: string, name = '监控测试网关'): Promise<{
    gatewayId: string
    endpointIds: Record<string, string>
  }> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name,
        apiKey: 'sk-monitor-secret',
        endpoints: [
          { protocol: 'openai-chat', baseUrl: url },
          { protocol: 'anthropic-messages', baseUrl: url },
        ],
      },
    })
    expect(response.statusCode).toBe(200)
    const data = response.json<{
      data: { id: string; endpoints: Array<{ id: string; protocol: string }> }
    }>().data
    return {
      gatewayId: data.id,
      endpointIds: Object.fromEntries(data.endpoints.map((endpoint) => [endpoint.protocol, endpoint.id])),
    }
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    upstreamUrl = `http://127.0.0.1:${address.port}`
    target = await startTargetServer(upstreamUrl)
  })

  beforeEach(async () => {
    await testApp.services.monitor.flush()
    await testApp.reset()
    target.requests.length = 0
    const gateway = await createGateway(target.url)
    gatewayId = gateway.gatewayId
    openaiEndpointId = gateway.endpointIds['openai-chat'] ?? ''
    anthropicEndpointId = gateway.endpointIds['anthropic-messages'] ?? ''
  })

  afterAll(async () => {
    await testApp.services.monitor.flush()
    await target.close()
    await testApp.app.close()
  })

  it('validates monitor configuration and protects referenced gateways', async () => {
    const [cassette, profile] = await Promise.all([
      testApp.stores.database.cassette.findUniqueOrThrow({ where: { name: 'openai-chat-agent-cache' } }),
      testApp.stores.database.timingProfile.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '核心网关实时监控',
        description: '最近七天持续观测',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        cassetteId: cassette.id,
        timingProfileId: profile.id,
        intervalMs: 60_000,
        windowDays: 7,
        baselineRequests: 2,
        baselineRefreshSamples: 10,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitor = created.json<{ data: { id: string; protocol: string; path: string } }>().data
    expect(monitor).toMatchObject({
      protocol: 'openai-chat',
      path: '/v1/chat/completions',
    })

    const duplicate = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '核心网关实时监控',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
      },
    })
    expect(duplicate.statusCode).toBe(400)
    expect(duplicate.body).toContain('MONITOR_NAME_EXISTS')

    const mismatch = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '协议不一致',
        gatewayEndpointId: anthropicEndpointId,
        cassetteId: cassette.id,
        model: 'mimicai-demo',
      },
    })
    expect(mismatch.statusCode).toBe(400)
    expect(mismatch.body).toContain('PROTOCOL_CASSETTE_MISMATCH')

    const missingProfile = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '缺失时延预设',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        timingProfileId: 'missing-profile',
      },
    })
    expect(missingProfile.statusCode).toBe(400)
    expect(missingProfile.body).toContain('TIMING_PROFILE_NOT_FOUND')

    const gatewayList = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/list',
      payload: {},
    })
    const listedGateway = gatewayList.json<{
      data: { list: Array<{ id: string; monitorCount: number }> }
    }>().data.list.find((item) => item.id === gatewayId)
    expect(listedGateway?.monitorCount).toBe(1)

    const blocked = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/delete',
      payload: { gatewayId },
    })
    expect(blocked.statusCode).toBe(400)
    expect(blocked.body).toContain('GATEWAY_IN_USE')

    const removed = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/delete',
      payload: { monitorId: monitor.id },
    })
    expect(removed.statusCode).toBe(200)
    expect(removed.json<{ data: { deleted: boolean } }>().data.deleted).toBe(true)
  })

  it('rejects removed protocol configuration fields instead of silently ignoring them', async () => {
    for (const removed of [
      { path: '/v1/chat/completions' },
      { protocolConfig: { temperature: 0.2 } },
    ]) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: {
          name: `removed-monitor-field-${Object.keys(removed)[0]}`,
          gatewayEndpointId: openaiEndpointId,
          model: 'mimicai-demo',
          ...removed,
        },
      })
      expect(response.statusCode).toBe(400)
    }
  })

  it('aggregates only the requested recent window and exposes error distribution', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '窗口统计',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        expectedLatencyMs: 25,
        windowDays: 7,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = Date.now()
    await testApp.stores.database.monitorSample.createMany({
      data: [
        sampleData({
          monitorId,
          kind: 'baseline',
          sequence: 0,
          startedTime: new Date(now - 40_000),
          latencyMs: 12,
        }),
        sampleData({
          monitorId,
          kind: 'test',
          sequence: 1,
          startedTime: new Date(now - 30_000),
          latencyMs: 125,
          baselineLatencyMs: 12,
          gatewayLatencyMs: 88,
        }),
        sampleData({
          monitorId,
          kind: 'test',
          sequence: 2,
          startedTime: new Date(now - 20_000),
          ok: false,
          latencyMs: 90,
          errorCode: 'HTTP_502',
        }),
        sampleData({
          monitorId,
          kind: 'test',
          sequence: 3,
          startedTime: new Date(now - 10 * 86_400_000),
          latencyMs: 999,
          baselineLatencyMs: 10,
          gatewayLatencyMs: 900,
        }),
      ],
    })

    const response = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/get',
      payload: { monitorId, windowDays: 3 },
    })
    expect(response.statusCode).toBe(200)
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.analysisWindowDays).toBe(3)
    expect(detail.summary).toMatchObject({
      total: 2,
      success: 1,
      failed: 1,
      successRate: 0.5,
      baselineCount: 1,
      baselineSuccess: 1,
      baselineP50Ms: 12,
      gatewayLatencyAvgMs: 88,
    })
    expect(detail.errors).toEqual([{ code: 'HTTP_502', count: 1 }])
    expect(detail.samples).toHaveLength(3)
    expect(detail.buckets.every((bucket) => bucket.total <= 2)).toBe(true)
  })

  it('runs baseline probes, refreshes them, and subtracts simulated plus baseline latency', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '延迟校正',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        expectedLatencyMs: 25,
        expectedGenerationSpeed: 20,
        intervalMs: 1000,
        baselineRequests: 2,
        baselineRefreshSamples: 2,
        enabled: false,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id

    for (let run = 0; run < 3; run += 1) {
      const sampled = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/sample',
        payload: { monitorId },
      })
      expect(sampled.json<{ data: { started: boolean } }>().data.started).toBe(true)
      await testApp.services.monitor.flush()
    }

    const response = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/get',
      payload: { monitorId },
    })
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.summary.total).toBe(3)
    expect(detail.summary.success).toBe(3)
    expect(detail.summary.baselineCount).toBe(4)
    expect(detail.summary.baselineSuccess).toBe(4)
    expect(detail.summary.baselineP50Ms).not.toBeNull()
    expect(detail.baselineSamples.map((sample) => sample.sequence)).toEqual([0, 1, 2, 3])
    expect(detail.samplesSinceBaseline).toBe(1)
    expect(detail.baselineLatencyMs).not.toBeNull()

    const formal = detail.samples.filter((sample) => sample.kind === 'test')
    expect(formal).toHaveLength(3)
    expect(formal.every((sample) => (
      sample.ok
      && sample.expectedLatencyMs === 25
      && sample.expectedGenerationSpeed === 20
      && sample.outputTokens === 6
      && sample.baselineLatencyMs !== null
      && sample.gatewayLatencyMs !== null
    ))).toBe(true)
    for (const sample of formal) {
      expect(sample.gatewayLatencyMs).toBe(
        Math.max(
          0,
          Math.round((sample.latencyMs ?? 0) - 25 - (sample.baselineLatencyMs ?? 0)),
        ),
      )
      expect(sample.details).toMatchObject({
        simulatedLatencyMs: 25,
        baselineState: sample.sequence === 0 || sample.sequence === 2 ? 'refreshed' : 'reused',
      })
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    expect(baselineRequests).toHaveLength(4)
    expect(baselineRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
  })

  it('advances the fixed grid without backfilling and reconciles stale schedules', async () => {
    const cassette = await testApp.stores.database.cassette.findUniqueOrThrow({
      where: { name: 'openai-chat-agent-cache' },
    })
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '网格调度',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        cassetteId: cassette.id,
        intervalMs: 1000,
        baselineRequests: 1,
        enabled: false,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = new Date()
    const stale = new Date(now.getTime() - 5000)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { enabled: true, nextSampleTime: stale },
    })

    expect(await testApp.services.monitor.dispatchDue(now)).toBe(1)
    await testApp.services.monitor.flush()

    const afterSample = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(afterSample.nextSampleTime).not.toBeNull()
    expect(afterSample.nextSampleTime?.getTime()).toBeGreaterThan(Date.now())

    const reconciledAt = new Date(Date.now() + 10_000)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { nextSampleTime: new Date(reconciledAt.getTime() - 60_000) },
    })
    expect(await testApp.services.monitor.reconcileSchedules(reconciledAt)).toBe(1)
    const reconciled = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(reconciled.nextSampleTime?.getTime()).toBe(reconciledAt.getTime())
  })

  it('keeps referenced protocol endpoints immutable at the database boundary', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '协议入口引用保护',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        intervalMs: 1000,
        baselineRequests: 1,
        enabled: false,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    await expect(
      testApp.stores.database.gatewayEndpoint.delete({ where: { id: openaiEndpointId } }),
    ).rejects.toThrow()
    expect(await testApp.stores.database.monitor.count({ where: { id: monitorId } })).toBe(1)
  })

  it('purges samples beyond the configured retention period', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '留存清理',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = new Date()
    await testApp.stores.database.monitorSample.createMany({
      data: [
        sampleData({
          monitorId,
          kind: 'test',
          sequence: 0,
          startedTime: new Date(now.getTime() - 91 * 86_400_000),
        }),
        sampleData({
          monitorId,
          kind: 'test',
          sequence: 1,
          startedTime: new Date(now.getTime() - 89 * 86_400_000),
        }),
      ],
    })

    expect(await testApp.services.monitor.cleanupExpired(now)).toBe(1)
    const remaining = await testApp.stores.database.monitorSample.findMany({
      where: { monitorId },
      select: { sequence: true },
    })
    expect(remaining.map((sample) => sample.sequence)).toEqual([1])
  })
})
