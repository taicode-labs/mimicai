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
    usage: { inputUnits: 2, outputUnits: 4, totalUnits: 6 },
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
    expect(response.headers.get('x-mimicai-request-id')).not.toBeNull()
    const text = await response.text()
    expect(text).toContain('pong')
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)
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
  })

  it('keeps unmatched raw requests as 404 unless synthetic mode is explicit', async () => {
    const body = {
      model: 'unmatched-raw-model',
      stream: true,
      messages: [{ role: 'user', content: 'unique-unmatched-raw-marker-7f0e5b2a' }],
    }
    const unmatched = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
    })
    expect(unmatched.status).toBe(404)
    expect((await unmatched.json() as { error: { code: string } }).error.code).toBe('NO_MATCHING_ENTRY')

    const synthetic = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'x-mimicai-synthetic': '1',
        'x-mimicai-latency-ms': '15',
        'x-mimicai-generation-speed': '200',
      },
      body: JSON.stringify(body),
    })
    expect(synthetic.status).toBe(200)
    expect(synthetic.headers.get('x-mimicai-source')).toBe('synthetic')
    expect(synthetic.headers.get('x-mimicai-output-units')).toBe('8')
    const stream = await synthetic.text()
    expect(stream).toContain('mimicai ')
    expect(stream).toContain('synthetic ')
    expect(stream).toContain('output')
  })

  it('retires the legacy replay observation endpoint', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/replay/summary/get',
      payload: { hours: 1 },
    })
    expect(response.statusCode).toBe(404)
  })

  it('serves Google Gemini streaming data on the v1beta route', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install/google-gemini-demo',
      payload: { replace: true },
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
      url: '/dataset/install/google-gemini-tiny',
      payload: { replace: true },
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

  it('uses the latest revision by dataset name and the exact revision when pinned', async () => {
    const latest = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/get/replay-test',
      payload: {},
    })
    const firstRevisionId = latest.json<{ data: { id: string } }>().data.id

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: {
        ...CASSETTE,
        version: '2.0.0',
        replace: true,
        entries: [{
          ...CASSETTE.entries[0],
          response: {
            ...CASSETTE.entries[0]!.response,
            stream: [
              ...CASSETTE.entries[0]!.response.stream.slice(0, -2),
              {
                data: JSON.stringify({
                  id: 'chatcmpl-test',
                  object: 'chat.completion.chunk',
                  model: 'mimicai-test',
                  choices: [{
                    index: 0,
                    delta: { role: 'assistant', content: 'newer-pong' },
                    finish_reason: null,
                  }],
                }),
              },
              ...CASSETTE.entries[0]!.response.stream.slice(-2),
            ],
          },
        }],
      },
    })
    expect(second.statusCode).toBe(200)

    const request = {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(CASSETTE.entries[0].request.body),
    } as const
    const latestResponse = await fetch(
      `${baseUrl}/v1/chat/completions?cassette=replay-test&latency_ms=1&generation_speed=1000`,
      request,
    )
    expect(await latestResponse.text()).toContain('newer-pong')

    const pinnedResponse = await fetch(
      `${baseUrl}/v1/chat/completions?dataset_revision=${firstRevisionId}&latency_ms=1&generation_speed=1000`,
      request,
    )
    expect(pinnedResponse.status).toBe(200)
    const pinnedText = await pinnedResponse.text()
    expect(pinnedText).toContain('pong')
    expect(pinnedText).not.toContain('newer-pong')
  })
})
