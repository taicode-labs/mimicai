import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import {
  createObservationFixtures,
  observationFixture,
} from '@modules/observation/observation.fixtures'
import {
  inferProtocolFromPath,
  inspectProtocolRequest,
  requireProtocolAdapter,
} from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { waitForMonitorAnalysisRefreshes } from './projection'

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
      availability: {
        total: number
        success: number
        failed: number
        successRate: number | null
      }
      gatewayProbeCount: number
      gatewayProbeSuccess: number
      mimicaiProbeCount: number
      mimicaiProbeSuccess: number
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        validityReasons: Array<{ code: string }>
        methodologyVersion: string | null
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
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        gatewayEmptyLatency: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        gatewayPayloadLatency: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        gatewayLatency: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        gatewayDuration: {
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
              formalUsable: number
              comparisonTotal: number
              comparisonComplete: number
              gatewayProbeTotal: number
              gatewayProbeSuccessful: number
              mimicaiProbeTotal: number
              mimicaiProbeSuccessful: number
            }
            mimicaiServiceLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayEmptyLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayPayloadLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayDuration: {
              estimateMilliseconds: number
              sampleSize: number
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
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        gatewayLatency: {
          sampleSize: number
        }
        gatewayDuration: {
          sampleSize: number
        }
      }
    }>
    errors: Array<{ code: string; count: number }>
  }
}

interface MonitorSampleSummaryResponse {
  data: {
    total: number
    list: Array<{
      id: string
      phase: 'monitor' | 'probe'
      trigger: 'manual' | 'schedule'
      sequence: number
      sampleSequence: number | null
      scheduledTime: string
      succeeded: boolean
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      requestProtocol: string
      responseSource: 'generated' | 'sample' | 'emptyTask' | null
      expectedResponseProtocol: string | null
      responseProtocol: string | null
      attributionStatus: 'valid' | 'degraded' | 'invalid' | 'unavailable' | 'not_applicable'
      gatewayLatencyMilliseconds: number | null
      gatewayDurationMilliseconds: number | null
      mimicaiServiceLatencyMilliseconds: number | null
      gatewayEmptyLatencyMilliseconds: number | null
      gatewayPayloadLatencyMilliseconds: number | null
      outputUnits: number | null
      comparisonGroupId: string | null
      probeEndpoint: 'gateway' | 'mimicai' | null
      probePurpose: 'startup' | 'measurement' | null
    }>
  }
}

interface MonitorSampleDetailResponse {
  data: MonitorSampleSummaryResponse['data']['list'][number] & {
    attribution: {
      mimicaiServiceLatencyMilliseconds: number | null
      gatewayEmptyLatencyMilliseconds: number | null
      gatewayPayloadLatencyMilliseconds: number | null
      gatewayLatencyMilliseconds: number | null
      gatewayDurationMilliseconds: number | null
      validity: 'valid' | 'degraded' | 'invalid'
    } | null
    details: Record<string, unknown> | null
  }
}

interface TargetRequest {
  readonly emptyTask: boolean
  readonly url: string
  readonly body: string
}

