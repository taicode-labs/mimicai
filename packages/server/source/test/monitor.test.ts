import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import { BUILTIN_SELF_MONITOR_ID } from '@root/stores/database/seeds/builtin-monitors'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'
import {
  createObservationFixtures,
  observationFixture,
} from './support/observation-fixtures'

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
      baselineP50Milliseconds: number | null
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        validityReasons: Array<{ code: string }>
        methodologyVersion: string | null
        gatewayLatency: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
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
          latencyAverageMilliseconds: number | null
          generationSpeedAverage: number | null
          throughputSpeedAverage: number | null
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
              estimateMilliseconds: number
              baselineMeanMilliseconds: number | null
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
      baselineP50Milliseconds: number | null
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        gatewayLatency: {
          sampleSize: number
        }
      }
    }>
    errors: Array<{ code: string; count: number }>
    monitorSamples: Array<{
      phase: 'monitor'
      trigger: 'manual' | 'schedule'
      sequence: number
      scheduledTime: string
      succeeded: boolean
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      attribution: {
        gatewayLatencyMilliseconds: number | null
        validity: 'valid' | 'degraded' | 'invalid'
      } | null
      outputUnits: number | null
      details: Record<string, unknown> | null
    }>
    baselineSamples: Array<{ phase: 'baseline'; sequence: number }>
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
  succeeded?: boolean
  latencyMilliseconds?: number | null
  totalDurationMilliseconds?: number
  errorCode?: string | null
  trigger?: 'manual' | 'schedule'
}

interface MonitorSpecificationOptions {
  model?: string
  prompt?: string
  datasetRevisionId?: string
  timingPresetId?: string
  expectedLatencyMilliseconds?: number
  expectedGenerationSpeed?: number
  baselineRequests?: number
  probeRequestsPerBatch?: number
}

