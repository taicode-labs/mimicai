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

export const openaiChatProtocol: ProtocolDescriptor = {
  id: 'openai-chat',
  title: 'OpenAI Chat Completions',
  description: 'OpenAI Chat Completions API，使用 prompt/completion usage。',
  requestPaths: ['/v1/chat/completions'],
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    id: 'chatcmpl-mimicai-baseline',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text },
      finish_reason: 'stop',
    }],
    usage: {
      prompt_tokens: usage.inputTokens ?? 0,
      completion_tokens: usage.outputTokens ?? 0,
      total_tokens: usage.totalTokens ?? 0,
    },
  }
}

export const openaiChatAdapter: ProtocolAdapter = {
  descriptor: openaiChatProtocol,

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
        messages: [{ role: 'user', content: 'ping' }],
      },
    }
  },

  buildBaselineResponse(input) {
    const model = modelFromBaseline(input)
    const body = responseBody(model, 'ok', { inputTokens: 1, outputTokens: 1, totalTokens: 2 })
    if (!requestIsStreaming(input)) return jsonResponse(body)
    return sseResponse([
      {
        data: JSON.stringify({
          id: body.id,
          object: 'chat.completion.chunk',
          created: body.created,
          model,
          choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
      },
      {
        data: JSON.stringify({
          id: body.id,
          object: 'chat.completion.chunk',
          created: body.created,
          model,
          choices: [],
          usage: body.usage,
        }),
      },
      { data: '[DONE]' },
    ])
  },

  buildSyntheticResponse(input) {
    const model = modelFromBaseline(input)
    const usage = syntheticUsage(input)
    const body = responseBody(model, SYNTHETIC_OUTPUT_TEXT, usage)
    if (!requestIsStreaming(input)) return { status: 200, body, usage }

    const base = {
      id: body.id,
      object: 'chat.completion.chunk',
      created: body.created,
      model,
    }
    return {
      status: 200,
      usage,
      stream: [
        ...SYNTHETIC_OUTPUT_SEGMENTS.map((segment, index) => ({
          data: JSON.stringify({
            ...base,
            choices: [{
              index: 0,
              delta: index === 0
                ? { role: 'assistant', content: segment }
                : { content: segment },
              finish_reason: null,
            }],
          }),
        })),
        {
          data: JSON.stringify({
            ...base,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }),
        },
        {
          data: JSON.stringify({
            ...base,
            choices: [],
            usage: body.usage,
          }),
        },
        { data: '[DONE]' },
      ],
    }
  },

  buildRequestHeaders(input) {
    const headers: Record<string, string> = {}
    if (input.apiKey !== '') headers.authorization = `Bearer ${input.apiKey}`
    return headers
  },
}
