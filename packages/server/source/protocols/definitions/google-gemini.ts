import {
  jsonResponse,
  modelFromBaseline,
  requestIsStreaming,
  sseResponse,
  withGeminiModel,
} from '../shared'
import type { ProtocolAdapter, ProtocolDescriptor } from '../types'

export const googleGeminiProtocol: ProtocolDescriptor = {
  id: 'google-gemini',
  title: 'Google Gemini',
  description: 'Gemini generateContent / streamGenerateContent 协议。',
  requestPaths: ['/v1beta/models'],
}

function responseBody(model: string): Record<string, unknown> {
  return {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text: 'ok' }] },
      finishReason: 'STOP',
    }],
    usageMetadata: {
      promptTokenCount: 1,
      candidatesTokenCount: 1,
      totalTokenCount: 2,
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
    const body = responseBody(modelFromBaseline(input))
    if (!requestIsStreaming(input)) return jsonResponse(body)
    return sseResponse([{ data: JSON.stringify(body) }])
  },

  buildRequestHeaders(input) {
    const headers: Record<string, string> = {}
    if (input.apiKey !== '') headers['x-goog-api-key'] = input.apiKey
    return headers
  },
}
