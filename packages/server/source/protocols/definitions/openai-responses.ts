import type { Usage } from '@helpers/types'

import {
  jsonResponse,
  modelFromBaseline,
  requestIsStreaming,
  sseResponse,
  SYNTHETIC_OUTPUT_SEGMENTS,
  SYNTHETIC_OUTPUT_TEXT,
  syntheticUsage,
} from '../shared'
import type { ProtocolAdapter, ProtocolDescriptor } from '../types'

export const openaiResponsesProtocol: ProtocolDescriptor = {
  id: 'openai-responses',
  title: 'OpenAI Responses',
  description: 'OpenAI Responses API，使用 input/output usage 与 response 事件流。',
  requestPaths: ['/v1/responses'],
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    id: 'resp_mimicai_baseline',
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model,
    output_text: text,
    output: [{
      id: 'msg_mimicai_baseline',
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
    }],
    usage: {
      input_tokens: usage.inputTokens ?? 0,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: usage.outputTokens ?? 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.totalTokens ?? 0,
    },
  }
}

export const openaiResponsesAdapter: ProtocolAdapter = {
  descriptor: openaiResponsesProtocol,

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
        input: input.prompt?.trim() || `mimicai benchmark #${input.index + 1}`,
      },
    }
  },

  buildBaselineRequest(input) {
    return {
      path: input.path,
      body: {
        model: input.model,
        stream: input.streaming,
        input: 'ping',
      },
    }
  },

  buildBaselineResponse(input) {
    const model = modelFromBaseline(input)
    const body = responseBody(model, 'ok', { inputTokens: 1, outputTokens: 1, totalTokens: 2 })
    if (!requestIsStreaming(input)) return jsonResponse(body)
    return sseResponse([
      {
        event: 'response.created',
        data: JSON.stringify({
          type: 'response.created',
          response: { ...body, status: 'in_progress', output: [] },
        }),
      },
      {
        event: 'response.output_text.delta',
        data: JSON.stringify({ type: 'response.output_text.delta', delta: 'ok' }),
      },
      {
        event: 'response.completed',
        data: JSON.stringify({ type: 'response.completed', response: body }),
      },
    ])
  },

  buildSyntheticResponse(input) {
    const model = modelFromBaseline(input)
    const usage = syntheticUsage(input)
    const body = responseBody(model, SYNTHETIC_OUTPUT_TEXT, usage)
    if (!requestIsStreaming(input)) return { status: 200, body, usage }
    return {
      status: 200,
      usage,
      stream: [
        {
          event: 'response.created',
          data: JSON.stringify({
            type: 'response.created',
            response: { ...body, status: 'in_progress', output: [] },
          }),
        },
        ...SYNTHETIC_OUTPUT_SEGMENTS.map((segment) => ({
          event: 'response.output_text.delta',
          data: JSON.stringify({ type: 'response.output_text.delta', delta: segment }),
        })),
        {
          event: 'response.completed',
          data: JSON.stringify({ type: 'response.completed', response: body }),
        },
      ],
    }
  },

  buildRequestHeaders(input) {
    const headers: Record<string, string> = {}
    if (input.apiKey !== '') headers.authorization = `Bearer ${input.apiKey}`
    return headers
  },
}
