import {
  buildDefaultResponse,
  buildEmptyTaskRequest,
  buildProtocolHeaders,
  buildTaskRequest,
  getBuiltinProtocol,
  getProtocolAdapter,
  inferProtocolFromPath,
  listBuiltinProtocols,
} from '@root/protocols'
import { describe, expect, it } from 'vitest'

function messageListFor(protocolId: string, body: Record<string, unknown>): unknown {
  if (protocolId === 'openai-responses') return body.input
  if (protocolId === 'google-gemini') return body.contents
  return body.messages
}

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
    const differentModel = gemini?.matchPathVariants('/v1beta/models/internal%2Flatency-probe:streamGenerateContent')
    expect(recorded?.some((path) => differentModel?.includes(path))).toBe(true)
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

  it('carries task and plan identity through headers and a leading user message on every protocol', () => {
    const taskId = 'task-12345678-1234-1234-1234-123456789abc'
    const planId = 'plan-12345678-1234-1234-1234-123456789abc'
    const originalBodies: Record<string, Record<string, unknown>> = {
      'openai-chat-completions': {
        model: 'demo',
        metadata: { trace_id: 'keep-chat' },
        messages: [
          { role: 'user', content: 'first user message' },
          { role: 'assistant', content: 'assistant reply' },
          { role: 'user', content: [{ type: 'text', text: 'current user message' }] },
        ],
      },
      'openai-responses': {
        model: 'demo',
        metadata: { trace_id: 'keep-responses' },
        input: [
          { role: 'user', content: 'first user message' },
          { role: 'assistant', content: [{ type: 'output_text', text: 'assistant reply' }] },
          { role: 'user', content: [{ type: 'input_text', text: 'current user message' }] },
        ],
      },
      'anthropic-messages': {
        model: 'demo',
        metadata: { user_id: 'original-user', trace_id: 'keep-anthropic' },
        messages: [
          { role: 'user', content: 'first user message' },
          { role: 'assistant', content: [{ type: 'text', text: 'assistant reply' }] },
          { role: 'user', content: [{ type: 'text', text: 'current user message' }] },
        ],
      },
      'google-gemini': {
        contents: [
          { role: 'user', parts: [{ text: 'first user message' }] },
          { role: 'model', parts: [{ text: 'assistant reply' }] },
          { role: 'user', parts: [{ text: 'current user message' }] },
        ],
        labels: { team: 'platform' },
      },
    }

    for (const protocol of listBuiltinProtocols()) {
      const adapter = getProtocolAdapter(protocol.id)
      const originalBody = originalBodies[protocol.id]
      expect(originalBody).toBeDefined()
      expect(adapter).not.toBeNull()
      if (originalBody === undefined || adapter === null) continue
      const request = {
        path: protocol.endpointPathTemplate,
        body: originalBody,
        headers: buildProtocolHeaders(protocol.id, { apiKey: 'secret', streaming: true }),
      }
      const control = { taskId, planId }
      const controlled = adapter.applyRequestControl(request, control)

      expect(controlled.body).not.toEqual(request.body)
      expect(controlled.headers).toEqual({
        ...request.headers,
        'mimicai-task-id': taskId,
        'mimicai-plan-id': planId,
      })
      expect(Object.keys(controlled.headers).filter((name) => name.startsWith('mimicai-'))).toEqual([
        'mimicai-task-id',
        'mimicai-plan-id',
      ])
      expect(JSON.stringify(controlled.body).match(/\[\[mimicai-control:v1:/g)).toHaveLength(1)
      const controlledBody = controlled.body as Record<string, unknown>
      const messageList = messageListFor(protocol.id, controlledBody)
      const originalMessageList = messageListFor(protocol.id, originalBody)
      expect(Array.isArray(messageList)).toBe(true)
      if (Array.isArray(messageList) && Array.isArray(originalMessageList)) {
        expect(messageList).toHaveLength(originalMessageList.length + 1)
        expect(JSON.stringify(messageList[0])).toContain('[[mimicai-control:v1:')
        expect(messageList.slice(1)).toEqual(originalMessageList)
      }
      expect(adapter.inspectRequestControl(controlled)).toEqual({
        state: 'resolved',
        control,
        channels: ['header', 'message'],
      })
      expect(adapter.stripRequestControl(controlled)).toEqual(request)
      expect(adapter.inspectRequestControl(request)).toEqual({ state: 'none' })

      const messageOnly = { ...controlled, headers: request.headers }
      expect(adapter.inspectRequestControl(messageOnly)).toEqual({
        state: 'resolved',
        control,
        channels: ['message'],
      })

      const headerOnly = {
        ...adapter.stripRequestControl(controlled),
        headers: controlled.headers,
      }
      expect(adapter.inspectRequestControl(headerOnly)).toEqual({
        state: 'resolved',
        control,
        channels: ['header'],
      })
    }
  })

  it('wraps an OpenAI Responses string input with one leading control message and strips it cleanly', () => {
    const adapter = getProtocolAdapter('openai-responses')
    expect(adapter).not.toBeNull()
    if (adapter === null) return
    const originalBody = {
      model: 'demo',
      stream: true,
      input: 'keep this user prompt',
    }
    const controlled = adapter.applyRequestControl({
      path: '/v1/responses',
      body: originalBody,
      headers: {},
    }, {
      taskId: 'task-message',
      planId: 'plan-message',
    })

    const controlledInput = (controlled.body as { input?: unknown }).input
    expect(Array.isArray(controlledInput)).toBe(true)
    if (!Array.isArray(controlledInput)) return
    expect(controlledInput).toHaveLength(2)
    expect(JSON.stringify(controlledInput[0])).toContain('[[mimicai-control:v1:')

    const stripped = adapter.stripRequestControl(controlled)
    expect(adapter.inspectRequest({ path: stripped.path, body: stripped.body }).text)
      .toBe('keep this user prompt')
    expect(JSON.stringify(stripped.body)).not.toContain('mimicai-control')
  })

  it('recognizes control header names case-insensitively', () => {
    const taskId = 'task-12345678-1234-1234-1234-123456789abc'
    const planId = 'plan-12345678-1234-1234-1234-123456789abc'
    const adapter = getProtocolAdapter('openai-chat-completions')
    expect(adapter).not.toBeNull()
    if (adapter === null) return
    const request = {
      path: '/v1/chat/completions',
      body: { model: 'demo', messages: [{ role: 'user', content: 'ping' }] },
      headers: {
        'Mimicai-Task-Id': taskId,
        'MIMICAI-PLAN-ID': planId,
      },
    }

    expect(adapter.inspectRequestControl(request)).toEqual({
      state: 'resolved',
      control: { taskId, planId },
      channels: ['header'],
    })

    const controlled = adapter.applyRequestControl(request, { taskId, planId })
    expect(controlled.headers).toEqual({
      'mimicai-task-id': taskId,
      'mimicai-plan-id': planId,
    })
    expect(adapter.stripRequestControl(controlled).headers).toEqual({})
  })

  it('rejects conflicting controls when a gateway preserves only conflicting body and header values', () => {
    const adapter = getProtocolAdapter('openai-chat-completions')
    expect(adapter).not.toBeNull()
    if (adapter === null) return
    const request = {
      path: '/v1/chat/completions',
      body: { model: 'demo', messages: [{ role: 'user', content: 'ping' }] },
      headers: { 'content-type': 'application/json' },
    }
    const controlled = adapter.applyRequestControl(request, {
      taskId: 'task-body',
      planId: 'plan-body',
    })
    const conflicted = {
      ...controlled,
      headers: {
        ...request.headers,
        'mimicai-task-id': 'task-header',
        'mimicai-plan-id': 'plan-header',
      },
    }

    expect(adapter.inspectRequestControl(conflicted)).toMatchObject({
      state: 'invalid',
      reason: 'conflict',
    })
  })

  it('builds a legal default response and usage for every built-in protocol', () => {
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
      const response = buildDefaultResponse(item.protocol, {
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
