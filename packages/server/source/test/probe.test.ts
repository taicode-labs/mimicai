import { applyProtocolRequestControl } from '@root/protocols'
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

  it('serves a minimal Chat Completions JSON response without matching a dataset entry', async () => {
    const path = '/v1/chat/completions'
    const body = applyProtocolRequestControl('openai-chat-completions', {
      path,
      body: {
        model: 'baseline-model',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      },
      headers: {},
    }, {
      taskId: 'probe-chat-json',
      planId: null,
      requestKind: 'empty-task',
    }).body as Record<string, unknown>
    const response = await testApp.app.inject({
      method: 'POST',
      url: path,
      payload: body,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['x-mimicai-empty-task']).toBeUndefined()
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.json()).toMatchObject({
      object: 'chat.completion',
      model: 'baseline-model',
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  })

  it('serves minimal SSE for OpenAI Responses and Anthropic Messages', async () => {
    const responsesBody = applyProtocolRequestControl('openai-responses', {
      path: '/v1/responses',
      body: { model: 'baseline-model', stream: true, input: 'ping' },
      headers: {},
    }, {
      taskId: 'probe-responses',
      planId: null,
      requestKind: 'empty-task',
    }).body as Record<string, unknown>
    const responses = await testApp.app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers: { accept: 'text/event-stream' },
      payload: responsesBody,
    })
    expect(responses.statusCode).toBe(200)
    expect(responses.headers['content-type']).toContain('text/event-stream')
    expect(responses.body).toContain('response.completed')

    const anthropicBody = applyProtocolRequestControl('anthropic-messages', {
      path: '/v1/messages',
      body: {
        model: 'baseline-model',
        stream: true,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }],
      },
      headers: {},
    }, {
      taskId: 'probe-anthropic',
      planId: null,
      requestKind: 'empty-task',
    }).body as Record<string, unknown>
    const anthropic = await testApp.app.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: { accept: 'text/event-stream' },
      payload: anthropicBody,
    })
    expect(anthropic.statusCode).toBe(200)
    expect(anthropic.headers['content-type']).toContain('text/event-stream')
    expect(anthropic.body).toContain('message_start')
    expect(anthropic.body).toContain('message_stop')
  })

  it('serves minimal Gemini JSON and removes the old standalone nop route', async () => {
    const geminiBody = applyProtocolRequestControl('google-gemini', {
      path: '/v1beta/models/gemini-baseline:generateContent',
      body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
      headers: {},
    }, {
      taskId: 'monitor:12345678-1234-1234-1234-123456789abc',
      planId: null,
      requestKind: 'empty-task',
    }).body as Record<string, unknown>
    const gemini = await testApp.app.inject({
      method: 'POST',
      url: '/v1beta/models/gemini-baseline:generateContent',
      headers: { accept: 'application/json' },
      payload: geminiBody,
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
