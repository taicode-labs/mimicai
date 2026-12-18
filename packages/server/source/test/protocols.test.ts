import {
  applyProtocolRequestControl,
  buildEmptyTaskRequest,
  buildProtocolHeaders,
  buildSyntheticResponse,
  buildTaskRequest,
  extractProtocolRequestControl,
  getBuiltinProtocol,
  getProtocolAdapter,
  inferProtocolFromPath,
  listBuiltinProtocols,
  stripProtocolRequestControl,
} from '@root/protocols'
import { describe, expect, it } from 'vitest'

describe('protocol registry', () => {
  it('maps built-in request paths to their protocol ids', () => {
    expect(inferProtocolFromPath('/v1/chat/completions')?.id).toBe('openai-chat-completions')
    expect(inferProtocolFromPath('/v1/responses')?.id).toBe('openai-responses')
    expect(inferProtocolFromPath('/v1/messages')?.id).toBe('anthropic-messages')
    expect(inferProtocolFromPath('/v1beta/models/gemini-pro:streamGenerateContent')?.id).toBe('google-gemini')
    expect(inferProtocolFromPath('/v1/unknown')).toBeNull()
  })

  it('only exposes protocols registered by code adapters', () => {
    expect(listBuiltinProtocols().map((protocol) => protocol.id)).toEqual([
      'openai-chat-completions',
      'openai-responses',
      'anthropic-messages',
      'google-gemini',
    ])
    expect(listBuiltinProtocols().map((protocol) => protocol.iconKey)).toEqual([
      'openai',
      'openai',
      'anthropic',
      'google',
    ])
    expect(getBuiltinProtocol('acme-completion')).toBeNull()
  })

  it('declares neutral measurement semantics on every protocol', () => {
    for (const protocol of listBuiltinProtocols()) {
      expect(protocol.measurement).toEqual({
        usageUnit: 'token',
        usageLabel: 'Token',
        latencyLabel: '响应延迟',
        streamingLatencyLabel: '首内容延迟',
      })
    }
  })

  it('fails fast when execution asks for an unregistered protocol', () => {
    expect(() => buildTaskRequest('acme-completion', {
      model: 'demo',
      streaming: false,
      prompt: null,
      sourceBody: null,
    })).toThrow('ProtocolAdapter')
  })

  it('builds minimal legal requests for every built-in protocol', () => {
    expect(buildEmptyTaskRequest('openai-chat-completions', {
      model: 'demo',
      streaming: true,
    })).toEqual({
      path: '/v1/chat/completions',
      body: { model: 'demo', stream: true, messages: [{ role: 'user', content: 'ping' }] },
    })
    expect(buildEmptyTaskRequest('openai-responses', {
      model: 'demo',
      streaming: false,
    })).toEqual({
      path: '/v1/responses',
      body: { model: 'demo', stream: false, input: 'ping' },
    })
    expect(buildEmptyTaskRequest('anthropic-messages', {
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
    expect(buildEmptyTaskRequest('google-gemini', {
      model: 'demo',
      streaming: true,
      recordedPath: '/v1beta/models/demo:generateContent',
    })).toEqual({
      path: '/v1beta/models/demo:streamGenerateContent',
      body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
    })
  })

  it('keeps protocol-specific path matching inside the adapter', () => {
    const gemini = getProtocolAdapter('google-gemini')
    expect(gemini).not.toBeNull()
    const recorded = gemini?.matchPathVariants('/v1beta/models/demo:generateContent')
    const streaming = gemini?.matchPathVariants('/v1beta/models/demo:streamGenerateContent')
    expect(recorded?.every((path) => streaming?.includes(path))).toBe(true)
  })

  it('derives model-bearing and streaming paths without task configuration', () => {
    expect(buildTaskRequest('google-gemini', {
      model: 'demo',
      streaming: false,
      prompt: null,
      sourceBody: null,
      recordedPath: '/v1beta/models',
    }).path).toBe('/v1beta/models/demo:generateContent')
    expect(buildEmptyTaskRequest('google-gemini', {
      model: 'demo',
      streaming: true,
    }).path).toBe('/v1beta/models/demo:streamGenerateContent')
  })

  it('keeps default task requests independent of execution sequence', () => {
    for (const protocol of listBuiltinProtocols()) {
      const input = {
        model: 'demo',
        streaming: true,
        prompt: null,
        sourceBody: null,
      } as const
      const first = buildTaskRequest(protocol.id, input)
      const second = buildTaskRequest(protocol.id, input)

      expect(second).toEqual(first)
      expect(JSON.stringify(first.body)).toContain('mimicai benchmark')
      expect(JSON.stringify(first.body)).not.toMatch(/benchmark #\d/)
    }
  })

  it('builds protocol-specific authentication headers from one API key', () => {
    const base = { apiKey: 'secret', streaming: true }
    expect(buildProtocolHeaders('openai-chat-completions', base)).toEqual({ authorization: 'Bearer secret' })
    expect(buildProtocolHeaders('openai-responses', base)).toEqual({ authorization: 'Bearer secret' })
    expect(buildProtocolHeaders('anthropic-messages', base)).toEqual({
      'anthropic-version': '2023-06-01',
      'x-api-key': 'secret',
    })
    expect(buildProtocolHeaders('google-gemini', base)).toEqual({ 'x-goog-api-key': 'secret' })
  })

  it('carries minimal request control inside every protocol request body', () => {
    const taskId = 'monitor:12345678-1234-1234-1234-123456789abc'
    const planId = 'plan:12345678-1234-1234-1234-123456789abc'
    const originalBodies: Record<string, Record<string, unknown>> = {
      'openai-chat-completions': {
        model: 'demo',
        metadata: { trace_id: 'keep-chat' },
      },
      'openai-responses': {
        model: 'demo',
        metadata: { trace_id: 'keep-responses' },
      },
      'anthropic-messages': {
        model: 'demo',
        metadata: { user_id: 'original-user', trace_id: 'keep-anthropic' },
      },
      'google-gemini': {
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        labels: { team: 'platform' },
      },
    }

    for (const protocol of listBuiltinProtocols()) {
      const originalBody = originalBodies[protocol.id]
      expect(originalBody).toBeDefined()
      if (originalBody === undefined) continue
      const request = {
        path: protocol.endpointPathTemplate,
        body: originalBody,
        headers: buildProtocolHeaders(protocol.id, { apiKey: 'secret', streaming: true }),
      }
      const controlled = applyProtocolRequestControl(
        protocol.id,
        request,
        {
          taskId,
          planId,
          requestKind: 'formal',
        },
      )

      expect(controlled.headers).toEqual(request.headers)
      expect(Object.keys(controlled.headers).some((name) => name.startsWith('x-mimicai-'))).toBe(false)
      expect(extractProtocolRequestControl(protocol.id, controlled)).toEqual({
        taskId,
        planId,
        requestKind: 'formal',
      })
      expect(stripProtocolRequestControl(protocol.id, controlled)).toEqual(request)
      expect(extractProtocolRequestControl(protocol.id, request)).toBeNull()

      if (protocol.id === 'google-gemini') {
        const labels = (controlled.body as { labels: Record<string, string> }).labels
        expect(labels.mimicai_task_id).toMatch(/^[a-z0-9_-]{1,63}$/)
        expect(labels.mimicai_task_id).not.toBe(taskId)
        expect(labels.mimicai_plan_id).toMatch(/^[a-z0-9_-]{1,63}$/)
        expect(labels.team).toBe('platform')
      }

      const emptyRequest = buildEmptyTaskRequest(protocol.id, {
        model: 'demo',
        streaming: false,
      })
      const controlledProbe = applyProtocolRequestControl(protocol.id, {
        ...emptyRequest,
        headers: request.headers,
      }, {
        taskId,
        planId: null,
        requestKind: 'empty-task',
      })
      expect(extractProtocolRequestControl(protocol.id, controlledProbe)).toEqual({
        taskId,
        planId: null,
        requestKind: 'empty-task',
      })
      expect(stripProtocolRequestControl(protocol.id, controlledProbe)).toEqual({
        ...emptyRequest,
        headers: request.headers,
      })
    }
  })

  it('synthesizes a legal response and usage for every built-in protocol', () => {
    const cases = [
      {
        protocol: 'openai-chat-completions',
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
      expect(response.status).toBe(200)
      expect(response.usage.outputUnits).toBe(8)
      expect(response.stream).toBeDefined()
      expect(response.stream?.length).toBeGreaterThan(1)
    }
  })

  it('keeps SSE conversion, collapsing, and timing weights inside each adapter', () => {
    const usage = { inputUnits: 2, outputUnits: 1, totalUnits: 3 }
    const cases = [
      {
        protocol: 'openai-chat-completions',
        nativeUsageKey: 'prompt_tokens',
        body: {
          id: 'chatcmpl-test',
          object: 'chat.completion',
          created: 1,
          model: 'demo',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'hello' },
            finish_reason: 'stop',
          }],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
        },
      },
      {
        protocol: 'openai-responses',
        nativeUsageKey: 'input_tokens',
        body: {
          id: 'resp_test',
          object: 'response',
          status: 'completed',
          model: 'demo',
          output_text: 'hello',
          output: [],
          usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
        },
      },
      {
        protocol: 'anthropic-messages',
        nativeUsageKey: 'input_tokens',
        body: {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'demo',
          content: [{ type: 'text', text: 'hello' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 2, output_tokens: 1 },
        },
      },
      {
        protocol: 'google-gemini',
        nativeUsageKey: 'promptTokenCount',
        body: {
          modelVersion: 'demo',
          candidates: [{
            content: { role: 'model', parts: [{ text: 'hello' }] },
            finishReason: 'STOP',
          }],
          usageMetadata: {
            promptTokenCount: 2,
            candidatesTokenCount: 1,
            totalTokenCount: 3,
          },
        },
      },
    ] as const

    for (const item of cases) {
      const adapter = getProtocolAdapter(item.protocol)
      expect(adapter).not.toBeNull()
      if (adapter === null) continue

      const stream = adapter.prepareSseResponse({ body: item.body, usage })
      expect(stream.length).toBeGreaterThan(1)
      expect(stream.some((event) => adapter.sseEventWeight(event) > 0)).toBe(true)
      expect(JSON.stringify(stream)).toContain('hello')
      expect(JSON.stringify(stream)).toContain(item.nativeUsageKey)
      expect(JSON.stringify(adapter.collapseStream(stream))).toContain('hello')
    }
  })
})
