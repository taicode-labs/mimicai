import { pathVariants } from '@helpers/matcher'
import {
  buildBaselineRequest,
  buildProtocolHeaders,
  buildSyntheticResponse,
  buildTaskRequest,
  getBuiltinProtocol,
  inferProtocolFromPath,
  listBuiltinProtocols,
} from '@root/protocols'
import { describe, expect, it } from 'vitest'

describe('protocol registry', () => {
  it('maps built-in request paths to their protocol ids', () => {
    expect(inferProtocolFromPath('/v1/chat/completions')?.id).toBe('openai-chat')
    expect(inferProtocolFromPath('/v1/responses')?.id).toBe('openai-responses')
    expect(inferProtocolFromPath('/v1/messages')?.id).toBe('anthropic-messages')
    expect(inferProtocolFromPath('/v1beta/models/gemini-pro:streamGenerateContent')?.id).toBe('google-gemini')
    expect(inferProtocolFromPath('/v1/unknown')).toBeNull()
  })

  it('only exposes protocols registered by code adapters', () => {
    expect(listBuiltinProtocols().map((protocol) => protocol.id)).toEqual([
      'openai-chat',
      'openai-responses',
      'anthropic-messages',
      'google-gemini',
    ])
    expect(getBuiltinProtocol('acme-completion')).toBeNull()
  })

  it('builds minimal legal requests for every built-in protocol', () => {
    expect(buildBaselineRequest('openai-chat', {
      path: '/v1/chat/completions',
      model: 'demo',
      streaming: true,
    })).toEqual({
      path: '/v1/chat/completions',
      body: { model: 'demo', stream: true, messages: [{ role: 'user', content: 'ping' }] },
    })
    expect(buildBaselineRequest('openai-responses', {
      path: '/v1/responses',
      model: 'demo',
      streaming: false,
    })).toEqual({
      path: '/v1/responses',
      body: { model: 'demo', stream: false, input: 'ping' },
    })
    expect(buildBaselineRequest('anthropic-messages', {
      path: '/v1/messages',
      model: 'demo',
      streaming: true,
    })).toEqual({
      path: '/v1/messages',
      body: {
        model: 'demo',
        stream: true,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      },
    })
    expect(buildBaselineRequest('google-gemini', {
      path: '/v1beta/models/demo:generateContent',
      model: 'demo',
      streaming: true,
    })).toEqual({
      path: '/v1beta/models/demo:streamGenerateContent',
      body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
    })
  })

  it('treats Gemini streaming and non-streaming paths as the same cassette target', () => {
    const recorded = pathVariants('/v1beta/models/demo:generateContent')
    const streaming = pathVariants('/v1beta/models/demo:streamGenerateContent')
    expect(recorded.every((path) => streaming.includes(path))).toBe(true)
  })

  it('normalizes a model-less Gemini path for task and baseline execution', () => {
    expect(buildTaskRequest('google-gemini', {
      path: '/v1beta/models',
      model: 'demo',
      streaming: false,
      prompt: null,
      index: 0,
      sourceBody: null,
      protocolConfig: {},
    }).path).toBe('/v1beta/models/demo:generateContent')
    expect(buildBaselineRequest('google-gemini', {
      path: '/v1beta/models',
      model: 'demo',
      streaming: true,
    }).path).toBe('/v1beta/models/demo:streamGenerateContent')
  })

  it('builds protocol-specific authentication headers from one API key', () => {
    const base = { apiKey: 'secret', streaming: true, protocolConfig: {} }
    expect(buildProtocolHeaders('openai-chat', base)).toEqual({ authorization: 'Bearer secret' })
    expect(buildProtocolHeaders('openai-responses', base)).toEqual({ authorization: 'Bearer secret' })
    expect(buildProtocolHeaders('anthropic-messages', base)).toEqual({
      'anthropic-version': '2023-06-01',
      'x-api-key': 'secret',
    })
    expect(buildProtocolHeaders('google-gemini', base)).toEqual({ 'x-goog-api-key': 'secret' })
  })

  it('synthesizes a legal response and usage for every built-in protocol', () => {
    const cases = [
      {
        protocol: 'openai-chat',
        path: '/v1/chat/completions',
        body: { model: 'demo', stream: true, messages: [{ role: 'user', content: 'ping' }] },
      },
      {
        protocol: 'openai-responses',
        path: '/v1/responses',
        body: { model: 'demo', stream: true, input: 'ping' },
      },
      {
        protocol: 'anthropic-messages',
        path: '/v1/messages',
        body: { model: 'demo', stream: true, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] },
      },
      {
        protocol: 'google-gemini',
        path: '/v1beta/models/demo:streamGenerateContent',
        body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
      },
    ] as const

    for (const item of cases) {
      const response = buildSyntheticResponse(item.protocol, {
        path: item.path,
        body: item.body,
        headers: { accept: 'text/event-stream' },
      })
      expect(response).not.toBeNull()
      expect(response?.status).toBe(200)
      expect(response?.usage.outputTokens).toBe(8)
      expect(response?.stream).toBeDefined()
      expect(response?.stream?.length).toBeGreaterThan(1)
    }
  })
})
