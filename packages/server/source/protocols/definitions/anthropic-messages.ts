import { jsonResponse, modelFromBaseline, requestIsStreaming, sseResponse } from '../shared'
import type { ProtocolAdapter, ProtocolDescriptor } from '../types'

export const anthropicMessagesProtocol: ProtocolDescriptor = {
  id: 'anthropic-messages',
  title: 'Anthropic Messages',
  description: 'Anthropic Messages API，包含流式 SSE 与 input/output usage。',
  requestPaths: ['/v1/messages'],
}

function responseBody(model: string): Record<string, unknown> {
  return {
    id: 'msg_mimicai_baseline',
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  }
}

export const anthropicMessagesAdapter: ProtocolAdapter = {
  descriptor: anthropicMessagesProtocol,

  normalizePath(path) {
    return path
  },

  buildTaskRequest(input) {
    if (input.sourceBody !== null) {
      return {
        path: input.path,
        body: {
          ...input.sourceBody,
          ...input.protocolConfig,
          model: input.model,
          stream: input.streaming,
        },
      }
    }
    return {
      path: input.path,
      body: {
        ...input.protocolConfig,
        model: input.model,
        stream: input.streaming,
        max_tokens: 64,
        messages: [{
          role: 'user',
          content: input.prompt?.trim() || `mimicai benchmark #${input.index + 1}`,
        }],
      },
    }
  },

  buildBaselineRequest(input) {
    return {
      path: input.path,
      body: {
        model: input.model,
        stream: input.streaming,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      },
    }
  },

  buildBaselineResponse(input) {
    const model = modelFromBaseline(input)
    const body = responseBody(model)
    if (!requestIsStreaming(input)) return jsonResponse(body)
    return sseResponse([
      {
        event: 'message_start',
        data: JSON.stringify({
          type: 'message_start',
          message: { ...body, content: [], stop_reason: null },
        }),
      },
      {
        event: 'content_block_start',
        data: JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        }),
      },
      {
        event: 'content_block_delta',
        data: JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'ok' },
        }),
      },
      {
        event: 'content_block_stop',
        data: JSON.stringify({ type: 'content_block_stop', index: 0 }),
      },
      {
        event: 'message_delta',
        data: JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 1 },
        }),
      },
      { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
    ])
  },

  buildRequestHeaders(input) {
    return {
      'anthropic-version': '2023-06-01',
      ...(input.apiKey === '' ? {} : { 'x-api-key': input.apiKey }),
    }
  },
}
