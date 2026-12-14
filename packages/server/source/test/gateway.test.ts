import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

describe('encrypted gateway management', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('encrypts API keys and never exposes plaintext or ciphertext through gateway APIs', async () => {
    const secret = 'sk-gateway-encryption-check'
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name: 'HK 主网关',
        description: '生产链路压测',
        apiKey: secret,
        endpoints: [
          { protocol: 'openai-chat', baseUrl: 'https://gateway.example.com/' },
          { protocol: 'anthropic-messages', baseUrl: 'https://gateway.example.com/anthropic' },
        ],
      },
    })
    expect(created.statusCode).toBe(200)
    const view = created.json<{ data: Record<string, unknown> }>().data
    expect(view).toMatchObject({
      name: 'HK 主网关',
      apiKeySet: true,
      endpoints: expect.arrayContaining([
        { protocol: 'openai-chat', baseUrl: 'https://gateway.example.com' },
      ]),
    })
    expect(view).not.toHaveProperty('apiKey')
    expect(view).not.toHaveProperty('apiKeyCiphertext')
    expect(created.body).not.toContain(secret)

    const stored = await testApp.stores.database.gateway.findUniqueOrThrow({
      where: { id: String(view.id) },
      select: { apiKeyCiphertext: true },
    })
    expect(stored.apiKeyCiphertext).toMatch(/^v1\./)
    expect(stored.apiKeyCiphertext).not.toContain(secret)

    const list = await testApp.app.inject({ method: 'POST', url: '/gateway/list', payload: {} })
    expect(list.statusCode).toBe(200)
    expect(list.body).not.toContain(secret)
    expect(list.body).not.toContain(String(stored.apiKeyCiphertext))
    expect(list.json<{ data: { list: Array<Record<string, unknown>> } }>().data.list[0])
      .not.toHaveProperty('apiKeyCiphertext')

    const updated = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/update',
      payload: { gatewayId: view.id, description: '更新描述' },
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.json<{ data: { apiKeySet: boolean } }>().data.apiKeySet).toBe(true)

    const cleared = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/update',
      payload: { gatewayId: view.id, apiKey: null },
    })
    expect(cleared.statusCode).toBe(200)
    expect(cleared.json<{ data: { apiKeySet: boolean } }>().data.apiKeySet).toBe(false)
  })

  it('requires an existing gateway with a matching protocol endpoint for tasks', async () => {
    const gateway = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/create',
      payload: {
        name: 'OpenAI only',
        endpoints: [{ protocol: 'openai-chat', baseUrl: 'http://gateway.test' }],
      },
    })
    const gatewayId = gateway.json<{ data: { id: string } }>().data.id

    const missing = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'missing-gateway',
        gatewayId: 'does-not-exist',
        protocol: 'openai-chat',
        model: 'demo',
      },
    })
    expect(missing.statusCode).toBe(400)

    const unsupported = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'unsupported-protocol',
        gatewayId,
        protocol: 'anthropic-messages',
        model: 'demo',
        path: '/v1/messages',
      },
    })
    expect(unsupported.statusCode).toBe(400)

    const task = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'gateway-reference',
        gatewayId,
        protocol: 'openai-chat',
        model: 'demo',
      },
    })
    expect(task.statusCode).toBe(200)
    expect(task.json<{ data: { gatewayId: string; gatewayName: string } }>().data).toMatchObject({
      gatewayId,
      gatewayName: 'OpenAI only',
    })

    const blocked = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/delete',
      payload: { gatewayId },
    })
    expect(blocked.statusCode).toBe(400)
    expect(blocked.body).toContain('GATEWAY_IN_USE')
  })
})
