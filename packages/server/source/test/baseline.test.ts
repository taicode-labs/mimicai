import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

describe('protocol baseline probe', () => {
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

  it('serves a minimal Chat Completions JSON response without observations', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'x-mimicai-baseline': '1' },
      payload: {
        model: 'baseline-model',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      },
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['x-mimicai-baseline']).toBe('1')
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.json()).toMatchObject({
      object: 'chat.completion',
      model: 'baseline-model',
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })

    await testApp.services.observation.flush()
    const summary = await testApp.app.inject({ method: 'POST', url: '/replay/summary/get', payload: { hours: 1 } })
    expect(summary.json<{ data: { total: number } }>().data.total).toBe(0)
  })

  it('serves minimal SSE for OpenAI Responses and Anthropic Messages', async () => {
    const responses = await testApp.app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: { 'x-mimicai-baseline': '1', accept: 'text/event-stream' },
      payload: { model: 'baseline-model', stream: true, input: 'ping' },
    })
    expect(responses.statusCode).toBe(200)
    expect(responses.headers['content-type']).toContain('text/event-stream')
    expect(responses.body).toContain('response.completed')

    const anthropic = await testApp.app.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: { 'x-mimicai-baseline': '1', accept: 'text/event-stream' },
      payload: { model: 'baseline-model', stream: true, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] },
    })
    expect(anthropic.statusCode).toBe(200)
    expect(anthropic.headers['content-type']).toContain('text/event-stream')
    expect(anthropic.body).toContain('message_start')
    expect(anthropic.body).toContain('message_stop')
  })

  it('serves minimal Gemini JSON and removes the old standalone nop route', async () => {
    const gemini = await testApp.app.inject({
      method: 'POST',
      url: '/v1beta/models/gemini-baseline:generateContent',
      headers: { 'x-mimicai-baseline': '1', accept: 'application/json' },
      payload: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
    })
    expect(gemini.statusCode).toBe(200)
    expect(gemini.json()).toMatchObject({
      modelVersion: 'gemini-baseline',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { totalTokenCount: 2 },
    })

    const removed = await testApp.app.inject({ method: 'GET', url: '/nop' })
    expect(removed.statusCode).toBe(404)
  })
})
