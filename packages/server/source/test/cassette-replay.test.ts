import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const CASSETTE = {
  name: 'replay-test',
  entries: [{
    sequence: 0,
    request: {
      method: 'POST',
      path: '/v1/chat/completions',
      body: { model: 'mimicai-test', stream: true, messages: [{ role: 'user', content: 'ping' }] },
    },
    response: {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      stream: [
        { data: JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', model: 'mimicai-test', choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }] }) },
        { data: JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', model: 'mimicai-test', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) },
        { data: '[DONE]' },
      ],
    },
    usage: { inputTokens: 2, outputTokens: 4, totalTokens: 6 },
  }],
}

describe('cassette import and replay', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let baseUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${address.port}`
  })

  beforeEach(async () => {
    await testApp.reset()
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: { ...CASSETTE, replace: true },
    })
    expect(imported.statusCode).toBe(200)
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('streams the recorded cassette with fixed latency and generation speed', async () => {
    const started = Date.now()
    const response = await fetch(`${baseUrl}/v1/chat/completions?cassette=replay-test&latency_ms=40&generation_speed=50`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ model: 'mimicai-test', stream: true, messages: [{ role: 'user', content: 'ping' }] }),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-latency-ms')).toBe('40')
    expect(response.headers.get('x-mimicai-generation-speed')).toBe('50.000')
    expect(response.headers.get('x-mimicai-protocol')).toBe('openai-chat')
    expect(response.headers.get('x-mimicai-cassette-version')).toBe('1.0.0')
    const text = await response.text()
    expect(text).toContain('pong')
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)

    await testApp.services.observation.flush()
    const summary = await testApp.app.inject({ method: 'POST', url: '/replay/summary/get', payload: { hours: 1 } })
    const body = summary.json<{
      data: {
        total: number
        success: number
        latencyAvgMs: number | null
        generationSpeedAvg: number | null
        throughputSpeedAvg: number | null
      }
    }>()
    expect(body.data.total).toBe(1)
    expect(body.data.success).toBe(1)
    expect(body.data.latencyAvgMs).not.toBeNull()
    expect(body.data.generationSpeedAvg).not.toBeNull()
    expect(body.data.throughputSpeedAvg).not.toBeNull()
  })

  it('enforces an explicit protocol filter during matching', async () => {
    const started = Date.now()
    const response = await fetch(`${baseUrl}/v1/chat/completions?cassette=replay-test&protocol=anthropic-messages&latency_ms=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(CASSETTE.entries[0].request.body),
    })
    expect(response.status).toBe(404)
    expect((await response.json() as { error: { code: string } }).error.code).toBe('NO_MATCHING_ENTRY')
    expect(Date.now() - started).toBeLessThan(1000)

    await testApp.services.observation.flush()
    const list = await testApp.app.inject({
      method: 'POST',
      url: '/replay/request/list',
      payload: { protocol: 'anthropic-messages' },
    })
    const body = list.json<{ data: { list: Array<{ protocol: string | null; status: string }> } }>()
    expect(body.data.list[0]).toMatchObject({ protocol: 'anthropic-messages', status: 'miss' })
  })

  it('serves Google Gemini streaming data on the v1beta route', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install',
      payload: { id: 'google-gemini-demo', replace: true },
    })
    expect(installed.statusCode).toBe(200)

    const response = await fetch(`${baseUrl}/v1beta/models/gemini-mimicai-demo:streamGenerateContent?cassette=google-gemini-demo&latency_ms=20&generation_speed=100`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [{ text: 'Explain a gateway replay baseline in one sentence.' }],
        }],
        generationConfig: { maxOutputTokens: 128 },
      }),
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-protocol')).toBe('google-gemini')
    const text = await response.text()
    expect(text).toContain('candidates')
    expect(text).toContain('usageMetadata')
  })

  it('matches a Gemini streaming request against a generateContent cassette entry', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install',
      payload: { id: 'google-gemini-tiny', replace: true },
    })
    expect(installed.statusCode).toBe(200)

    const response = await fetch(
      `${baseUrl}/v1beta/models/gemini-mimicai-demo:streamGenerateContent?cassette=google-gemini-tiny&latency_ms=1&generation_speed=1000`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [{ text: 'Summarize the gateway replay requirements for tiny in one short paragraph.' }],
          }],
          generationConfig: { maxOutputTokens: 16 },
        }),
      },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-cassette')).toBe('google-gemini-tiny')
    const text = await response.text()
    expect(text).toContain('candidates')
    expect(text).toContain('usageMetadata')
  })
})
