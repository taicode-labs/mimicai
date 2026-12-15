import type { Usage } from '@helpers/types'

import {
  jsonResponse,
  modelFromBaseline,
  requestIsStreaming,
  sseResponse,
  SYNTHETIC_OUTPUT_SEGMENTS,
  SYNTHETIC_OUTPUT_TEXT,
  syntheticUsage,
  withGeminiModel,
} from '../shared'
import type { ProtocolAdapter, ProtocolDescriptor } from '../types'

export const googleGeminiProtocol: ProtocolDescriptor = {
  id: 'google-gemini',
  title: 'Google Gemini',
  description: 'Gemini generateContent / streamGenerateContent 协议。',
  requestPaths: ['/v1beta/models'],
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text }] },
      finishReason: 'STOP',
    }],
    usageMetadata: {
      promptTokenCount: usage.inputTokens ?? 0,
      candidatesTokenCount: usage.outputTokens ?? 0,
      totalTokenCount: usage.totalTokens ?? 0,
    },
  }
}

export const googleGeminiAdapter: ProtocolAdapter = {
  descriptor: googleGeminiProtocol,

  normalizePath(path, streaming) {
    const matched = path.match(/\/models\/([^/:?]+)/)
    if (matched === null) return path
    return withGeminiModel(path, decodeURIComponent(matched[1]), streaming)
  },

  buildTaskRequest(input) {
    const path = withGeminiModel(input.path, input.model, input.streaming)
    if (input.sourceBody !== null) {
      return {
        path,
        body: {
          ...input.sourceBody,
          ...input.protocolConfig,
        },
      }
    }
    return {
      path,
      body: {
        ...input.protocolConfig,
        contents: [{
          role: 'user',
          parts: [{ text: input.prompt?.trim() || `mimicai benchmark #${input.index + 1}` }],
        }],
      },
    }
  },

  buildBaselineRequest(input) {
    return {
      path: withGeminiModel(input.path, input.model, input.streaming),
      body: {
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      },
    }
  },

  buildBaselineResponse(input) {
    const body = responseBody(
      modelFromBaseline(input),
      'ok',
      { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    )
    if (!requestIsStreaming(input)) return jsonResponse(body)
    return sseResponse([{ data: JSON.stringify(body) }])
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
        ...SYNTHETIC_OUTPUT_SEGMENTS.map((segment) => ({
          data: JSON.stringify({
            modelVersion: model,
            candidates: [{
              content: { role: 'model', parts: [{ text: segment }] },
            }],
          }),
        })),
        {
          data: JSON.stringify({
            modelVersion: model,
            candidates: [{
              content: { role: 'model', parts: [] },
              finishReason: 'STOP',
            }],
            usageMetadata: body.usageMetadata,
          }),
        },
      ],
    }
  },

  buildRequestHeaders(input) {
    const headers: Record<string, string> = {}
    if (input.apiKey !== '') headers['x-goog-api-key'] = input.apiKey
    return headers
  },
}
