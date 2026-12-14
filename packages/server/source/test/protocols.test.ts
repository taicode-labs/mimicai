import { pathVariants } from '@helpers/matcher'
import {
  buildBaselineRequest,
  buildProtocolHeaders,
  buildTaskRequest,
  inferProtocolFromPath,
  listBuiltinProtocols,
  mergeProtocols,
  resolveProtocol,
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

  it('merges repository-declared protocols without changing the extension point', () => {
    const protocols = mergeProtocols([{
      id: 'acme-completion',
      title: 'Acme Completion',
      description: '第三方协议',
      requestPaths: ['/v2/acme/complete'],
    }])
    expect(protocols.map((protocol) => protocol.id)).toEqual(expect.arrayContaining([
      ...listBuiltinProtocols().map((protocol) => protocol.id),
      'acme-completion',
    ]))
    expect(resolveProtocol('acme-completion', protocols.find((protocol) => protocol.id === 'acme-completion'))
      .requestPaths).toEqual(['/v2/acme/complete'])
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
})
