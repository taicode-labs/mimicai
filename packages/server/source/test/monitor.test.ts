import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { Prisma } from '@prisma/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'
import { observationFixture } from './support/observation-fixtures'

interface MonitorDetailResponse {
  data: {
    id: string
    enabled: boolean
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
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        validityReasons: Array<{ code: string }>
        methodologyVersion: string | null
        gatewayLatency: {
          sampleSize: number
          averageMs: number | null
          p50Ms: number | null
          p95Ms: number | null
        }
        generationSpeedLoss: {
          sampleSize: number
          average: number | null
          p50: number | null
          p95: number | null
        }
        throughputSpeedLoss: {
          sampleSize: number
          average: number | null
          p50: number | null
          p95: number | null
        }
        plan: {
          sampleSize: number
          latencyAvgMs: number | null
          generationSpeedAvg: number | null
          throughputSpeedAvg: number | null
        }
        units: Array<{
          result: {
            validity: 'valid' | 'degraded' | 'invalid'
            validityReasons: Array<{ code: string }>
            counts: {
              formalTotal: number
              formalSuccessful: number
              baselineUsable: number
            }
            gatewayLatency: {
              estimateMs: number
              baselineMeanMs: number | null
              sampleSize: number
              baselineSampleSize: number
            } | null
            speedLoss: {
              generation: { estimate: number } | null
              throughput: { estimate: number } | null
            }
          }
        }>
      }
    }
    buckets: Array<{
      total: number
      baselineP50Ms: number | null
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        gatewayLatency: {
          sampleSize: number
        }
      }
    }>
    errors: Array<{ code: string; count: number }>
    samples: Array<{
      kind: 'baseline' | 'test'
      sequence: number
      scheduledTime: string
      ok: boolean
      latencyMs: number | null
      totalDurationMs: number
      attribution: {
        gatewayLatencyMs: number | null
        validity: 'valid' | 'degraded' | 'invalid'
      } | null
      outputUnits: number | null
      details: Record<string, unknown> | null
    }>
    baselineSamples: Array<{ kind: 'baseline'; sequence: number }>
  }
}

interface TargetRequest {
  readonly baseline: boolean
  readonly url: string
  readonly body: string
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
    requests.push({
      baseline,
      url: request.url ?? '',
      body: rawBody.toString('utf8'),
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
      const planId = request.headers['x-mimicai-plan-id']
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-mimicai-planned': '1',
        'x-mimicai-plan-id': Array.isArray(planId) ? planId.join(',') : planId ?? '',
      })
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
        usage: { prompt_tokens: 2, completion_tokens: 8, total_tokens: 10 },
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

interface SampleInput {
  monitorId: string
  sequence: number
  startedTime: Date
  ok?: boolean
  latencyMs?: number | null
  totalMs?: number
  errorCode?: string | null
}

function observationContext(input: SampleInput) {
  return {
    phase: 'monitor',
    batchId: `monitor-batch-${input.sequence}`,
    stage: 'manual',
    concurrency: 1,
    connectionMode: 'shared-agent',
    protocol: 'openai-chat',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestShapeDigest: 'sha256-monitor-shape',
    requestDigest: `sha256-monitor-request-${input.sequence}`,
  } as const
}

const monitoredPlan = {
  protocol: 'openai-chat',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMs: 25,
    generationSpeed: 20,
    generationDurationMs: 500,
    totalDurationMs: 525,
    inputUnits: 0,
    outputUnits: 10,
  },
} as const

function commonSampleData(input: SampleInput, phase: 'Baseline' | 'Monitor'): Prisma.ObservationCreateManyInput {
  const ok = input.ok ?? true
  const totalMs = input.totalMs ?? input.latencyMs ?? 100
  const context = observationContext(input)
  return observationFixture({
    requestId: `monitor:${input.monitorId}:${phase}:${input.sequence}`,
    scopeKey: `monitor:${input.monitorId}:${phase}:${input.sequence}`,
    source: 'Monitor',
    phase,
    monitorId: input.monitorId,
    sequence: input.sequence,
    scheduledTime: input.startedTime,
    context,
    startedTime: input.startedTime,
    finishedTime: new Date(input.startedTime.getTime() + totalMs),
    requestBytes: 128,
    responseBytes: 64,
    statusCode: ok ? 200 : 500,
    ok,
    latencyMs: input.latencyMs ?? 100,
    totalDurationMs: totalMs,
    errorCode: input.errorCode ?? (ok ? null : 'HTTP_500'),
    plan: phase === 'Monitor' ? monitoredPlan : null,
  })
}

function baselineSampleData(
  input: SampleInput,
): Prisma.ObservationCreateManyInput {
  return commonSampleData(input, 'Baseline')
}

