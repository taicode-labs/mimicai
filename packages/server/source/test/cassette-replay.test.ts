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

  it('streams the recorded cassette with fixed TTFT and TPS', async () => {
    const started = Date.now()
    const response = await fetch(`${baseUrl}/v1/chat/completions?cassette=replay-test&ttft_ms=40&tps=50`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ model: 'mimicai-test', stream: true, messages: [{ role: 'user', content: 'ping' }] }),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-ttft-ms')).toBe('40')
    const text = await response.text()
    expect(text).toContain('pong')
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)

    await testApp.services.observation.flush()
    const summary = await testApp.app.inject({ method: 'POST', url: '/replay/summary/get', payload: { hours: 1 } })
    const body = summary.json<{ data: { total: number; success: number; avgTps: number | null } }>()
    expect(body.data.total).toBe(1)
    expect(body.data.success).toBe(1)
    expect(body.data.avgTps).not.toBeNull()
  })
})
