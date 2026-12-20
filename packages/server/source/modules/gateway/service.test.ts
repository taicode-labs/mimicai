import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createTestApp } from '@root/server.test-support'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

describe('encrypted gateway management', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let baseUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    baseUrl = `http://127.0.0.1:${(testApp.app.server.address() as AddressInfo).port}`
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
        mimicaiBaseUrl: 'http://mimicai:8451/',
        defaultModel: 'mimicai-demo',
        endpoints: [
          { protocol: 'openai-chat-completions', baseUrl: 'https://gateway.example.com/' },
          { protocol: 'anthropic-messages', baseUrl: 'https://gateway.example.com/anthropic' },
        ],
      },
    })
    expect(created.statusCode).toBe(200)
    const view = created.json<{ data: Record<string, unknown> }>().data
    expect(view).toMatchObject({
      name: 'HK 主网关',
      apiKeySet: true,
      mimicaiBaseUrl: 'http://mimicai:8451',
      defaultModel: 'mimicai-demo',
      lastUsedTime: null,
      endpoints: expect.arrayContaining([
        expect.objectContaining({ protocol: 'openai-chat-completions', baseUrl: 'https://gateway.example.com' }),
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

    const usedTime = new Date('2026-12-16T08:30:00.000Z')
    await testApp.services.gateway.markUsed(String(view.id), usedTime)
    const usedList = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/list',
      payload: {},
    })
    expect(usedList.json<{
      data: { list: Array<{ id: string; lastUsedTime: string | null }> }
    }>().data.list.find((item) => item.id === view.id)?.lastUsedTime)
      .toBe(usedTime.toISOString())

    const updated = await testApp.app.inject({
      method: 'POST',
      url: `/gateway/update/${String(view.id)}`,
      payload: {
        description: '更新描述',
        mimicaiBaseUrl: 'http://host.docker.internal:8451/',
        defaultModel: 'mimicai-regression',
      },
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.json<{
      data: {
        apiKeySet: boolean
        mimicaiBaseUrl: string
        defaultModel: string
      }
    }>().data).toMatchObject({
      apiKeySet: true,
      mimicaiBaseUrl: 'http://host.docker.internal:8451',
      defaultModel: 'mimicai-regression',
    })

    const cleared = await testApp.app.inject({
      method: 'POST',
      url: `/gateway/update/${String(view.id)}`,
      payload: { apiKey: null },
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
        endpoints: [{ protocol: 'openai-chat-completions', baseUrl: 'http://gateway.test' }],
      },
    })
    const gatewayView = gateway.json<{
      data: { id: string; endpoints: Array<{ id: string; protocol: string }> }
    }>().data
    const gatewayId = gatewayView.id
    const endpointId = gatewayView.endpoints
      .find((endpoint) => endpoint.protocol === 'openai-chat-completions')?.id
    expect(endpointId).toBeTruthy()

    const missing = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'missing-gateway',
        experimentSpecification: {
          gatewayEndpointId: 'does-not-exist',
          requestConfiguration: { model: 'demo' },
        },
      },
    })
    expect(missing.statusCode).toBe(400)
    expect(missing.body).toContain('GATEWAY_ENDPOINT_NOT_FOUND')

    const unsupported = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'unsupported-protocol',
        experimentSpecification: {
          gatewayEndpointId: endpointId,
          requestConfiguration: { model: 'demo' },
        },
      },
    })
    expect(unsupported.statusCode).toBe(200)

    const task = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'gateway-reference',
        experimentSpecification: {
          gatewayEndpointId: endpointId,
          requestConfiguration: { model: 'demo' },
        },
      },
    })
    expect(task.statusCode).toBe(200)
    expect(task.json<{
      data: {
        experimentSpecification: {
          gatewayEndpoint: { id: string; gatewayId: string; gatewayName: string }
        }
      }
    }>().data).toMatchObject({
      experimentSpecification: {
        gatewayEndpoint: {
          id: endpointId,
          gatewayId,
          gatewayName: 'OpenAI only',
        },
      },
    })

    const removeEndpoint = await testApp.app.inject({
      method: 'POST',
      url: `/gateway/update/${gatewayId}`,
      payload: {
        endpoints: [{ protocol: 'anthropic-messages', baseUrl: 'http://gateway.test' }],
      },
    })
    expect(removeEndpoint.statusCode).toBe(400)
    expect(removeEndpoint.body).toContain('GATEWAY_ENDPOINT_IN_USE')

    const blocked = await testApp.app.inject({
      method: 'POST',
      url: `/gateway/delete/${gatewayId}`,
    })
    expect(blocked.statusCode).toBe(400)
    expect(blocked.body).toContain('GATEWAY_IN_USE')
  })

  it('tests the MimicAI upstream and the complete target gateway chain', async () => {
    const mimicai = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/test-mimicai',
      payload: {
        mimicaiBaseUrl: baseUrl,
        protocol: 'openai-chat-completions',
      },
    })
    expect(mimicai.statusCode).toBe(200)
    expect(mimicai.json<{
      data: {
        succeeded: boolean
        statusCode: number | null
        message: string
      }
    }>().data).toMatchObject({
      succeeded: true,
      statusCode: 200,
    })

    const response = await testApp.app.inject({
      method: 'POST',
      url: '/gateway/test',
      payload: {
        mimicaiBaseUrl: baseUrl,
        model: 'mimicai-demo',
        protocol: 'openai-chat-completions',
        baseUrl,
        apiKey: 'sk-local-gateway',
      },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json<{
      data: {
        succeeded: boolean
        mimicai: { succeeded: boolean; statusCode: number }
        gateway: { succeeded: boolean; mimicaiDetected: boolean; statusCode: number }
      }
    }>().data).toMatchObject({
      succeeded: true,
      mimicai: {
        succeeded: true,
        statusCode: 200,
      },
      gateway: {
        succeeded: true,
        mimicaiDetected: true,
        statusCode: 200,
      },
    })
  })

  it('accepts a gateway response when control headers are dropped but the user message marker survives', async () => {
    const proxy = createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const upstream = await fetch(`${baseUrl}${request.url ?? '/'}`, {
        method: request.method ?? 'POST',
        headers: {
          'content-type': request.headers['content-type'] ?? 'application/json',
          ...(typeof request.headers.accept === 'string' ? { accept: request.headers.accept } : {}),
        },
        body: Buffer.concat(chunks),
      })
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      })
      response.end(await upstream.text())
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    try {
      const address = proxy.address() as AddressInfo
      const result = await testApp.app.inject({
        method: 'POST',
        url: '/gateway/test',
        payload: {
          mimicaiBaseUrl: baseUrl,
          model: 'mimicai-demo',
          protocol: 'openai-chat-completions',
          baseUrl: `http://127.0.0.1:${address.port}`,
          apiKey: 'sk-local-gateway',
        },
      })
      expect(result.statusCode).toBe(200)
      expect(result.json<{
        data: {
          succeeded: boolean
          mimicai: { succeeded: boolean; statusCode: number }
          gateway: { succeeded: boolean; mimicaiDetected: boolean; statusCode: number }
        }
      }>().data).toMatchObject({
        succeeded: true,
        mimicai: { succeeded: true, statusCode: 200 },
        gateway: { succeeded: true, mimicaiDetected: true, statusCode: 200 },
      })
    } finally {
      await new Promise<void>((resolve, reject) => {
        proxy.close((error) => {
          if (error === undefined) resolve()
          else reject(error)
        })
      })
    }
  })

  it('rejects a gateway response when both headers and user message control markers are lost', async () => {
    const proxy = createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks)
        .toString('utf8')
        .replace(/\[\[mimicai-control:v1:[A-Za-z0-9_-]+\]\]/g, '')
      const upstream = await fetch(`${baseUrl}${request.url ?? '/'}`, {
        method: request.method ?? 'POST',
        headers: {
          'content-type': request.headers['content-type'] ?? 'application/json',
          ...(typeof request.headers.accept === 'string' ? { accept: request.headers.accept } : {}),
        },
        body,
      })
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      })
      response.end(await upstream.text())
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    try {
      const address = proxy.address() as AddressInfo
      const result = await testApp.app.inject({
        method: 'POST',
        url: '/gateway/test',
        payload: {
          mimicaiBaseUrl: baseUrl,
          model: 'mimicai-demo',
          protocol: 'openai-chat-completions',
          baseUrl: `http://127.0.0.1:${address.port}`,
          apiKey: 'sk-local-gateway',
        },
      })
      expect(result.statusCode).toBe(200)
      expect(result.json<{
        data: {
          succeeded: boolean
          mimicai: { succeeded: boolean; statusCode: number }
          gateway: { succeeded: boolean; mimicaiDetected: boolean; statusCode: number }
        }
      }>().data).toMatchObject({
        succeeded: false,
        mimicai: { succeeded: true, statusCode: 200 },
        gateway: { succeeded: false, mimicaiDetected: false, statusCode: 200 },
      })
    } finally {
      await new Promise<void>((resolve, reject) => {
        proxy.close((error) => {
          if (error === undefined) resolve()
          else reject(error)
        })
      })
    }
  })
})