function testSampleData(
  input: SampleInput,
): Prisma.ObservationCreateManyInput {
  const sample = commonSampleData(input, 'Monitor')
  const ok = sample.ok
  return {
    ...sample,
    inputUnits: ok ? 0 : null,
    outputUnits: ok ? 10 : null,
    generationDurationMs: ok ? 500 : null,
    generationSpeed: ok ? 15 : null,
    throughputSpeed: ok ? 12 : null,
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
    const [revision, profile] = await Promise.all([
      testApp.stores.database.datasetRevision.findFirstOrThrow({
        where: { dataset: { name: 'openai-chat-agent-cache' } },
        orderBy: { revisionNumber: 'desc' },
      }),
      testApp.stores.database.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '核心网关实时监控',
        description: '最近七天持续观测',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        cassetteId: revision.id,
        timingProfileId: profile.id,
        intervalMs: 60_000,
        windowDays: 7,
        baselineRequests: 1,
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
        cassetteId: revision.id,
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
      url: `/gateway/delete/${gatewayId}`,
    })
    expect(blocked.statusCode).toBe(400)
    expect(blocked.body).toContain('GATEWAY_IN_USE')

    const removed = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/delete/${monitor.id}`,
    })
    expect(removed.statusCode).toBe(200)
    expect(removed.json<{ data: boolean }>().data).toBe(true)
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
        windowDays: 7,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = Date.now()
    await Promise.all([
      testApp.stores.database.observation.createMany({
        data: [10, 11, 12].map((latencyMs, sequence) => baselineSampleData({
          monitorId,
          sequence,
          startedTime: new Date(now - 50_000 + sequence * 1_000),
          latencyMs,
        })),
      }),
      testApp.stores.database.observation.createMany({
        data: [
          testSampleData({
            monitorId,
            sequence: 0,
            startedTime: new Date(now - 30_000),
            latencyMs: 60,
            totalMs: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 1,
            startedTime: new Date(now - 25_000),
            latencyMs: 61,
            totalMs: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 2,
            startedTime: new Date(now - 20_000),
            latencyMs: 62,
            totalMs: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 3,
            startedTime: new Date(now - 20_000),
            ok: false,
            latencyMs: 90,
            errorCode: 'HTTP_502',
          }),
          testSampleData({
            monitorId,
            sequence: 4,
            startedTime: new Date(now - 10 * 86_400_000),
            latencyMs: 999,
          }),
        ],
      }),
    ])

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}?windowDays=3`,
    })
    expect(response.statusCode).toBe(200)
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.analysisWindowDays).toBe(3)
    expect(detail.summary).toMatchObject({
      total: 4,
      success: 3,
      failed: 1,
      successRate: 0.75,
      baselineCount: 3,
      baselineSuccess: 3,
      baselineP50Ms: 11,
    })
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      counts: {
        formalTotal: 4,
        formalSuccessful: 3,
        baselineUsable: 3,
      },
      gatewayLatency: {
        estimateMs: 25,
        baselineMeanMs: 11,
        sampleSize: 3,
        baselineSampleSize: 3,
      },
    })
    expect(detail.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(0.25, 6)
    expect(detail.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(0.4, 6)
    expect(detail.summary.attribution).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      methodologyVersion: 'mimicai-attribution-v1',
      gatewayLatency: {
        sampleSize: 3,
        averageMs: 25,
        p50Ms: 25,
        p95Ms: 26,
      },
      generationSpeedLoss: {
        sampleSize: 3,
      },
      throughputSpeedLoss: {
        sampleSize: 3,
      },
      plan: {
        sampleSize: 4,
        latencyAvgMs: 25,
        generationSpeedAvg: 20,
        throughputSpeedAvg: 20,
      },
    })
    expect(detail.summary.attribution.generationSpeedLoss.average).toBeCloseTo(0.25, 10)
    expect(detail.summary.attribution.generationSpeedLoss.p50).toBeCloseTo(0.25, 10)
    expect(detail.summary.attribution.generationSpeedLoss.p95).toBeCloseTo(0.25, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.average).toBeCloseTo(0.4, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.p50).toBeCloseTo(0.4, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.p95).toBeCloseTo(0.4, 10)
    const storedWindow = await testApp.stores.database.analysisResult.findFirstOrThrow({
      where: { monitorId, subjectKind: 'MonitorWindow' },
    })
    expect(storedWindow).toMatchObject({
      validity: 'Valid',
      methodologyVersion: 'mimicai-attribution-v1',
      gatewayLatencyMs: 25,
      formalSampleSize: 3,
      baselineSampleSize: 3,
      result: {
        validity: 'valid',
        gatewayLatency: {
          sampleSize: 3,
          averageMs: 25,
        },
        plan: {
          sampleSize: 4,
          latencyAvgMs: 25,
          generationSpeedAvg: 20,
          throughputSpeedAvg: 20,
        },
      },
    })
    expect(storedWindow.generationSpeedLoss).toBeCloseTo(0.25, 10)
    expect(storedWindow.throughputSpeedLoss).toBeCloseTo(0.4, 10)
    expect(detail.errors).toEqual([{ code: 'HTTP_502', count: 1 }])
    const formalSamples = detail.samples.filter((sample) => sample.kind === 'test')
    expect(formalSamples.map((sample) => sample.attribution?.gatewayLatencyMs)).toEqual([
      null,
      26,
      25,
      24,
    ])
    expect(formalSamples[1]?.attribution?.validity).toBe('valid')
    expect(detail.samples).toHaveLength(7)
    expect(detail.buckets.every((bucket) => bucket.total <= 4)).toBe(true)
    expect(detail.buckets.some((bucket) => (
      bucket.total === 0
      && bucket.attribution.validity === 'invalid'
      && bucket.attribution.gatewayLatency.sampleSize === 0
    ))).toBe(true)
  })

  it('probes before every sample and preserves baseline and immutable plan facts', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '延迟校正',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        prompt: 'stable monitor probe',
        expectedLatencyMs: 25,
        expectedGenerationSpeed: 20,
        intervalMs: 1000,
        baselineRequests: 3,
        enabled: false,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id

    for (let run = 0; run < 3; run += 1) {
      const sampled = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/sample/${monitorId}`,
      })
      expect(sampled.json<{ data: { started: boolean } }>().data.started).toBe(true)
      await testApp.services.monitor.flush()
    }

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.summary.total).toBe(3)
    expect(detail.summary.success).toBe(3)
    expect(detail.summary.baselineCount).toBe(9)
    expect(detail.summary.baselineSuccess).toBe(9)
    expect(detail.summary.baselineP50Ms).not.toBeNull()
    expect(detail.baselineSamples).toHaveLength(9)
    expect(detail.baselineSamples[0]?.sequence).toBe(0)
    expect(detail.baselineSamples.at(-1)?.sequence).toBe(8)
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.summary.attribution.units[0]?.result.validity).toBe('valid')

    const formal = detail.samples.filter((sample) => sample.kind === 'test')
    expect(formal).toHaveLength(3)
    expect(formal.every((sample) => (
      sample.ok
      && sample.outputUnits === 8
      && sample.totalDurationMs > 0
      && sample.attribution !== null
      && sample.attribution.validity === 'valid'
      && sample.attribution.gatewayLatencyMs !== null
      && sample.details?.planAssociationValid === true
    ))).toBe(true)
    for (const sample of formal) {
      expect(sample.details).toMatchObject({
        baselineState: 'refreshed',
        baselineExpectedCount: 3,
        baselineSampleCount: 3,
        baselineSuccessfulCount: 3,
        baselineFailedCount: 0,
        plan: {
          streaming: true,
          associationValid: true,
          timing: {
            latencyMs: 25,
            generationSpeed: 20,
            outputUnits: 8,
          },
        },
      })
      expect(sample.details?.contextDigest).toBeTypeOf('string')
      expect(sample.details?.baselineBatchId).toBeTypeOf('string')
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    const formalRequests = target.requests.filter((request) => !request.baseline)
    expect(baselineRequests).toHaveLength(9)
    expect(formalRequests).toHaveLength(3)
    expect(baselineRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    expect(formalRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    for (let batch = 0; batch < 3; batch += 1) {
      const batchBodies = target.requests
        .slice(batch * 4, batch * 4 + 4)
        .map((request) => request.body)
      expect(new Set(batchBodies).size).toBe(1)
    }
  })

  it('advances the fixed grid without backfilling and reconciles stale schedules', async () => {
    const revision = await testApp.stores.database.datasetRevision.findFirstOrThrow({
      where: { dataset: { name: 'openai-chat-agent-cache' } },
      orderBy: { revisionNumber: 'desc' },
    })
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '网格调度',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        cassetteId: revision.id,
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

  it('schedules an immediate sample for every enabled monitor on service startup', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        name: '启动基线重置',
        gatewayEndpointId: openaiEndpointId,
        model: 'mimicai-demo',
        baselineRequests: 1,
        enabled: true,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: {
        nextSampleTime: new Date(Date.now() + 60_000),
      },
    })
    const startedAt = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(startedAt)).toBe(1)
    const reset = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(reset.nextSampleTime?.getTime()).toBe(startedAt.getTime())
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
    await testApp.stores.database.observation.createMany({
      data: [
        testSampleData({
          monitorId,
          sequence: 0,
          startedTime: new Date(now.getTime() - 91 * 86_400_000),
        }),
        testSampleData({
          monitorId,
          sequence: 1,
          startedTime: new Date(now.getTime() - 89 * 86_400_000),
        }),
      ],
    })

    expect(await testApp.services.monitor.cleanupExpired(now)).toBe(1)
    const remaining = await testApp.stores.database.observation.findMany({
      where: { monitorId, phase: 'Monitor' },
      select: { sequence: true },
    })
    expect(remaining.map((sample) => sample.sequence)).toEqual([1])
  })
})