function monitorCreatePayload(name: string, gatewayEndpointId: string, options: MonitorSpecificationOptions = {}): Record<string, unknown> {
  return {
    name,
    experimentSpecification: {
      gatewayEndpointId,
      ...(options.datasetRevisionId === undefined
        ? {}
        : { datasetRevisionId: options.datasetRevisionId }),
      requestConfiguration: {
        model: options.model ?? 'mimicai-demo',
        ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
      },
      measurementConfiguration: {
        ...(options.timingPresetId === undefined
          ? {}
          : { timingPresetId: options.timingPresetId }),
        ...(options.expectedLatencyMilliseconds === undefined
          ? {}
          : { expectedLatencyMilliseconds: options.expectedLatencyMilliseconds }),
        ...(options.expectedGenerationSpeed === undefined
          ? {}
          : { expectedGenerationSpeed: options.expectedGenerationSpeed }),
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

function observationContext(input: SampleInput) {
  return {
    phase: 'monitor',
    batchId: `monitor-batch-${input.sequence}`,
    stage: 'monitor',
    concurrency: 1,
    connectionMode: 'shared-agent',
    protocol: 'openai-chat',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestDigest: 'sha256-monitor-request',
  } as const
}

const monitoredPlan = {
  protocol: 'openai-chat',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMilliseconds: 25,
    generationSpeed: 20,
    generationDurationMilliseconds: 500,
    totalDurationMilliseconds: 525,
    inputUnits: 0,
    outputUnits: 10,
  },
} as const

function commonSampleData(input: SampleInput, phase: 'Baseline' | 'Monitor'): ReturnType<typeof observationFixture> {
  const succeeded = input.succeeded ?? true
  const totalDurationMilliseconds = input.totalDurationMilliseconds ?? input.latencyMilliseconds ?? 100
  const context = observationContext(input)
  return observationFixture({
    requestId: `monitor:${input.monitorId}:${phase}:${input.sequence}`,
    scopeKey: `monitor:${input.monitorId}:${phase}:${input.sequence}`,
    source: 'Monitor',
    phase,
    trigger: input.trigger ?? 'manual',
    monitorId: input.monitorId,
    sequence: input.sequence,
    scheduledTime: input.startedTime,
    context,
    startedTime: input.startedTime,
    finishedTime: new Date(input.startedTime.getTime() + totalDurationMilliseconds),
    requestBytes: 128,
    responseBytes: 64,
    statusCode: succeeded ? 200 : 500,
    succeeded,
    latencyMilliseconds: input.latencyMilliseconds ?? 100,
    totalDurationMilliseconds: totalDurationMilliseconds,
    errorCode: input.errorCode ?? (succeeded ? null : 'HTTP_500'),
    plan: phase === 'Monitor' ? monitoredPlan : null,
  })
}

function baselineSampleData(
  input: SampleInput,
): ReturnType<typeof observationFixture> {
  return commonSampleData(input, 'Baseline')
}

function testSampleData(
  input: SampleInput,
): ReturnType<typeof observationFixture> {
  const sample = commonSampleData(input, 'Monitor')
  const ok = sample.succeeded
  return {
    ...sample,
    usage: ok
      ? {
          create: {
            inputUnits: 0,
            outputUnits: 10,
            generationSpeed: 15,
            throughputSpeed: 12,
          },
        }
      : undefined,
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
    await testApp.stores.database.monitor.delete({
      where: { id: BUILTIN_SELF_MONITOR_ID },
    })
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
    const [revision, timingPreset] = await Promise.all([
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
        ...monitorCreatePayload('核心网关实时监控', openaiEndpointId, {
          datasetRevisionId: revision.id,
          timingPresetId: timingPreset.id,
          baselineRequests: 1,
        }),
        description: '最近七天持续观测',
        intervalMilliseconds: 60_000,
        windowDays: 7,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitor = created.json<{
      data: {
        id: string
        experimentSpecification: {
          gatewayEndpoint: { protocol: string }
          resolvedPath: string
        }
      }
    }>().data
    expect(monitor).toMatchObject({
      experimentSpecification: {
        gatewayEndpoint: { protocol: 'openai-chat' },
        resolvedPath: '/v1/chat/completions',
      },
    })

    const duplicate = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: monitorCreatePayload('核心网关实时监控', openaiEndpointId),
    })
    expect(duplicate.statusCode).toBe(400)
    expect(duplicate.body).toContain('MONITOR_NAME_EXISTS')

    const mismatch = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: monitorCreatePayload('协议不一致', anthropicEndpointId, {
        datasetRevisionId: revision.id,
      }),
    })
    expect(mismatch.statusCode).toBe(400)
    expect(mismatch.body).toContain('PROTOCOL_DATASET_REVISION_MISMATCH')

    const missingPreset = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: monitorCreatePayload('缺失时延预设', openaiEndpointId, {
        timingPresetId: 'missing-timing-preset',
      }),
    })
    expect(missingPreset.statusCode).toBe(400)
    expect(missingPreset.body).toContain('TIMING_PRESET_NOT_FOUND')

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
          ...monitorCreatePayload(
            `removed-monitor-field-${Object.keys(removed)[0]}`,
            openaiEndpointId,
          ),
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
        ...monitorCreatePayload('窗口统计', openaiEndpointId),
        windowDays: 7,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = Date.now()
    await Promise.all([
      createObservationFixtures(
        testApp.stores.database,
        [10, 11, 12].map((latencyMilliseconds, sequence) => baselineSampleData({
          monitorId,
          sequence,
          startedTime: new Date(now - 50_000 + sequence * 1_000),
          latencyMilliseconds,
        })),
      ),
      createObservationFixtures(
        testApp.stores.database,
        [
          testSampleData({
            monitorId,
            sequence: 0,
            startedTime: new Date(now - 30_000),
            latencyMilliseconds: 60,
            totalDurationMilliseconds: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 1,
            startedTime: new Date(now - 25_000),
            latencyMilliseconds: 61,
            totalDurationMilliseconds: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 2,
            startedTime: new Date(now - 20_000),
            latencyMilliseconds: 62,
            totalDurationMilliseconds: 525,
          }),
          testSampleData({
            monitorId,
            sequence: 3,
            startedTime: new Date(now - 20_000),
            succeeded: false,
            latencyMilliseconds: 90,
            errorCode: 'HTTP_502',
          }),
          testSampleData({
            monitorId,
            sequence: 4,
            startedTime: new Date(now - 10 * 86_400_000),
            latencyMilliseconds: 999,
          }),
        ],
      ),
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
      baselineP50Milliseconds: 11,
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
        estimateMilliseconds: 25,
        baselineMeanMilliseconds: 11,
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
        averageMilliseconds: 25,
        p50Milliseconds: 25,
        p95Milliseconds: 26,
      },
      generationSpeedLoss: {
        sampleSize: 3,
      },
      throughputSpeedLoss: {
        sampleSize: 3,
      },
      plan: {
        sampleSize: 4,
        latencyAverageMilliseconds: 25,
        generationSpeedAverage: 20,
        throughputSpeedAverage: 20,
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
      include: {
        gatewayLatency: true,
        generationSpeedLoss: true,
        throughputSpeedLoss: true,
        validityReasons: true,
      },
    })
    expect(storedWindow).toMatchObject({
      validity: 'Valid',
      methodologyVersion: 'mimicai-attribution-v1',
      result: {
        validity: 'valid',
        gatewayLatency: {
          sampleSize: 3,
          averageMilliseconds: 25,
        },
        plan: {
          sampleSize: 4,
          latencyAverageMilliseconds: 25,
          generationSpeedAverage: 20,
          throughputSpeedAverage: 20,
        },
      },
    })
    expect(storedWindow.gatewayLatency).toMatchObject({
      estimateMilliseconds: 25,
      formalSampleSize: 3,
      baselineSampleSize: 3,
      baselineMeanMilliseconds: 11,
    })
    expect(storedWindow.generationSpeedLoss?.estimateRatio).toBeCloseTo(0.25, 10)
    expect(storedWindow.throughputSpeedLoss?.estimateRatio).toBeCloseTo(0.4, 10)
    expect(storedWindow.validityReasons).toEqual([])
    expect(detail.errors).toEqual([{ code: 'HTTP_502', count: 1 }])
    expect(detail.monitorSamples.map((sample) => sample.attribution?.gatewayLatencyMilliseconds)).toEqual([
      null,
      26,
      25,
      24,
    ])
    expect(detail.monitorSamples[1]?.attribution?.validity).toBe('valid')
    expect(detail.monitorSamples).toHaveLength(4)
    expect(detail.buckets.every((bucket) => bucket.total <= 4)).toBe(true)
    expect(detail.buckets.some((bucket) => (
      bucket.total === 0
      && bucket.attribution.validity === 'invalid'
      && bucket.attribution.gatewayLatency.sampleSize === 0
    ))).toBe(true)
  })

  it('serves monitor lists from a compact projection with coverage, gaps, and trend', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('列表投影', openaiEndpointId),
        windowDays: 1,
        intervalMilliseconds: 1000,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = Date.now()
    const intervalStart = new Date(now - 9_500)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: {
        enabled: true,
        nextSampleTime: new Date(now + 1_000),
      },
    })
    await testApp.stores.database.monitorScheduleInterval.create({
      data: {
        monitorId,
        startTime: intervalStart,
        intervalMilliseconds: 1_000,
      },
    })
    await testApp.stores.database.monitorGap.create({
      data: {
        monitorId,
        startTime: new Date(now - 2_000),
        endTime: new Date(now - 1_000),
        reason: 'target_unavailable',
        errorCode: 'CONNECT_TIMEOUT',
      },
    })
    await createObservationFixtures(
      testApp.stores.database,
      [
        ...[10, 11, 12].map((latencyMilliseconds, sequence) => baselineSampleData({
          monitorId,
          sequence,
          startedTime: new Date(now - 9_000 + sequence * 100),
          latencyMilliseconds,
          trigger: 'schedule',
        })),
        ...[0, 1, 2, 3, 4, 5, 6].map((sequence) => testSampleData({
          monitorId,
          sequence,
          startedTime: new Date(now - 8_000 + sequence * 1_000),
          latencyMilliseconds: 60 + sequence,
          totalDurationMilliseconds: 525,
          trigger: 'schedule',
        })),
        ...[7, 8].map((sequence) => testSampleData({
          monitorId,
          sequence,
          startedTime: new Date(now - 1_500 + (sequence - 7) * 200),
          latencyMilliseconds: 70,
          totalDurationMilliseconds: 525,
          trigger: 'manual',
        })),
      ],
    )

    const first = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/list',
      payload: {},
    })
    expect(first.statusCode).toBe(200)
    const firstItem = first.json<{
      data: {
        list: Array<{
          id: string
          summary: { total: number; success: number }
          conclusion: {
            validity: string
            formal: { total: number }
          }
          coverage: {
            expected: number
            observed: number
            manual: number
            missed: number
            rate: number | null
            gaps: Array<{ reason: string; errorCode: string | null }>
          }
          trend: Array<{
            total: number
            validity: string
            gatewayLatencyMilliseconds: number | null
            generationSpeedLoss: number | null
            throughputSpeedLoss: number | null
          }>
        }>
      }
    }>().data.list.find((item) => item.id === monitorId)
    expect(firstItem).toMatchObject({
      id: monitorId,
      summary: {
        total: 9,
        success: 9,
      },
      conclusion: {
        validity: 'valid',
        formal: {
          total: 9,
        },
      },
      coverage: {
        observed: 7,
        manual: 2,
        gaps: [
          {
            reason: 'target_unavailable',
            errorCode: 'CONNECT_TIMEOUT',
          },
        ],
      },
    })
    expect(firstItem?.coverage.expected).toBeGreaterThanOrEqual(9)
    expect(firstItem?.coverage.missed).toBe(
      (firstItem?.coverage.expected ?? 0) - 7,
    )
    expect(firstItem?.coverage.rate).toBeGreaterThan(0)
    expect(firstItem?.trend.length).toBeGreaterThan(0)
    expect(firstItem?.trend.some((bucket) => bucket.total > 0)).toBe(true)

    const projection = await testApp.stores.database.monitorListProjection.findUniqueOrThrow({
      where: { monitorId },
    })
    expect(projection.windowDays).toBe(1)
    expect(projection.summary).toMatchObject({
      total: 9,
    })
    expect(projection.coverage).toMatchObject({
      observed: 7,
      manual: 2,
    })
    expect(Array.isArray(projection.trend)).toBe(true)

    await testApp.stores.database.observation.deleteMany({ where: { monitorId } })
    const second = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/list',
      payload: {},
    })
    const secondItem = second.json<{
      data: { list: Array<{ id: string; summary: { total: number } }> }
    }>().data.list.find((item) => item.id === monitorId)
    expect(secondItem?.summary.total).toBe(9)
  })

  it('fills the startup baseline, then probes before every subsequent sample', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('延迟校正', openaiEndpointId, {
          prompt: 'stable monitor probe',
          expectedLatencyMilliseconds: 25,
          expectedGenerationSpeed: 20,
          baselineRequests: 2,
          probeRequestsPerBatch: 1,
        }),
        intervalMilliseconds: 1000,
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
    expect(detail.summary.baselineCount).toBe(4)
    expect(detail.summary.baselineSuccess).toBe(4)
    expect(detail.summary.baselineP50Milliseconds).not.toBeNull()
    expect(detail.baselineSamples).toHaveLength(4)
    expect(detail.baselineSamples[0]?.sequence).toBe(0)
    expect(detail.baselineSamples.at(-1)?.sequence).toBe(3)
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.summary.attribution.units[0]?.result.validity).toBe('degraded')
    expect(detail.summary.attribution.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('BASELINE_SAMPLE_SIZE_LOW')

    const formal = [...detail.monitorSamples]
      .sort((left, right) => left.sequence - right.sequence)
    expect(formal).toHaveLength(3)
    expect(formal.every((sample) => (
      sample.succeeded
      && sample.outputUnits === 8
      && sample.totalDurationMilliseconds > 0
      && sample.attribution !== null
      && sample.attribution.validity === 'degraded'
      && sample.attribution.gatewayLatencyMilliseconds !== null
      && sample.details?.planAssociationValid === true
    ))).toBe(true)
    const expectedBaselineCounts = [2, 1, 1]
    for (const [index, sample] of formal.entries()) {
      expect(sample.details).toMatchObject({
        baselineState: 'refreshed',
        baselinePolicy: index === 0 ? 'startup' : 'interspersed',
        baselineTargetCount: 2,
        baselinePerBatchCount: 1,
        baselineRetainedCount: index === 0 ? 0 : index === 1 ? 2 : 3,
        baselineExpectedCount: expectedBaselineCounts[index],
        baselineSampleCount: expectedBaselineCounts[index],
        baselineSuccessfulCount: expectedBaselineCounts[index],
        baselineFailedCount: 0,
        plan: {
          streaming: true,
          associationValid: true,
          timing: {
            latencyMilliseconds: 25,
            generationSpeed: 20,
            outputUnits: 8,
          },
        },
      })
      expect(sample.details?.contextDigest).toBeTypeOf('string')
      expect(sample.details?.baselineBatchId).toBeTypeOf('string')
      expect(sample.details?.baselineEpochStartTime).toBeTypeOf('string')
    }

    const baselineRequests = target.requests.filter((request) => request.baseline)
    const formalRequests = target.requests.filter((request) => !request.baseline)
    expect(baselineRequests).toHaveLength(4)
    expect(formalRequests).toHaveLength(3)
    expect(baselineRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    expect(formalRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    let requestOffset = 0
    for (const baselineCount of expectedBaselineCounts) {
      const batchRequestCount = baselineCount + 1
      const batchBodies = target.requests
        .slice(requestOffset, requestOffset + batchRequestCount)
        .map((request) => request.body)
      expect(new Set(batchBodies).size).toBe(1)
      requestOffset += batchRequestCount
    }
    const gateway = await testApp.stores.database.gateway.findUniqueOrThrow({
      where: { id: gatewayId },
      select: { lastUsedTime: true },
    })
    expect(gateway.lastUsedTime).not.toBeNull()
  })

  it('shares one measurement unit across scheduled and manual samples while keeping triggers distinct', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('触发方式与实验单元', openaiEndpointId, {
          prompt: 'shared monitor context',
          baselineRequests: 2,
          probeRequestsPerBatch: 1,
        }),
        intervalMilliseconds: 60_000,
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const scheduledTime = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(scheduledTime)).toBe(1)
    expect(await testApp.services.monitor.dispatchDue(scheduledTime)).toBe(1)
    await testApp.services.monitor.flush()
    expect(await testApp.services.monitor.sampleNow(monitorId)).toEqual({ started: true })
    await testApp.services.monitor.flush()

    const [baselineRows, monitorRows] = await Promise.all([
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Baseline' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Monitor' },
        orderBy: { sequence: 'asc' },
      }),
    ])
    expect(baselineRows).toHaveLength(3)
    expect(baselineRows.map((row) => row.trigger)).toEqual(['schedule', 'schedule', 'manual'])
    expect(monitorRows.map((row) => row.trigger)).toEqual(['schedule', 'manual'])
    expect([...baselineRows, ...monitorRows].every((row) => row.stage === 'monitor')).toBe(true)
    expect(new Set([...baselineRows, ...monitorRows].map((row) => row.contextDigest)).size).toBe(1)

    const detailResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const detail = detailResponse.json<MonitorDetailResponse>().data
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.monitorSamples.map((sample) => sample.trigger).sort()).toEqual(['manual', 'schedule'])

    const listResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/list',
      payload: {},
    })
    const listed = listResponse.json<{
      data: {
        list: Array<{
          id: string
          coverage: { observed: number; manual: number }
        }>
      }
    }>().data.list.find((item) => item.id === monitorId)
    expect(listed?.coverage).toMatchObject({ observed: 1, manual: 1 })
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
        ...monitorCreatePayload('网格调度', openaiEndpointId, {
          datasetRevisionId: revision.id,
          baselineRequests: 1,
        }),
        intervalMilliseconds: 1000,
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

    const reconciledTime = new Date(Date.now() + 10_000)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { nextSampleTime: new Date(reconciledTime.getTime() - 60_000) },
    })
    expect(await testApp.services.monitor.reconcileSchedules(reconciledTime)).toBe(1)
    const reconciled = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(reconciled.nextSampleTime?.getTime()).toBe(reconciledTime.getTime())
    const gaps = await testApp.stores.database.monitorGap.findMany({
      where: { monitorId },
      orderBy: { startTime: 'asc' },
    })
    const reconciledGaps = gaps.filter((gap) => gap.reason === 'schedule_reconciled')
    expect(reconciledGaps).toHaveLength(1)
    expect(reconciledGaps[0]).toMatchObject({
      reason: 'schedule_reconciled',
    })
    expect(reconciledGaps[0]?.startTime.getTime()).toBe(reconciledTime.getTime() - 60_000)
    expect(reconciledGaps[0]?.endTime.getTime()).toBe(reconciledTime.getTime())
    expect(gaps.some((gap) => gap.reason === 'sampling_overrun')).toBe(true)
  })

  it('opens and closes schedule intervals when enabling or changing the sampling interval', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('调度区间', openaiEndpointId),
        intervalMilliseconds: 2_000,
        enabled: false,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id

    const enabled = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { enabled: true, intervalMilliseconds: 2_000 },
    })
    expect(enabled.statusCode).toBe(200)
    let intervals = await testApp.stores.database.monitorScheduleInterval.findMany({
      where: { monitorId },
      orderBy: { startTime: 'asc' },
    })
    expect(intervals).toHaveLength(1)
    expect(intervals[0]).toMatchObject({
      intervalMilliseconds: 2_000,
      endTime: null,
    })

    const changed = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { intervalMilliseconds: 5_000 },
    })
    expect(changed.statusCode).toBe(200)
    intervals = await testApp.stores.database.monitorScheduleInterval.findMany({
      where: { monitorId },
      orderBy: { startTime: 'asc' },
    })
    expect(intervals).toHaveLength(2)
    expect(intervals[0]).toMatchObject({
      intervalMilliseconds: 2_000,
    })
    expect(intervals[0]?.endTime).not.toBeNull()
    expect(intervals[1]).toMatchObject({
      intervalMilliseconds: 5_000,
      endTime: null,
    })

    const disabled = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/update/${monitorId}`,
      payload: { enabled: false },
    })
    expect(disabled.statusCode).toBe(200)
    intervals = await testApp.stores.database.monitorScheduleInterval.findMany({
      where: { monitorId },
      orderBy: { startTime: 'asc' },
    })
    expect(intervals.every((interval) => interval.endTime !== null)).toBe(true)
  })

  it('schedules an immediate sample for every enabled monitor on service startup', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('启动基线重置', openaiEndpointId, {
          baselineRequests: 1,
        }),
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
    const startedTime = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(startedTime)).toBe(1)
    const reset = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(reset.nextSampleTime?.getTime()).toBe(startedTime.getTime())
  })

  it('replenishes startup baseline after service restart and then only adds configured batch probes', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('重启基线补足', openaiEndpointId, {
          prompt: 'restart baseline probe',
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 50,
          baselineRequests: 2,
          probeRequestsPerBatch: 1,
        }),
        intervalMilliseconds: 60_000,
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const startedTime = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(startedTime)).toBe(1)
    expect(await testApp.services.monitor.dispatchDue(startedTime)).toBe(1)
    await testApp.services.monitor.flush()

    const afterFirst = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      select: { nextSampleTime: true },
    })
    expect(afterFirst.nextSampleTime).not.toBeNull()
    const secondScheduledTime = afterFirst.nextSampleTime
    if (secondScheduledTime === null) throw new Error('second schedule missing')
    expect(await testApp.services.monitor.dispatchDue(secondScheduledTime)).toBe(1)
    await testApp.services.monitor.flush()

    await new Promise((resolve) => setTimeout(resolve, 5))
    const restartedTime = new Date()
    expect(await testApp.services.monitor.scheduleEnabledMonitors(restartedTime)).toBe(1)
    expect(await testApp.services.monitor.dispatchDue(restartedTime)).toBe(1)
    await testApp.services.monitor.flush()

    const [baseline, formal] = await Promise.all([
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Baseline' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Monitor' },
        orderBy: { sequence: 'asc' },
      }),
    ])
    expect(baseline).toHaveLength(5)
    expect(formal).toHaveLength(3)
    const metadata = formal.map((row) => row.metadata as Record<string, unknown>)
    expect(metadata.map((item) => ({
      baselinePolicy: item.baselinePolicy,
      baselineRetainedCount: item.baselineRetainedCount,
      baselineExpectedCount: item.baselineExpectedCount,
      baselineEpochStartTime: item.baselineEpochStartTime,
    }))).toEqual([
      {
        baselinePolicy: 'startup',
        baselineRetainedCount: 0,
        baselineExpectedCount: 2,
        baselineEpochStartTime: startedTime.toISOString(),
      },
      {
        baselinePolicy: 'interspersed',
        baselineRetainedCount: 2,
        baselineExpectedCount: 1,
        baselineEpochStartTime: startedTime.toISOString(),
      },
      {
        baselinePolicy: 'startup',
        baselineRetainedCount: 0,
        baselineExpectedCount: 2,
        baselineEpochStartTime: restartedTime.toISOString(),
      },
    ])
  })

  it('keeps referenced protocol endpoints immutable at the database boundary', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('协议入口引用保护', openaiEndpointId, {
          baselineRequests: 1,
        }),
        intervalMilliseconds: 1000,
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
      payload: monitorCreatePayload('留存清理', openaiEndpointId),
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = new Date()
    await createObservationFixtures(
      testApp.stores.database,
      [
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
    )

    expect(await testApp.services.monitor.cleanupExpired(now)).toBe(1)
    const remaining = await testApp.stores.database.observation.findMany({
      where: { monitorId, phase: 'Monitor' },
      select: { sequence: true },
    })
    expect(remaining.map((sample) => sample.sequence)).toEqual([1])
  })
})
