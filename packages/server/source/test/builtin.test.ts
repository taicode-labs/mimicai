import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

interface TestRunDetail {
  readonly data: {
    readonly status: string
    readonly baselineRequestCount: number
    readonly warmupRequestCount: number
    readonly formalRequestCount: number
    readonly summary: {
      readonly total: number
      readonly success: number
      readonly durationMs: number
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
    await testApp.stores.database.gatewayEndpoint.update({
      where: {
        gatewayEndpointProtocolKey: {
          gatewayId: 'system-mimicai',
          protocol: 'openai-chat',
        },
      },
      data: { baseUrl: upstreamUrl },
    })
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('seeds an immutable gateway, cassette, and self-test task', async () => {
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
        expect.objectContaining({ protocol: 'openai-chat', baseUrl: upstreamUrl }),
      ]),
    })

    const cassettes = await testApp.app.inject({ method: 'POST', url: '/cassette/list', payload: {} })
    expect(cassettes.json<{ data: { list: Array<{ name: string }> } }>().data.list)
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'openai-chat-agent-cache' })]))

    const tasks = await testApp.app.inject({ method: 'POST', url: '/test/task/list', payload: {} })
    const selfTest = tasks.json<{
      data: {
        list: Array<{
          id: string
          name: string
          builtIn: boolean
          gatewayEndpointId: string
          gatewayId: string
          cassetteId: string | null
          cassetteName: string | null
          timingProfileId: string | null
          timingProfileName: string | null
          concurrency: number
          requestsPerStage: number
        }>
      }
    }>().data.list.find((task) => task.id === 'self-test')
    expect(selfTest).toMatchObject({
      name: 'MimicAI 自测',
      builtIn: true,
      gatewayId: 'system-mimicai',
      cassetteName: 'openai-chat-agent-cache',
      timingProfileName: 'fast',
      concurrency: 4,
      requestsPerStage: 20,
    })
    expect(selfTest?.gatewayEndpointId).toBeTruthy()
    expect(selfTest?.cassetteId).toBeTruthy()
    expect(selfTest?.timingProfileId).toBeTruthy()

    const updateTask = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/update',
      payload: { taskId: 'self-test', name: 'changed' },
    })
    expect(updateTask.statusCode).toBe(400)
    expect(updateTask.body).toContain('BUILT_IN_TASK_READ_ONLY')

    const deleteTask = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/delete',
      payload: { taskId: 'self-test' },
    })
    expect(deleteTask.statusCode).toBe(400)
    expect(deleteTask.body).toContain('BUILT_IN_TASK_READ_ONLY')

    const updateGateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/update',
      payload: { gatewayId: 'system-mimicai', description: 'changed' },
    })
    expect(updateGateway.statusCode).toBe(400)
    expect(updateGateway.body).toContain('BUILT_IN_GATEWAY_READ_ONLY')

    const deleteGateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/delete',
      payload: { gatewayId: 'system-mimicai' },
    })
    expect(deleteGateway.statusCode).toBe(400)
    expect(deleteGateway.body).toContain('BUILT_IN_GATEWAY_READ_ONLY')
  })

  it('runs the built-in self-test through the regular protocol path for at least 20 seconds', async () => {
    const run = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/run',
      payload: { taskId: 'self-test' },
    })
    expect(run.statusCode).toBe(200)
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: TestRunDetail | null = null
    for (let attempt = 0; attempt < 180; attempt += 1) {
      const response = await testApp.app.inject({
        method: 'POST',
        url: '/test/run/get',
        payload: { runId },
      })
      detail = response.json<TestRunDetail>()
      if (detail.data.status !== 'Pending' && detail.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }

    expect(detail).not.toBeNull()
    if (detail === null) throw new Error('self-test run detail missing')
    expect(detail.data.status).toBe('Success')
    expect(detail.data.baselineRequestCount).toBe(2)
    expect(detail.data.warmupRequestCount).toBe(1)
    expect(detail.data.formalRequestCount).toBe(20)
    expect(detail.data.summary).toMatchObject({ total: 20, success: 20 })
    expect(detail.data.summary.durationMs).toBeGreaterThanOrEqual(20_000)
  }, 45_000)
})
