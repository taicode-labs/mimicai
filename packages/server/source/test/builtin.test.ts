import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface TestRunDetail {
  readonly data: {
    readonly status: string
    readonly requestCount: number
    readonly probeRequestCount: number
    readonly formalRequestCount: number
    readonly summary: {
      readonly total: number
      readonly success: number
      readonly durationMilliseconds: number
      readonly attribution: {
        readonly units: Array<{
          readonly instrumentHealth: {
            readonly sampleCount: number
            readonly validity: 'valid' | 'degraded' | 'invalid'
            readonly metrics: {
              readonly eventLoopDelayMilliseconds: number | null
              readonly timerDriftMilliseconds: number | null
              readonly queueDepth: number | null
              readonly writeLatencyMilliseconds: number | null
            }
          }
        }>
      }
    }
  }
}

describe('built-in self-test', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let upstreamUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    upstreamUrl = `http://127.0.0.1:${address.port}`
  })

  beforeEach(async () => {
    await testApp.reset()
    await testApp.stores.database.gateway.update({
      where: { id: 'system-mimicai' },
      data: { mimicaiBaseUrl: upstreamUrl },
    })
    await testApp.stores.database.gatewayEndpoint.update({
      where: {
        gatewayEndpointProtocolKey: {
          gatewayId: 'system-mimicai',
          protocol: 'openai-chat-completions',
        },
      },
      data: { baseUrl: upstreamUrl },
    })
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('seeds an immutable gateway, dataset revision, and self-test task', async () => {
    const gateways = await testApp.app.inject({ method: 'POST', url: '/gateway/list', payload: {} })
    const builtInGateway = gateways.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          endpoints: Array<{ protocol: string; baseUrl: string }>
        }>
      }
    }>().data.list.find((gateway) => gateway.id === 'system-mimicai')
    expect(builtInGateway).toMatchObject({
      name: 'MimicAI 内置',
      builtIn: true,
      endpoints: expect.arrayContaining([
        expect.objectContaining({ protocol: 'openai-chat-completions', baseUrl: upstreamUrl }),
      ]),
    })
    const unknownGateway = gateways.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          endpoints: Array<{ protocol: string; baseUrl: string }>
        }>
      }
    }>().data.list.find((gateway) => gateway.id === 'unknown-gateway')
    expect(unknownGateway).toMatchObject({
      name: '未知网关',
      builtIn: true,
      endpoints: expect.arrayContaining([
        expect.objectContaining({ protocol: 'openai-chat-completions', baseUrl: upstreamUrl }),
      ]),
    })

    const revisions = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/list',
      payload: {},
    })
    expect(revisions.json<{ data: { list: Array<{ datasetName: string }> } }>().data.list)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ datasetName: 'openai-chat-completions-agent-cache' }),
      ]))

    const tasks = await testApp.app.inject({ method: 'POST', url: '/test/task/list', payload: {} })
    const selfTest = tasks.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          experimentSpecification: {
            gatewayEndpoint: { id: string; gatewayId: string }
            datasetRevision: { id: string; datasetName: string } | null
            executionConfiguration: {
              concurrency: number
              requestsPerStage: number
            }
            measurementConfiguration: {
              timingPresetId: string | null
              timingPresetName: string | null
            }
          }
        }>
      }
    }>().data.list.find((task) => task.id === 'self-test')
    expect(selfTest).toMatchObject({
      name: 'MimicAI 内置自测',
      builtIn: true,
      experimentSpecification: {
        gatewayEndpoint: {
          gatewayId: 'system-mimicai',
        },
        datasetRevision: {
          datasetName: 'openai-chat-completions-agent-cache',
        },
        executionConfiguration: {
          concurrency: 4,
          requestsPerStage: 20,
        },
        measurementConfiguration: {
          timingPresetName: 'fast',
        },
      },
    })
    expect(selfTest?.experimentSpecification.gatewayEndpoint.id).toBeTruthy()
    expect(selfTest?.experimentSpecification.datasetRevision?.id).toBeTruthy()
    expect(selfTest?.experimentSpecification.measurementConfiguration.timingPresetId).toBeTruthy()

    const monitors = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/list',
      payload: {},
    })
    const selfMonitor = monitors.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          enabled: boolean
          intervalMilliseconds: number
          windowDays: number
          nextSampleTime: string | null
          experimentSpecification: {
            gatewayEndpoint: { id: string; gatewayId: string; protocol: string }
            datasetRevision: { id: string; datasetName: string } | null
            requestConfiguration: {
              model: string
              streaming: boolean
            }
            executionConfiguration: {
              concurrency: number
              requestsPerStage: number
            }
            measurementConfiguration: {
              timingPresetId: string | null
              timingPresetName: string | null
              startupComparisonGroupCount: number
            }
          }
        }>
      }
    }>().data.list.find((monitor) => monitor.id === 'self-monitor')
    expect(selfMonitor).toMatchObject({
      name: 'MimicAI 自身监控',
      builtIn: true,
      enabled: true,
      intervalMilliseconds: 60_000,
      windowDays: 7,
      experimentSpecification: {
        gatewayEndpoint: {
          id: selfTest?.experimentSpecification.gatewayEndpoint.id,
          gatewayId: 'system-mimicai',
          protocol: 'openai-chat-completions',
        },
        datasetRevision: {
          id: selfTest?.experimentSpecification.datasetRevision?.id,
          datasetName: 'openai-chat-completions-agent-cache',
        },
        requestConfiguration: {
          model: 'mimicai-demo',
          streaming: true,
        },
        executionConfiguration: {
          concurrency: 1,
          requestsPerStage: 1,
        },
        measurementConfiguration: {
          timingPresetId: selfTest?.experimentSpecification.measurementConfiguration.timingPresetId,
          timingPresetName: 'fast',
          startupComparisonGroupCount: 100,
        },
      },
    })
    expect(selfMonitor?.nextSampleTime).toBeTruthy()
    const openSchedule = await testApp.stores.database.monitorScheduleInterval.findFirst({
      where: { monitorId: 'self-monitor', endTime: null },
    })
    expect(openSchedule).toMatchObject({
      intervalMilliseconds: 60_000,
      endTime: null,
    })
    const unknownMonitor = monitors.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          enabled: boolean
          intervalMilliseconds: number
          experimentSpecification: {
            gatewayEndpoint: { gatewayId: string; protocol: string }
            datasetRevision: unknown | null
            requestConfiguration: { model: string; prompt: string | null; streaming: boolean }
            measurementConfiguration: { timingPresetName: string | null; startupComparisonGroupCount: number }
          }
        }>
      }
    }>().data.list.find((monitor) => monitor.id === 'unknown-gateway-monitor')
    expect(unknownMonitor).toMatchObject({
      name: '未知网关',
      builtIn: true,
      enabled: true,
      intervalMilliseconds: 60_000,
      experimentSpecification: {
        gatewayEndpoint: {
          gatewayId: 'unknown-gateway',
          protocol: 'openai-chat-completions',
        },
        datasetRevision: null,
        requestConfiguration: {
          model: 'mimicai-default',
          prompt: 'unknown gateway fallback',
          streaming: true,
        },
        measurementConfiguration: {
          timingPresetName: 'fast',
          startupComparisonGroupCount: 0,
        },
      },
    })
    const unknownSchedule = await testApp.stores.database.monitorScheduleInterval.findFirst({
      where: { monitorId: 'unknown-gateway-monitor', endTime: null },
    })
    expect(unknownSchedule).toMatchObject({
      intervalMilliseconds: 60_000,
      endTime: null,
    })

    const updateTask = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/update/self-test',
      payload: { name: 'changed' },
    })
    expect(updateTask.statusCode).toBe(400)
    expect(updateTask.body).toContain('BUILT_IN_TASK_READ_ONLY')

    const deleteTask = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/delete/self-test',
    })
    expect(deleteTask.statusCode).toBe(400)
    expect(deleteTask.body).toContain('BUILT_IN_TASK_READ_ONLY')

    const updateGateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/update/system-mimicai',
      payload: { description: 'changed' },
    })
    expect(updateGateway.statusCode).toBe(400)
    expect(updateGateway.body).toContain('BUILT_IN_GATEWAY_READ_ONLY')

    const deleteGateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/delete/system-mimicai',
    })
    expect(deleteGateway.statusCode).toBe(400)
    expect(deleteGateway.body).toContain('BUILT_IN_GATEWAY_READ_ONLY')

    const updateMonitor = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/update/unknown-gateway-monitor',
      payload: { name: 'changed' },
    })
    expect(updateMonitor.statusCode).toBe(400)
    expect(updateMonitor.body).toContain('BUILT_IN_MONITOR_READ_ONLY')

    const deleteMonitor = await testApp.app.inject({
      method: 'POST',
      url: '/test/monitor/delete/unknown-gateway-monitor',
    })
    expect(deleteMonitor.statusCode).toBe(400)
    expect(deleteMonitor.body).toContain('BUILT_IN_MONITOR_READ_ONLY')
  })

  it('runs the built-in self-test through the regular protocol path for at least 20 seconds', async () => {
    const run = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/run/self-test',
    })
    expect(run.statusCode).toBe(200)
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetail | null = null
    for (let attempt = 0; attempt < 180; attempt += 1) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/run/get/${runId}`,
      })
      detail = response.json<TestRunDetail>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }

    expect(detail).not.toBeNull()
    if (detail === null) throw new Error('self-test run detail missing')
    expect(detail.data.status).toBe('Success')
    expect(detail.data.probeRequestCount).toBe(210)
    expect(detail.data.formalRequestCount).toBe(20)
    expect(detail.data.requestCount).toBe(230)
    expect(detail.data.summary).toMatchObject({ total: 20, success: 20 })
    expect(detail.data.summary.durationMilliseconds).toBeGreaterThanOrEqual(20_000)
    const health = detail.data.summary.attribution.units[0]?.instrumentHealth
    expect(health?.sampleCount).toBeGreaterThan(0)
    expect(['valid', 'degraded']).toContain(health?.validity)
    expect(health?.metrics.eventLoopDelayMilliseconds).toBeTypeOf('number')
    expect(health?.metrics.timerDriftMilliseconds).toBeTypeOf('number')
  }, 45_000)
})
