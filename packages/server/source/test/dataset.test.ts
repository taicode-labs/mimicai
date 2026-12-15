import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

describe('dataset management', () => {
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

  it('lists protocol-aware built-in datasets from the repository index', async () => {
    const response = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    expect(response.statusCode).toBe(200)

    const body = response.json<{
      data: {
        protocols: Array<{ id: string }>
        list: Array<{
          name: string
          origin: string
          installed: boolean
          protocol: string
          version: string
          sha256: string
          requestPath: string | null
          requestBytes: number
          responseBytes: number
        }>
      }
    }>()
    expect(body.data.list).toHaveLength(32)
    expect(body.data.list.map((item) => item.name)).toContain('openai-chat-demo')
    expect(body.data.list.map((item) => item.name)).toEqual(expect.arrayContaining([
      'openai-responses-demo',
      'anthropic-messages-demo',
      'google-gemini-demo',
      'openai-chat-tiny',
      'openai-chat-prompt-32k',
      'openai-chat-output-1k',
      'openai-chat-balanced',
      'openai-chat-heavy',
      'openai-chat-agent-cache',
      'openai-chat-agent-heavy',
      'openai-responses-heavy',
      'openai-responses-agent-cache',
      'openai-responses-agent-heavy',
      'anthropic-messages-heavy',
      'anthropic-messages-agent-cache',
      'anthropic-messages-agent-heavy',
      'google-gemini-heavy',
      'google-gemini-agent-cache',
      'google-gemini-agent-heavy',
    ]))
    expect(body.data.protocols.map((item) => item.id)).toEqual([
      'openai-chat',
      'openai-responses',
      'anthropic-messages',
      'google-gemini',
    ])
    expect(body.data.list.every((item) => item.origin === 'builtin')).toBe(true)
    expect(body.data.list.every((item) => item.protocol !== '' && item.version === '1.0.0')).toBe(true)
    expect(body.data.list.every((item) => /^[a-f0-9]{64}$/.test(item.sha256))).toBe(true)
    expect(body.data.list.every((item) => item.requestPath !== null)).toBe(true)
    expect(body.data.list.every((item) => item.requestBytes > 0 && item.responseBytes > 0)).toBe(true)

    for (const protocol of ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-gemini']) {
      const tiny = body.data.list.find((item) => item.name === `${protocol}-tiny`)
      const prompt = body.data.list.find((item) => item.name === `${protocol}-prompt-32k`)
      const output = body.data.list.find((item) => item.name === `${protocol}-output-1k`)
      const heavy = body.data.list.find((item) => item.name === `${protocol}-heavy`)
      const agentCache = body.data.list.find((item) => item.name === `${protocol}-agent-cache`)
      const agentHeavy = body.data.list.find((item) => item.name === `${protocol}-agent-heavy`)
      expect(tiny?.requestBytes).toBeLessThan(1024)
      expect(prompt?.requestBytes).toBeGreaterThan(32 * 1024)
      expect(output?.responseBytes).toBeGreaterThan(4000)
      expect(heavy?.requestBytes).toBeGreaterThan(64 * 1024)
      expect(heavy?.responseBytes).toBeGreaterThan(output?.responseBytes ?? 0)
      expect(agentCache?.requestBytes).toBeGreaterThan(400 * 1024)
      expect(agentCache?.responseBytes).toBeGreaterThan(24 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(750 * 1024)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(90 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(agentCache?.requestBytes ?? 0)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(agentCache?.responseBytes ?? 0)
    }
  })

  it('installs every protocol dataset and preserves version plus checksum', async () => {
    for (const id of ['openai-chat-demo', 'openai-responses-demo', 'anthropic-messages-demo', 'google-gemini-demo']) {
      const install = await testApp.app.inject({
        method: 'POST',
        url: '/dataset/install',
        payload: { id, replace: true },
      })
      expect(install.statusCode).toBe(200)
    }

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{
      data: {
        list: Array<{
          name: string
          installed: boolean
          installedVersion: string | null
          installedSha256: string | null
          protocol: string
        }>
      }
    }>()
    const demo = body.data.list.find((item) => item.name === 'google-gemini-demo')
    expect(demo?.installed).toBe(true)
    expect(demo?.installedVersion).toBe('1.0.0')
    expect(demo?.protocol).toBe('google-gemini')
    expect(demo?.installedSha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('uploads protocol metadata and lists the installed upload as a dataset', async () => {
    const upload = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'custom-responses',
        description: '自定义 Responses 数据',
        protocol: 'openai-responses',
        version: '2.1.0',
        entries: [{
          request: {
            method: 'POST',
            path: '/v1/responses',
            body: { model: 'custom-model', input: 'ping' },
          },
          response: {
            status: 200,
            body: { id: 'resp_custom', output_text: 'pong' },
          },
        }],
      },
    })
    expect(upload.statusCode).toBe(200)

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{
      data: {
        list: Array<{
          name: string
          origin: string
          installed: boolean
          protocol: string
          version: string
          installedVersion: string | null
          sha256: string
          updateAvailable: boolean
        }>
      }
    }>()
    const custom = body.data.list.find((item) => item.name === 'custom-responses')
    expect(custom).toMatchObject({
      origin: 'upload',
      installed: true,
      protocol: 'openai-responses',
      version: '2.1.0',
      installedVersion: '2.1.0',
      updateAvailable: false,
    })
    expect(custom?.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('infers a protocol for an uploaded entry array and rejects invalid versions', async () => {
    const inferred = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'inferred-anthropic',
        entries: [{
          request: { method: 'POST', path: '/v1/messages', body: { model: 'claude-test', messages: [] } },
          response: { status: 200, body: { id: 'msg_test', content: [] } },
        }],
      },
    })
    expect(inferred.statusCode).toBe(200)
    expect(inferred.json<{ data: { protocol: string; version: string } }>().data).toMatchObject({
      protocol: 'anthropic-messages',
      version: '1.0.0',
    })

    const invalid = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'invalid-version',
        version: 'latest',
        entries: [{ request: { path: '/v1/chat/completions', body: {} }, response: { body: {} } }],
      },
    })
    expect(invalid.statusCode).toBe(400)
  })

  it('rejects protocols and paths that are not registered in code', async () => {
    const unsupported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'unsupported-upload',
        protocol: 'acme-completion',
        entries: [{
          request: { method: 'POST', path: '/v2/acme/complete', body: {} },
          response: { status: 200, body: { ok: true } },
        }],
      },
    })
    expect(unsupported.statusCode).toBe(400)
    expect(unsupported.json<{ status: string }>().status).toBe('UNSUPPORTED_PROTOCOL')

    const unknownPath = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'unknown-path-upload',
        entries: [{
          request: { method: 'POST', path: '/v2/acme/complete', body: {} },
          response: { status: 200, body: { ok: true } },
        }],
      },
    })
    expect(unknownPath.statusCode).toBe(400)
    expect(unknownPath.json<{ status: string }>().status).toBe('PROTOCOL_REQUIRED')

    const importUnsupported = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: {
        name: 'unsupported-import',
        protocol: 'acme-completion',
        entries: [{
          request: { method: 'POST', path: '/v1/chat/completions', body: {} },
          response: { status: 200, body: {} },
        }],
      },
    })
    expect(importUnsupported.statusCode).toBe(400)
    expect(importUnsupported.json<{ status: string }>().status).toBe('UNSUPPORTED_PROTOCOL')
  })
})