function startTargetServer(upstreamUrl: string): Promise<{
  url: string
  requests: TargetRequest[]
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

  const requests: TargetRequest[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const rawBody = Buffer.concat(chunks)
    const path = (request.url ?? '').split('?')[0]!
    const protocol = inferProtocolFromPath(path)
    let body: unknown = {}
    try {
      body = JSON.parse(rawBody.toString('utf8')) as unknown
    } catch {
      body = {}
    }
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
      emptyTask,
      url: request.url ?? '',
      body: rawBody.toString('utf8'),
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

    setTimeout(() => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
      })
      response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-monitor-target',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' }, finish_reason: null }],
      })}\n\n`)
      // 尾部帧延后发送，模拟真实网关存在可观测的生成阶段。
      setTimeout(() => {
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
      }, 400)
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
  comparisonGroupId?: string | null
  probeEndpoint?: 'TargetGateway' | 'MimicaiService' | null
  succeeded?: boolean
  latencyMilliseconds?: number | null
  totalDurationMilliseconds?: number
  errorCode?: string | null
  trigger?: 'manual' | 'schedule'
}

interface MonitorSpecificationOptions {
  model?: string
  prompt?: string
  requestDatasetRevisionId?: string
  responseSource?: 'generated' | 'sample'
  responseSampleId?: string | null
  timingPresetId?: string
  expectedLatencyMilliseconds?: number
  expectedGenerationSpeed?: number
  startupComparisonGroupCount?: number
}

function monitorCreatePayload(name: string, gatewayEndpointId: string, options: MonitorSpecificationOptions = {}): Record<string, unknown> {
  return {
    name,
    testSpecification: {
      gatewayEndpointId,
      ...(options.requestDatasetRevisionId === undefined
        ? {}
        : { requestDatasetRevisionId: options.requestDatasetRevisionId }),
      ...(options.responseSource === undefined
        ? {}
        : { responseSource: options.responseSource }),
      ...(options.responseSampleId === undefined
        ? {}
        : { responseSampleId: options.responseSampleId }),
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
        ...(options.startupComparisonGroupCount === undefined
          ? {}
          : { startupComparisonGroupCount: options.startupComparisonGroupCount }),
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
    connectionMode: 'fresh-connection',
    protocol: 'openai-chat-completions',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestDigest: 'sha256-monitor-request',
  } as const
}

const monitoredPlan = {
  source: 'generated',
  requestProtocol: 'openai-chat-completions',
  expectedResponseProtocol: null,
  responseProtocol: 'openai-chat-completions',
  streaming: true,
  associationValid: true,
  timing: {
    latencyMilliseconds: 25,
    generationSpeed: 20,
    generationDurationMilliseconds: 500,
    totalDurationMilliseconds: 525,
    inputUnits: 5,
    outputUnits: 10,
  },
} as const

function commonSampleData(input: SampleInput, phase: 'Probe' | 'Monitor'): ReturnType<typeof observationFixture> {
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
    comparisonGroupId: input.comparisonGroupId ?? null,
    probeEndpoint: input.probeEndpoint ?? null,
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
    inputUnits: phase === 'Monitor' && succeeded ? 5 : null,
    outputUnits: phase === 'Monitor' && succeeded ? 8 : null,
    errorCode: input.errorCode ?? (succeeded ? null : 'HTTP_500'),
    plan: phase === 'Monitor' ? monitoredPlan : null,
  })
}

function testSampleData(
  input: SampleInput,
): ReturnType<typeof observationFixture> {
  return commonSampleData(input, 'Monitor')
}

function gatewayProbeSampleData(
  input: SampleInput,
): ReturnType<typeof observationFixture> {
  return commonSampleData({ ...input, probeEndpoint: 'TargetGateway' }, 'Probe')
}

function mimicaiProbeSampleData(
  input: SampleInput,
): ReturnType<typeof observationFixture> {
  return commonSampleData({ ...input, probeEndpoint: 'MimicaiService' }, 'Probe')
}

interface SeedMeasurementGroupInput {
  readonly monitorId: string
  readonly sequence: number
  readonly startedTime: Date
  readonly formalLatencyMilliseconds: number
  readonly formalSucceeded?: boolean
  readonly gatewayProbeMilliseconds: number
  readonly mimicaiProbeMilliseconds: number
  readonly gatewayProbeSucceeded?: boolean
  readonly mimicaiProbeSucceeded?: boolean
  readonly trigger?: 'manual' | 'schedule'
  readonly probeSequenceBase: number
}

async function seedMeasurementGroup(app: Awaited<ReturnType<typeof createTestApp>>, input: SeedMeasurementGroupInput): Promise<void> {
  const comparisonGroupId = `monitor-group:${input.monitorId}:${input.sequence}`
  await app.stores.database.comparisonGroup.create({
    data: {
      id: comparisonGroupId,
      monitorId: input.monitorId,
      purpose: 'Measurement',
      batchId: `monitor-batch-${input.sequence}`,
      sequence: input.sequence,
      startedTime: input.startedTime,
    },
  })
  const formalSucceeded = input.formalSucceeded ?? true
  await createObservationFixtures(app.stores.database, [
    testSampleData({
      monitorId: input.monitorId,
      sequence: input.sequence,
      startedTime: input.startedTime,
      comparisonGroupId,
      trigger: input.trigger,
      succeeded: formalSucceeded,
      latencyMilliseconds: input.formalLatencyMilliseconds,
      totalDurationMilliseconds: 525,
      errorCode: formalSucceeded ? null : 'HTTP_502',
    }),
    gatewayProbeSampleData({
      monitorId: input.monitorId,
      sequence: input.probeSequenceBase,
      startedTime: input.startedTime,
      comparisonGroupId,
      trigger: input.trigger,
      succeeded: input.gatewayProbeSucceeded ?? true,
      latencyMilliseconds: input.gatewayProbeMilliseconds,
      totalDurationMilliseconds: input.gatewayProbeMilliseconds,
      errorCode: input.gatewayProbeSucceeded === false ? 'HTTP_502' : null,
    }),
    mimicaiProbeSampleData({
      monitorId: input.monitorId,
      sequence: input.probeSequenceBase + 1,
      startedTime: input.startedTime,
      comparisonGroupId,
      trigger: input.trigger,
      succeeded: input.mimicaiProbeSucceeded ?? true,
      latencyMilliseconds: input.mimicaiProbeMilliseconds,
      totalDurationMilliseconds: input.mimicaiProbeMilliseconds,
      errorCode: input.mimicaiProbeSucceeded === false ? 'HTTP_502' : null,
    }),
  ])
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
        mimicaiBaseUrl: upstreamUrl,
        endpoints: [
          { protocol: 'openai-chat-completions', baseUrl: url },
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

  async function querySamples(monitorId: string, payload: Record<string, unknown>): Promise<MonitorSampleSummaryResponse['data']> {
    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/sample/query/${monitorId}`,
      payload,
    })
    expect(response.statusCode).toBe(200)
    return response.json<MonitorSampleSummaryResponse>().data
  }

  async function forceAnalysisRefresh(monitorId: string): Promise<void> {
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { analysisSourceRevision: { increment: 1 } },
    })
    await testApp.services.monitor.refreshAnalysis(new Date(), 0)
    await waitForMonitorAnalysisRefreshes(testApp.stores.database)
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
    await testApp.stores.database.monitor.deleteMany({
      where: { builtIn: true },
    })
    target.requests.length = 0
    const gateway = await createGateway(target.url)
    gatewayId = gateway.gatewayId
    openaiEndpointId = gateway.endpointIds['openai-chat-completions'] ?? ''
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
        where: { dataset: { name: 'openai-chat-completions-agent-cache' } },
        orderBy: { revisionNumber: 'desc' },
      }),
      testApp.stores.database.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('核心网关实时监控', openaiEndpointId, {
          requestDatasetRevisionId: revision.id,
          timingPresetId: timingPreset.id,
          startupComparisonGroupCount: 1,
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
        testSpecification: {
          gatewayEndpoint: { protocol: string }
          resolvedPath: string
        }
      }
    }>().data
    expect(monitor).toMatchObject({
      testSpecification: {
        gatewayEndpoint: { protocol: 'openai-chat-completions' },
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
        requestDatasetRevisionId: revision.id,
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
      seedMeasurementGroup(testApp, {
        monitorId,
        sequence: 0,
        probeSequenceBase: 0,
        startedTime: new Date(now - 30_000),
        formalLatencyMilliseconds: 60,
        gatewayProbeMilliseconds: 15,
        mimicaiProbeMilliseconds: 10,
      }),
      seedMeasurementGroup(testApp, {
        monitorId,
        sequence: 1,
        probeSequenceBase: 2,
        startedTime: new Date(now - 25_000),
        formalLatencyMilliseconds: 61,
        gatewayProbeMilliseconds: 16,
        mimicaiProbeMilliseconds: 11,
      }),
      seedMeasurementGroup(testApp, {
        monitorId,
        sequence: 2,
        probeSequenceBase: 4,
        startedTime: new Date(now - 20_000),
        formalLatencyMilliseconds: 62,
        gatewayProbeMilliseconds: 17,
        mimicaiProbeMilliseconds: 12,
      }),
      seedMeasurementGroup(testApp, {
        monitorId,
        sequence: 3,
        probeSequenceBase: 6,
        startedTime: new Date(now - 20_000),
        formalLatencyMilliseconds: 90,
        formalSucceeded: false,
        gatewayProbeMilliseconds: 15,
        mimicaiProbeMilliseconds: 10,
      }),
      createObservationFixtures(testApp.stores.database, [
        testSampleData({
          monitorId,
          sequence: 4,
          startedTime: new Date(now - 10 * 86_400_000),
          latencyMilliseconds: 999,
        }),
      ]),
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
      availability: {
        total: 8,
        success: 7,
        failed: 1,
        successRate: 0.875,
      },
      gatewayProbeCount: 4,
      gatewayProbeSuccess: 4,
      mimicaiProbeCount: 4,
      mimicaiProbeSuccess: 4,
    })
    expect(detail.summary.attribution.units).toHaveLength(1)
    const generationSpeedLosses = [60, 61, 62].map((latency) => (
      1 - 8 / ((525 - latency) / 1_000) / 20
    ))
    const generationSpeedLossAverage = generationSpeedLosses.reduce(
      (sum, value) => sum + value,
      0,
    ) / generationSpeedLosses.length
    const generationSpeedLossP50 = generationSpeedLosses[1]!
    const generationSpeedLossP95 = generationSpeedLosses[0]!
    expect(detail.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      counts: {
        formalTotal: 4,
        formalSuccessful: 3,
        formalUsable: 3,
        comparisonTotal: 4,
        comparisonComplete: 3,
        gatewayProbeTotal: 4,
        gatewayProbeSuccessful: 4,
        mimicaiProbeTotal: 4,
        mimicaiProbeSuccessful: 4,
      },
      mimicaiServiceLatency: {
        estimateMilliseconds: 11,
        sampleSize: 3,
      },
      gatewayEmptyLatency: {
        estimateMilliseconds: 5,
        sampleSize: 3,
      },
      gatewayPayloadLatency: {
        estimateMilliseconds: 20,
        sampleSize: 3,
      },
      gatewayLatency: {
        estimateMilliseconds: 25,
        sampleSize: 3,
      },
      gatewayDuration: {
        estimateMilliseconds: -11,
        sampleSize: 3,
      },
    })
    expect(detail.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(generationSpeedLossAverage, 6)
    expect(detail.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(2 / 15, 6)
    expect(detail.summary.attribution).toMatchObject({
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v6',
      mimicaiServiceLatency: {
        sampleSize: 3,
        averageMilliseconds: 11,
      },
      gatewayEmptyLatency: {
        sampleSize: 3,
        averageMilliseconds: 5,
      },
      gatewayPayloadLatency: {
        sampleSize: 3,
        averageMilliseconds: 20,
      },
      gatewayLatency: {
        sampleSize: 3,
        averageMilliseconds: 25,
        p50Milliseconds: 25,
        p95Milliseconds: 25,
      },
      gatewayDuration: {
        sampleSize: 3,
        averageMilliseconds: -11,
        p50Milliseconds: -11,
        p95Milliseconds: -10,
      },
      generationSpeedLoss: {
        sampleSize: 3,
      },
      throughputSpeedLoss: {
        sampleSize: 3,
      },
      plan: {
        sampleSize: 3,
        latencyAverageMilliseconds: 25,
        generationSpeedAverage: 20,
        throughputSpeedAverage: 15 / 0.525,
      },
    })
    expect(detail.summary.attribution.generationSpeedLoss.average)
      .toBeCloseTo(generationSpeedLossAverage, 10)
    expect(detail.summary.attribution.generationSpeedLoss.p50)
      .toBeCloseTo(generationSpeedLossP50, 10)
    expect(detail.summary.attribution.generationSpeedLoss.p95)
      .toBeCloseTo(generationSpeedLossP95, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.average).toBeCloseTo(2 / 15, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.p50).toBeCloseTo(2 / 15, 10)
    expect(detail.summary.attribution.throughputSpeedLoss.p95).toBeCloseTo(2 / 15, 10)
    expect(await testApp.stores.database.observation.count({
      where: { monitorId, phase: 'Monitor' },
    })).toBe(5)
    expect(detail.errors).toEqual([{ code: 'HTTP_502', count: 1 }])
    const samples = await querySamples(monitorId, {
      filter: { phases: ['monitor'] },
      paging: { index: 1, size: 20 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(samples.total).toBe(4)
    expect(samples.list).toHaveLength(4)
    expect(samples.list.map((sample) => sample.sequence)).toEqual([0, 1, 2, 3])
    expect(samples.list.map((sample) => sample.gatewayLatencyMilliseconds)).toEqual([
      25,
      25,
      25,
      null,
    ])
    expect(samples.list.map((sample) => sample.gatewayDurationMilliseconds)).toEqual([
      -10,
      -11,
      -12,
      null,
    ])
    expect(samples.list[1]).toMatchObject({
      attributionStatus: 'valid',
      requestProtocol: 'openai-chat-completions',
      responseSource: 'generated',
      expectedResponseProtocol: null,
      responseProtocol: 'openai-chat-completions',
    })
    const secondPage = await querySamples(monitorId, {
      filter: { phases: ['monitor'], result: 'succeeded', attribution: 'valid' },
      paging: { index: 2, size: 2 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(secondPage.total).toBe(3)
    expect(secondPage.list.map((sample) => sample.sequence)).toEqual([2])
    const keyword = await querySamples(monitorId, {
      filter: { phases: ['monitor'], keyword: '#2' },
      paging: { index: 1, size: 20 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(keyword.total).toBe(1)
    expect(keyword.list[0]?.sequence).toBe(1)
    const sampleDetailResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/sample/get/${samples.list[1]!.id}`,
    })
    expect(sampleDetailResponse.statusCode).toBe(200)
    expect(sampleDetailResponse.json<MonitorSampleDetailResponse>().data).toMatchObject({
      attributionStatus: 'valid',
      attribution: {
        gatewayLatencyMilliseconds: 25,
        gatewayDurationMilliseconds: -11,
        validity: 'valid',
      },
    })

    const markdownResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/export/${monitorId}?windowDays=3`,
      payload: { format: 'markdown' },
    })
    expect(markdownResponse.statusCode).toBe(200)
    const markdown = markdownResponse.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(markdown.filename).toBe(`mimicai-monitor-${monitorId.slice(0, 8)}.md`)
    expect(markdown.contentType).toBe('text/markdown; charset=utf-8')
    expect(markdown.content).toContain('# MimicAI 实时监控报告：窗口统计')
    expect(markdown.content).toContain('## 核心指标')
    expect(markdown.content).toContain('## 网关损耗测算')
    expect(markdown.content).toContain('## 时间趋势')
    expect(markdown.content).toContain('## 计算口径')

    const csvResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/export/${monitorId}?windowDays=3`,
      payload: { format: 'csv' },
    })
    expect(csvResponse.statusCode).toBe(200)
    const csv = csvResponse.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(csv.filename).toBe(`mimicai-monitor-${monitorId.slice(0, 8)}.csv`)
    expect(csv.contentType).toBe('text/csv; charset=utf-8')
    const csvLines = csv.content.trim().split('\n')
    expect(csvLines).toHaveLength(13)
    expect(csvLines[0]).toContain('phase,stage,trigger,sequence,sampleSequence')
    expect(csvLines[0]).toContain('usageUnit')
    expect(csvLines.slice(1).some((line) => line.includes(',monitor,'))).toBe(true)
    expect(csvLines.slice(1).some((line) => line.includes(',probe,'))).toBe(true)
    expect(csvLines.slice(1).every((line) => line.endsWith(',token'))).toBe(true)

    expect(detail.buckets.every((bucket) => bucket.total <= 4)).toBe(true)
    expect(detail.buckets.some((bucket) => (
      bucket.total === 0
      && bucket.attribution.validity === 'invalid'
      && bucket.attribution.gatewayLatency.sampleSize === 0
    ))).toBe(true)
    expect(detail.buckets
      .filter((bucket) => bucket.attribution.gatewayLatency.sampleSize > 0)
      .every((bucket) => bucket.attribution.gatewayDuration.sampleSize > 0)).toBe(true)
  })

  it('attributes instrument health only to its comparison group', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: monitorCreatePayload('仪器异常归属', openaiEndpointId),
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const startedTime = Date.now() - 10_000
    await Promise.all(Array.from({ length: 5 }, (_, sequence) => (
      seedMeasurementGroup(testApp, {
        monitorId,
        sequence,
        probeSequenceBase: sequence * 2,
        startedTime: new Date(startedTime + sequence * 1_000),
        formalLatencyMilliseconds: 60 + sequence,
        gatewayProbeMilliseconds: 15,
        mimicaiProbeMilliseconds: 10,
      })
    )))
    await testApp.stores.database.instrumentSample.create({
      data: {
        id: `unrelated-overflow-${monitorId}`,
        role: 'combined',
        processId: 'test',
        monitorId,
        comparisonGroupId: 'startup-group',
        recordedTime: new Date(startedTime),
        metadata: {
          comparisonGroupPurpose: 'startup',
          queueCapacity: 10_000,
          queueOverflowCount: 5_684,
          queueDroppedCount: 5_684,
        },
      },
    })
    await testApp.stores.database.instrumentSample.create({
      data: {
        id: `ungrouped-overflow-${monitorId}`,
        role: 'combined',
        processId: 'test',
        monitorId,
        recordedTime: new Date(startedTime),
        metadata: {
          queueCapacity: 10_000,
          queueOverflowCount: 5_684,
          queueDroppedCount: 5_684,
        },
      },
    })

    const first = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const firstDetail = first.json<MonitorDetailResponse>().data
    expect(firstDetail.summary.attribution.validity).toBe('valid')
    expect(firstDetail.summary.attribution.validityReasons.map((reason) => reason.code))
      .not.toContain('INSTRUMENT_QUEUE_OVERFLOW')
    expect(firstDetail.summary.attribution.gatewayLatency.sampleSize).toBe(5)

    const affectedGroupId = `monitor-group:${monitorId}:0`
    await testApp.stores.database.instrumentSample.create({
      data: {
        id: `measurement-overflow-${monitorId}`,
        role: 'combined',
        processId: 'test',
        monitorId,
        comparisonGroupId: affectedGroupId,
        recordedTime: new Date(startedTime + 500),
        metadata: {
          comparisonGroupPurpose: 'measurement',
          queueCapacity: 10_000,
          queueOverflowCount: 1,
          queueDroppedCount: 1,
        },
      },
    })
    await forceAnalysisRefresh(monitorId)
    const affected = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const affectedDetail = affected.json<MonitorDetailResponse>().data
    expect(affectedDetail.summary.attribution.validity).toBe('invalid')
    expect(affectedDetail.summary.attribution.validityReasons.map((reason) => reason.code))
      .toContain('INSTRUMENT_QUEUE_OVERFLOW')
  })

  it('keeps monitor overview order independent of runtime state', async () => {
    const monitors: string[] = []
    for (const name of ['固定顺序 A', '固定顺序 B', '固定顺序 C']) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: monitorCreatePayload(name, openaiEndpointId),
      })
      expect(response.statusCode).toBe(200)
      monitors.push(response.json<{ data: { id: string } }>().data.id)
    }
    const firstId = monitors[0]!
    const secondId = monitors[1]!
    const thirdId = monitors[2]!
    const sharedCreatedTime = new Date('2026-12-01T00:00:00.000Z')
    await testApp.stores.database.monitor.update({
      where: { id: firstId },
      data: { createdTime: sharedCreatedTime, enabled: false },
    })
    await testApp.stores.database.monitor.update({
      where: { id: secondId },
      data: { createdTime: sharedCreatedTime, enabled: true },
    })
    await testApp.stores.database.monitor.update({
      where: { id: thirdId },
      data: { createdTime: new Date('2026-12-02T00:00:00.000Z'), enabled: false },
    })

    const tiedIds = [firstId, secondId].sort()
    const expected = [thirdId, ...tiedIds]
    async function overviewIds(): Promise<string[]> {
      const response = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/overview/list',
        payload: {},
      })
      expect(response.statusCode).toBe(200)
      return response.json<{ data: { list: Array<{ id: string }> } }>()
        .data.list
        .map((monitor) => monitor.id)
        .filter((id) => monitors.includes(id))
    }

    expect(await overviewIds()).toEqual(expected)

    await testApp.stores.database.monitor.update({
      where: { id: thirdId },
      data: { enabled: true, updatedTime: new Date('2026-12-03T00:00:00.000Z') },
    })
    await testApp.stores.database.monitor.update({
      where: { id: secondId },
      data: { enabled: false, updatedTime: new Date('2026-12-04T00:00:00.000Z') },
    })

    expect(await overviewIds()).toEqual(expected)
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
    await Promise.all([
      ...[0, 1, 2, 3, 4, 5, 6].map((sequence) => seedMeasurementGroup(testApp, {
        monitorId,
        sequence,
        probeSequenceBase: sequence * 2,
        startedTime: new Date(now - 8_000 + sequence * 1_000),
        formalLatencyMilliseconds: 60 + sequence,
        gatewayProbeMilliseconds: 15,
        mimicaiProbeMilliseconds: 10,
        trigger: 'schedule',
      })),
      ...[7, 8].map((sequence) => seedMeasurementGroup(testApp, {
        monitorId,
        sequence,
        probeSequenceBase: sequence * 2,
        startedTime: new Date(now - 1_500 + (sequence - 7) * 200),
        formalLatencyMilliseconds: 70,
        gatewayProbeMilliseconds: 15,
        mimicaiProbeMilliseconds: 10,
        trigger: 'manual',
      })),
    ])

    const first = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/analysis/list',
      payload: {},
    })
    expect(first.statusCode).toBe(200)
    const firstItem = first.json<{
      data: {
        list: Array<{
          id: string
          summary: {
            total: number
            success: number
            availability: {
              total: number
              success: number
              failed: number
              successRate: number | null
            }
          }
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
            availability: {
              total: number
              success: number
              failed: number
              successRate: number | null
            }
            validity: string
            gatewayLatencyMilliseconds: number | null
            gatewayDurationMilliseconds: number | null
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
        availability: {
          total: 18,
          success: 18,
          failed: 0,
          successRate: 1,
        },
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
    expect(firstItem?.trend.some((bucket) => (
      bucket.gatewayDurationMilliseconds !== null
    ))).toBe(true)
    expect(firstItem?.trend.some((bucket) => (
      bucket.availability.total > bucket.total
    ))).toBe(true)

    await testApp.stores.database.observation.deleteMany({ where: { monitorId } })
    await forceAnalysisRefresh(monitorId)
    const second = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/analysis/list',
      payload: {},
    })
    const secondItem = second.json<{
      data: { list: Array<{ id: string; summary: { total: number } }> }
    }>().data.list.find((item) => item.id === monitorId)
    expect(secondItem?.summary.total).toBe(0)
  })

  it('reuses stable bucket snapshots and only recomputes affected buckets', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('增量桶快照', openaiEndpointId),
        windowDays: 1,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const now = Date.now()
    const stableStartedTime = new Date(now - 3 * 3_600_000)
    await seedMeasurementGroup(testApp, {
      monitorId,
      sequence: 0,
      probeSequenceBase: 0,
      startedTime: stableStartedTime,
      formalLatencyMilliseconds: 60,
      gatewayProbeMilliseconds: 15,
      mimicaiProbeMilliseconds: 10,
    })

    const firstResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const first = firstResponse.json<MonitorDetailResponse>().data
    expect(first.summary.total).toBe(1)
    expect(first.summary.availability.total).toBe(2)

    const beforeRefresh = await testApp.stores.database.monitorAnalysisBucketSnapshot.findMany({
      where: { monitorId, windowDays: 1 },
    })
    const serializedBeforeRefresh = JSON.stringify(
      beforeRefresh.map((bucket) => bucket.aggregate),
    )
    expect(serializedBeforeRefresh).not.toContain('comparisonGroupIds')
    expect(serializedBeforeRefresh).not.toContain('comparisonGroupId')
    const stableBucket = beforeRefresh.find((bucket) => (
      stableStartedTime.getTime() >= bucket.bucketStartTime.getTime()
      && stableStartedTime.getTime() < bucket.bucketStartTime.getTime() + bucket.bucketMilliseconds
    ))
    expect(stableBucket).toBeDefined()

    await new Promise((resolve) => setTimeout(resolve, 5))
    await seedMeasurementGroup(testApp, {
      monitorId,
      sequence: 1,
      probeSequenceBase: 2,
      startedTime: new Date(now - 60_000),
      formalLatencyMilliseconds: 65,
      gatewayProbeMilliseconds: 15,
      mimicaiProbeMilliseconds: 10,
    })
    await forceAnalysisRefresh(monitorId)

    const secondResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const second = secondResponse.json<MonitorDetailResponse>().data
    expect(second.summary.total).toBe(2)
    expect(second.summary.availability.total).toBe(4)

    const afterRefresh = await testApp.stores.database.monitorAnalysisBucketSnapshot.findMany({
      where: { monitorId, windowDays: 1 },
    })
    const reusedBucket = afterRefresh.find((bucket) => (
      bucket.bucketStartTime.getTime() === stableBucket!.bucketStartTime.getTime()
    ))
    expect(reusedBucket?.computedTime).toEqual(stableBucket!.computedTime)
    expect(afterRefresh.some((bucket) => (
      bucket.computedTime.getTime() > stableBucket!.computedTime.getTime()
    ))).toBe(true)
    expect(JSON.stringify(afterRefresh.map((bucket) => bucket.aggregate)))
      .not.toContain('comparisonGroupId')

    await testApp.stores.database.instrumentSample.create({
      data: {
        id: `stable-bucket-overflow-${monitorId}`,
        role: 'combined',
        processId: 'test',
        monitorId,
        comparisonGroupId: `monitor-group:${monitorId}:0`,
        recordedTime: stableStartedTime,
        metadata: {
          queueCapacity: 10_000,
          queueOverflowCount: 1,
          queueDroppedCount: 1,
        },
      },
    })
    await forceAnalysisRefresh(monitorId)

    const thirdResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const third = thirdResponse.json<MonitorDetailResponse>().data
    expect(third.summary.attribution.validityReasons.map((reason) => reason.code))
      .toContain('INSTRUMENT_QUEUE_OVERFLOW')
    const afterInstrumentRefresh = await testApp.stores.database.monitorAnalysisBucketSnapshot.findMany({
      where: { monitorId, windowDays: 1 },
    })
    const stillReusedBucket = afterInstrumentRefresh.find((bucket) => (
      bucket.bucketStartTime.getTime() === stableBucket!.bucketStartTime.getTime()
    ))
    expect(stillReusedBucket?.computedTime).toEqual(stableBucket!.computedTime)
    expect(JSON.stringify(afterInstrumentRefresh.map((bucket) => bucket.aggregate)))
      .not.toContain('comparisonGroupId')
  })

  it('fills startup comparison groups, then sends fresh probes before every sample', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('延迟校正', openaiEndpointId, {
          prompt: 'stable monitor probe',
          expectedLatencyMilliseconds: 25,
          expectedGenerationSpeed: 20,
          startupComparisonGroupCount: 2,
        }),
        intervalMilliseconds: 1000,
        enabled: false,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id

    const empty = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    expect(empty.json<MonitorDetailResponse>().data.summary.availability).toEqual({
      total: 0,
      evaluated: 0,
      success: 0,
      failed: 0,
      excluded: 0,
      successRate: null,
      excludedByOutcome: {
        simulatorUnavailable: 0,
        measurementInvalid: 0,
        notSent: 0,
        interrupted: 0,
        inconclusive: 0,
      },
    })

    for (let run = 0; run < 3; run += 1) {
      const sampled = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/sample/${monitorId}`,
      })
      expect(sampled.json<{ data: { started: boolean } }>().data.started).toBe(true)
      await testApp.services.monitor.flush()
    }

    await forceAnalysisRefresh(monitorId)
    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.summary.total).toBe(3)
    expect(detail.summary.success).toBe(3)
    expect(detail.summary.availability).toEqual({
      total: 8,
      evaluated: 8,
      success: 8,
      failed: 0,
      excluded: 0,
      successRate: 1,
      excludedByOutcome: {
        simulatorUnavailable: 0,
        measurementInvalid: 0,
        notSent: 0,
        interrupted: 0,
        inconclusive: 0,
      },
    })
    expect(detail.summary.gatewayProbeCount).toBe(5)
    expect(detail.summary.gatewayProbeSuccess).toBe(5)
    expect(detail.summary.mimicaiProbeCount).toBe(5)
    expect(detail.summary.mimicaiProbeSuccess).toBe(5)
    const probeQuery = await querySamples(monitorId, {
      filter: { phases: ['probe'] },
      paging: { index: 1, size: 20 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(probeQuery.total).toBe(10)
    expect(probeQuery.list).toHaveLength(10)
    expect(probeQuery.list[0]?.sequence).toBe(0)
    expect(probeQuery.list.at(-1)?.sequence).toBe(9)
    expect(probeQuery.list.every((sample) => sample.comparisonGroupId !== null)).toBe(true)
    expect(probeQuery.list.every((sample) => sample.probeEndpoint !== null)).toBe(true)
    const startupProbes = probeQuery.list.filter((sample) => sample.probePurpose === 'startup')
    const measurementProbes = probeQuery.list.filter((sample) => sample.probePurpose === 'measurement')
    expect(startupProbes).toHaveLength(4)
    expect(measurementProbes).toHaveLength(6)
    expect(startupProbes.every((sample) => sample.sampleSequence === null)).toBe(true)
    expect(new Set(measurementProbes.map((sample) => sample.sampleSequence))).toEqual(
      new Set([0, 1, 2]),
    )
    const allSamples = await querySamples(monitorId, {
      filter: {},
      paging: { index: 1, size: 20 },
      sort: [{ key: 'startedTime', order: 'DESC' }],
    })
    expect(allSamples.total).toBe(13)
    expect(allSamples.list).toHaveLength(13)
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.summary.attribution.units[0]?.result.validity).toBe('valid')
    expect(detail.summary.attribution.probes).toEqual({
      gatewayTotal: 3,
      gatewaySuccessful: 3,
      gatewayFailed: 0,
      mimicaiTotal: 3,
      mimicaiSuccessful: 3,
      mimicaiFailed: 0,
    })
    expect(detail.summary.attribution.units[0]?.result.counts).toMatchObject({
      formalTotal: 3,
      comparisonTotal: 3,
      comparisonComplete: 3,
      gatewayProbeSuccessful: 3,
      mimicaiProbeSuccessful: 3,
    })

    const measurementGroups = await testApp.stores.database.comparisonGroup.findMany({
      where: { monitorId, purpose: 'Measurement' },
      include: {
        observations: {
          select: {
            phase: true,
            probeEndpoint: true,
            startedTime: true,
            finishedTime: true,
          },
        },
      },
    })
    expect(measurementGroups).toHaveLength(3)
    for (const group of measurementGroups) {
      const probes = group.observations.filter((observation) => observation.phase === 'Probe')
      const formal = group.observations.filter((observation) => observation.phase === 'Monitor')
      expect(probes).toHaveLength(2)
      expect(new Set(probes.map((probe) => probe.probeEndpoint))).toEqual(
        new Set(['TargetGateway', 'MimicaiService']),
      )
      expect(formal).toHaveLength(1)
      expect(Math.max(...probes.map((probe) => probe.finishedTime.getTime())))
        .toBeLessThanOrEqual(formal[0]!.startedTime.getTime())
    }

    const formal = await querySamples(monitorId, {
      filter: { phases: ['monitor'] },
      paging: { index: 1, size: 20 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(formal.total).toBe(3)
    expect(formal.list).toHaveLength(3)
    const formalDetails = await Promise.all(formal.list.map(async (sample) => {
      const detailResponse = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/sample/get/${sample.id}`,
      })
      expect(detailResponse.statusCode).toBe(200)
      return detailResponse.json<MonitorSampleDetailResponse>().data
    }))
    expect(formal.list.every((sample) => (
      sample.succeeded
      && sample.outputUnits === 8
      && sample.totalDurationMilliseconds > 0
      && sample.attributionStatus === 'valid'
      && sample.gatewayLatencyMilliseconds !== null
      && sample.gatewayDurationMilliseconds !== null
      && sample.mimicaiServiceLatencyMilliseconds !== null
      && sample.gatewayEmptyLatencyMilliseconds !== null
      && sample.gatewayPayloadLatencyMilliseconds !== null
    ))).toBe(true)
    for (const sample of formalDetails) {
      expect(sample.attribution?.validity).toBe('valid')
      expect(sample.details?.planAssociationValid).toBe(true)
      expect(sample.details).toMatchObject({
        startupState: 'refreshed',
        startupComparisonGroupCount: 2,
        startupProbeRetainedGroupCount: sample.sequence === 0 ? 0 : 2,
        startupProbeRemainingGroupCount: sample.sequence === 0 ? 2 : 0,
        startupProbeSuccessfulGroupCount: sample.sequence === 0 ? 2 : 0,
        startupProbeFailedGroupCount: 0,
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
      expect(sample.details?.comparisonGroupId).toBeTypeOf('string')
      expect(sample.details?.startupProbeEpochStartTime).toBeTypeOf('string')
    }

    const gatewayProbeRequests = target.requests.filter((request) => request.emptyTask)
    const formalRequests = target.requests.filter((request) => !request.emptyTask)
    expect(gatewayProbeRequests).toHaveLength(5)
    expect(formalRequests).toHaveLength(3)
    expect(gatewayProbeRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    expect(formalRequests.every((request) => request.url === '/v1/chat/completions')).toBe(true)
    expect(gatewayProbeRequests.every((request) => {
      const body = JSON.parse(request.body) as {
        model?: string
        stream?: boolean
        messages?: Array<{ content?: string }>
      }
      const semanticBody = requireProtocolAdapter('openai-chat-completions').stripRequestControl({
        path: request.url,
        body,
        headers: {},
      }).body as {
        model?: string
        stream?: boolean
        messages?: Array<{ content?: string }>
      }
      return semanticBody.model === 'mimicai-demo'
        && semanticBody.stream === true
        && semanticBody.messages?.[0]?.content === 'ping'
    })).toBe(true)
    expect(formalRequests.every((request) => request.body.includes('stable monitor probe'))).toBe(true)
    expect(new Set([
      ...gatewayProbeRequests,
      ...formalRequests,
    ].map((request) => request.url)).size).toBe(1)
    const gateway = await testApp.stores.database.gateway.findUniqueOrThrow({
      where: { id: gatewayId },
      select: { lastUsedTime: true },
    })
    expect(gateway.lastUsedTime).not.toBeNull()
  })

  it('keeps monitor samples on one fixed dataset entry across sequences', async () => {
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        datasetName: 'monitor-fixed-request-entry',
        protocol: 'openai-chat-completions',
        version: '1.0.0',
        entries: [0, 1, 2].map((index) => ({
          request: {
            method: 'POST',
            path: '/v1/chat/completions',
            body: {
              model: 'mimicai-demo',
              stream: true,
              messages: [{ role: 'user', content: `monitor-entry-${index}` }],
            },
          },
          response: {
            status: 200,
            body: {
              id: `chatcmpl-monitor-entry-${index}`,
              object: 'chat.completion',
              created: 1,
              model: 'mimicai-demo',
              choices: [{
                index: 0,
                message: { role: 'assistant', content: `response-${index}` },
                finish_reason: 'stop',
              }],
              usage: { prompt_tokens: 2, completion_tokens: 8, total_tokens: 10 },
            },
          },
          usage: { inputUnits: 2, outputUnits: 8 },
        })),
      },
    })
    expect(imported.statusCode).toBe(200)
    const revisionId = imported.json<{ data: { id: string } }>().data.id

    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('固定请求条目', openaiEndpointId, {
          requestDatasetRevisionId: revisionId,
          responseSource: 'generated',
          responseSampleId: null,
          expectedLatencyMilliseconds: 25,
          expectedGenerationSpeed: 20,
          startupComparisonGroupCount: 1,
        }),
        intervalMilliseconds: 60_000,
        enabled: false,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id

    for (let run = 0; run < 3; run += 1) {
      expect(await testApp.services.monitor.sampleNow(monitorId)).toEqual({ started: true })
      await testApp.services.monitor.flush()
    }

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    expect(response.statusCode).toBe(200)
    const detail = response.json<MonitorDetailResponse>().data
    expect(detail.summary.total).toBe(3)
    expect(detail.summary.attribution.units).toHaveLength(1)
    expect(detail.summary.attribution.units[0]?.result.validity).toBe('valid')
    expect(detail.summary.attribution.units[0]?.result.counts).toMatchObject({
      formalTotal: 3,
      comparisonTotal: 3,
      comparisonComplete: 3,
    })

    const formal = await querySamples(monitorId, {
      filter: { phases: ['monitor'] },
      paging: { index: 1, size: 10 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(formal.list).toHaveLength(3)
    const sampleDetails = await Promise.all(formal.list.map(async (sample) => {
      const detailResponse = await testApp.app.inject({
        method: 'POST',
        url: `/test/monitor/sample/get/${sample.id}`,
      })
      expect(detailResponse.statusCode).toBe(200)
      return detailResponse.json<MonitorSampleDetailResponse>().data
    }))
    const entryIds = sampleDetails.map((sample) => sample.details?.requestDatasetEntryId)
    expect(new Set(entryIds).size).toBe(1)
    expect(entryIds[0]).toBeTypeOf('string')

    const formalRequests = target.requests.filter((request) => !request.emptyTask)
    expect(formalRequests).toHaveLength(3)
    expect(formalRequests.every((request) => request.body.includes('monitor-entry-0'))).toBe(true)
    expect(formalRequests.some((request) => request.body.includes('monitor-entry-1'))).toBe(false)
  })

  it('contains database outages while recording background sample failures', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('数据库恢复窗口', openaiEndpointId),
        intervalMilliseconds: 60_000,
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { nextSampleTime: new Date(0) },
    })

    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason)
    }
    process.on('unhandledRejection', onUnhandledRejection)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const findUnique = vi.spyOn(testApp.stores.database.monitor, 'findUnique')
      .mockRejectedValue(new Error('database is recovering'))
    try {
      expect(await testApp.services.monitor.dispatchDue(new Date())).toBe(1)
      await testApp.services.monitor.flush()
      await new Promise((resolve) => setImmediate(resolve))
      expect(unhandledRejections).toEqual([])
      expect(consoleError).toHaveBeenCalledWith(
        '[monitor] sample failed',
        expect.objectContaining({ monitorId }),
      )
      expect(consoleError).toHaveBeenCalledWith(
        '[monitor] failed to record sample error',
        expect.objectContaining({ monitorId, scheduled: true }),
      )
    } finally {
      findUnique.mockRestore()
      consoleError.mockRestore()
      process.off('unhandledRejection', onUnhandledRejection)
    }
  })

  it('shares one measurement unit across scheduled and manual samples while keeping triggers distinct', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('触发方式与测量单元', openaiEndpointId, {
          prompt: 'shared monitor context',
          startupComparisonGroupCount: 2,
        }),
        intervalMilliseconds: 60_000,
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const scheduledTime = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(scheduledTime)).toBe(1)
    const scheduledMonitor = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      select: { nextSampleTime: true },
    })
    if (scheduledMonitor.nextSampleTime === null) throw new Error('scheduled time missing')
    expect(await testApp.services.monitor.dispatchDue(scheduledMonitor.nextSampleTime)).toBe(1)
    await testApp.services.monitor.flush()
    expect(await testApp.services.monitor.sampleNow(monitorId)).toEqual({ started: true })
    await testApp.services.monitor.flush()

    const [probeRows, monitorRows, comparisonGroups] = await Promise.all([
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Probe' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Monitor' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.comparisonGroup.findMany({
        where: { monitorId },
        orderBy: { startedTime: 'asc' },
      }),
    ])
    expect(probeRows).toHaveLength(8)
    expect(probeRows.map((row) => row.trigger)).toEqual([
      'schedule',
      'schedule',
      'schedule',
      'schedule',
      'schedule',
      'schedule',
      'manual',
      'manual',
    ])
    expect(monitorRows.map((row) => row.trigger)).toEqual(['schedule', 'manual'])
    expect(comparisonGroups.filter((group) => group.purpose === 'Startup')).toHaveLength(2)
    expect(comparisonGroups.filter((group) => group.purpose === 'Measurement')).toHaveLength(2)
    const allRows = [...probeRows, ...monitorRows]
    expect(allRows.every((row) => row.stage === 'monitor')).toBe(true)
    expect(new Set(allRows.map((row) => [
      row.protocol,
      row.method,
      row.path,
      row.streaming,
      row.stage,
      row.concurrency,
      row.connectionMode,
    ].join(':'))).size).toBe(1)

    const detailResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/get/${monitorId}`,
    })
    const detail = detailResponse.json<MonitorDetailResponse>().data
    expect(detail.summary.attribution.units).toHaveLength(1)
    const samples = await querySamples(monitorId, {
      filter: { phases: ['monitor'] },
      paging: { index: 1, size: 20 },
      sort: [{ key: 'startedTime', order: 'ASC' }],
    })
    expect(samples.list.map((sample) => sample.trigger).sort()).toEqual(['manual', 'schedule'])

    const listResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/analysis/list',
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
      where: { dataset: { name: 'openai-chat-completions-agent-cache' } },
      orderBy: { revisionNumber: 'desc' },
    })
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('网格调度', openaiEndpointId, {
          requestDatasetRevisionId: revision.id,
          startupComparisonGroupCount: 1,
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
    const nextSampleMilliseconds = afterSample.nextSampleTime?.getTime() ?? stale.getTime()
    expect(nextSampleMilliseconds).toBeGreaterThan(stale.getTime())
    expect((nextSampleMilliseconds - stale.getTime()) % 1_000).toBe(0)

    const reconciledTime = new Date(Date.now() + 10_000)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { nextSampleTime: new Date(reconciledTime.getTime() - 60_000) },
    })
    expect(await testApp.services.monitor.reconcileSchedules(reconciledTime)).toBe(1)
    const reconciled = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    const expectedResumedTime = new Date(reconciledTime.getTime() + 1_000)
    expect(reconciled.nextSampleTime?.getTime()).toBe(expectedResumedTime.getTime())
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
    expect(reconciledGaps[0]?.endTime.getTime()).toBe(expectedResumedTime.getTime())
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

  it('resumes overdue monitors on the next grid slot without creating a startup burst', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('启动基线重置', openaiEndpointId, {
          startupComparisonGroupCount: 1,
        }),
        enabled: true,
      },
    })
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const startedTime = new Date()
    const overdueTime = new Date(startedTime.getTime() - 1_234)
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: {
        nextSampleTime: overdueTime,
      },
    })

    expect(await testApp.services.monitor.scheduleEnabledMonitors(startedTime)).toBe(1)
    const resumed = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
    })
    expect(resumed.nextSampleTime).not.toBeNull()
    expect(resumed.nextSampleTime?.getTime()).toBeGreaterThan(startedTime.getTime())
    const gap = await testApp.stores.database.monitorGap.findFirstOrThrow({
      where: { monitorId, reason: 'service_restart' },
      orderBy: { startTime: 'desc' },
    })
    expect(gap.startTime.getTime()).toBe(overdueTime.getTime())
    expect(gap.endTime.getTime()).toBe(resumed.nextSampleTime?.getTime())
  })

  it('staggers monitors that share the same schedule phase', async () => {
    const monitorIds: string[] = []
    for (const name of ['错峰调度 A', '错峰调度 B']) {
      const created = await testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: {
          ...monitorCreatePayload(name, openaiEndpointId),
          intervalMilliseconds: 60_000,
          enabled: true,
        },
      })
      expect(created.statusCode).toBe(200)
      monitorIds.push(created.json<{ data: { id: string } }>().data.id)
    }
    const now = new Date()
    const sharedSampleTime = new Date(now.getTime() + 20_000)
    await testApp.stores.database.monitor.updateMany({
      where: { id: { in: monitorIds } },
      data: { nextSampleTime: sharedSampleTime },
    })

    expect(await testApp.services.monitor.scheduleEnabledMonitors(now)).toBe(2)
    const monitors = await testApp.stores.database.monitor.findMany({
      where: { id: { in: monitorIds } },
      select: { nextSampleTime: true },
    })
    const sampleTimes = monitors
      .map((monitor) => monitor.nextSampleTime?.getTime() ?? 0)
      .sort((left, right) => left - right)
    expect(sampleTimes[0]).toBeGreaterThan(now.getTime())
    expect((sampleTimes[1] ?? 0) - (sampleTimes[0] ?? 0)).toBeGreaterThanOrEqual(1_000)
  })

  it('initializes a clean schedule when monitor history has been removed', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('清理历史后重建调度', openaiEndpointId),
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    await testApp.stores.database.monitorScheduleInterval.deleteMany({
      where: { monitorId },
    })
    await testApp.stores.database.monitor.update({
      where: { id: monitorId },
      data: { nextSampleTime: null },
    })

    const now = new Date()
    expect(await testApp.services.monitor.scheduleEnabledMonitors(now)).toBe(1)
    const [monitor, interval] = await Promise.all([
      testApp.stores.database.monitor.findUniqueOrThrow({
        where: { id: monitorId },
      }),
      testApp.stores.database.monitorScheduleInterval.findFirstOrThrow({
        where: { monitorId, endTime: null },
      }),
    ])
    expect(interval.startTime.getTime()).toBe(now.getTime())
    expect(monitor.nextSampleTime?.getTime()).toBeGreaterThan(now.getTime())
  })

  it('keeps startup comparison groups and schedule phase across service restart', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('重启基线补足', openaiEndpointId, {
          prompt: 'restart comparison probe',
          expectedLatencyMilliseconds: 20,
          expectedGenerationSpeed: 50,
          startupComparisonGroupCount: 2,
        }),
        intervalMilliseconds: 60_000,
        enabled: true,
      },
    })
    expect(created.statusCode).toBe(200)
    const monitorId = created.json<{ data: { id: string } }>().data.id
    const startedTime = new Date()

    expect(await testApp.services.monitor.scheduleEnabledMonitors(startedTime)).toBe(1)
    const scheduled = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      select: { nextSampleTime: true },
    })
    const firstScheduledTime = scheduled.nextSampleTime
    if (firstScheduledTime === null) throw new Error('first schedule missing')
    expect(await testApp.services.monitor.dispatchDue(firstScheduledTime)).toBe(1)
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
    const afterRestart = await testApp.stores.database.monitor.findUniqueOrThrow({
      where: { id: monitorId },
      select: { nextSampleTime: true },
    })
    const thirdScheduledTime = afterRestart.nextSampleTime
    if (thirdScheduledTime === null) throw new Error('third schedule missing')
    expect(thirdScheduledTime.getTime()).toBe(
      secondScheduledTime.getTime() + 60_000,
    )
    expect(await testApp.services.monitor.dispatchDue(thirdScheduledTime)).toBe(1)
    await testApp.services.monitor.flush()

    const [probes, formal, groups] = await Promise.all([
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Probe' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.observation.findMany({
        where: { monitorId, phase: 'Monitor' },
        orderBy: { sequence: 'asc' },
      }),
      testApp.stores.database.comparisonGroup.findMany({
        where: { monitorId },
      }),
    ])
    expect(probes).toHaveLength(10)
    expect(formal).toHaveLength(3)
    expect(groups.filter((group) => group.purpose === 'Startup')).toHaveLength(2)
    expect(groups.filter((group) => group.purpose === 'Measurement')).toHaveLength(3)
    const openInterval = await testApp.stores.database.monitorScheduleInterval.findFirstOrThrow({
      where: { monitorId, endTime: null },
      orderBy: { startTime: 'desc' },
    })
    const metadata = formal.map((row) => row.metadata as Record<string, unknown>)
    expect(metadata.map((item) => ({
      startupState: item.startupState,
      startupComparisonGroupCount: item.startupComparisonGroupCount,
      startupProbeRetainedGroupCount: item.startupProbeRetainedGroupCount,
      startupProbeRemainingGroupCount: item.startupProbeRemainingGroupCount,
      startupProbeSuccessfulGroupCount: item.startupProbeSuccessfulGroupCount,
      startupProbeEpochStartTime: item.startupProbeEpochStartTime,
    }))).toEqual([
      {
        startupState: 'refreshed',
        startupComparisonGroupCount: 2,
        startupProbeRetainedGroupCount: 0,
        startupProbeRemainingGroupCount: 2,
        startupProbeSuccessfulGroupCount: 2,
        startupProbeEpochStartTime: openInterval.startTime.toISOString(),
      },
      {
        startupState: 'refreshed',
        startupComparisonGroupCount: 2,
        startupProbeRetainedGroupCount: 2,
        startupProbeRemainingGroupCount: 0,
        startupProbeSuccessfulGroupCount: 0,
        startupProbeEpochStartTime: openInterval.startTime.toISOString(),
      },
      {
        startupState: 'refreshed',
        startupComparisonGroupCount: 2,
        startupProbeRetainedGroupCount: 2,
        startupProbeRemainingGroupCount: 0,
        startupProbeSuccessfulGroupCount: 0,
        startupProbeEpochStartTime: openInterval.startTime.toISOString(),
      },
    ])
  })

  it('keeps referenced protocol endpoints immutable at the database boundary', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/create',
      payload: {
        ...monitorCreatePayload('协议入口引用保护', openaiEndpointId, {
          startupComparisonGroupCount: 1,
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

  it('waits for an active sample before deleting a monitor without poisoning later samples', async () => {
    const [deleted, survivor] = await Promise.all([
      testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: monitorCreatePayload('删除中的监控', openaiEndpointId, {
          prompt: 'deleted monitor sample',
          startupComparisonGroupCount: 0,
        }),
      }),
      testApp.app.inject({
        method: 'POST',
        url: '/test/monitor/create',
        payload: monitorCreatePayload('后续监控', openaiEndpointId, {
          prompt: 'survivor monitor sample',
          startupComparisonGroupCount: 0,
        }),
      }),
    ])
    expect(deleted.statusCode).toBe(200)
    expect(survivor.statusCode).toBe(200)
    const deletedId = deleted.json<{ data: { id: string } }>().data.id
    const survivorId = survivor.json<{ data: { id: string } }>().data.id
    await testApp.stores.database.instrumentSample.create({
      data: {
        id: `deleted-monitor-instrument-${deletedId}`,
        role: 'combined',
        processId: 'test',
        monitorId: deletedId,
        comparisonGroupId: 'deleted-monitor-group',
        recordedTime: new Date(),
      },
    })

    expect(await testApp.services.monitor.sampleNow(deletedId)).toEqual({ started: true })
    const removed = await testApp.app.inject({
      method: 'POST',
      url: `/test/monitor/delete/${deletedId}`,
    })
    expect(removed.statusCode).toBe(200)
    expect(await testApp.stores.database.monitor.count({ where: { id: deletedId } })).toBe(0)
    expect(await testApp.stores.database.instrumentSample.count({
      where: { monitorId: deletedId },
    })).toBe(0)

    expect(await testApp.services.monitor.sampleNow(survivorId)).toEqual({ started: true })
    await testApp.services.monitor.flush()
    const survivorSamples = await querySamples(survivorId, {
      filter: { phases: ['monitor'] },
      paging: { index: 1, size: 10 },
      sort: [{ key: 'sequence', order: 'ASC' }],
    })
    expect(survivorSamples.list).toHaveLength(1)
    expect(survivorSamples.list[0]?.succeeded).toBe(true)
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
    await testApp.stores.database.instrumentSample.createMany({
      data: [
        {
          id: `expired-instrument-${monitorId}`,
          role: 'combined',
          processId: 'test',
          monitorId,
          comparisonGroupId: 'expired-group',
          recordedTime: new Date(now.getTime() - 91 * 86_400_000),
        },
        {
          id: `retained-instrument-${monitorId}`,
          role: 'combined',
          processId: 'test',
          monitorId,
          comparisonGroupId: 'retained-group',
          recordedTime: new Date(now.getTime() - 89 * 86_400_000),
        },
      ],
    })

    expect(await testApp.services.monitor.cleanupExpired(now)).toBe(1)
    const remaining = await testApp.stores.database.observation.findMany({
      where: { monitorId, phase: 'Monitor' },
      select: { sequence: true },
    })
    expect(remaining.map((sample) => sample.sequence)).toEqual([1])
    const remainingInstruments = await testApp.stores.database.instrumentSample.findMany({
      where: { monitorId },
      select: { id: true },
    })
    expect(remainingInstruments.map((sample) => sample.id)).toEqual([
      `retained-instrument-${monitorId}`,
    ])
  })
})
