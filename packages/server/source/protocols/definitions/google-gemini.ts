import type { Usage } from '@shared/types'
import type { SseEvent } from '@shared/types'

import type {
  MimicaiRequestControlEvidence,
  MimicaiRequestControlIssue,
  MimicaiRequestControlMatch,
} from '../shared'
import {
  applyMimicaiRequestControlHeaders,
  encodeMimicaiRequestControlMarker,
  fallbackPrompt,
  inspectMimicaiRequestControlHeaders,
  isRecord,
  jsonResponse,
  mergeParsedUsage,
  numberField,
  requestPath,
  requestSessionId,
  resolveMimicaiRequestControl,
  responseModel,
  scanMimicaiRequestControlText,
  sseEventRecord,
  sseLengthWeight,
  ssePayloads,
  sseResponse,
  standardPathVariants,
  stripMimicaiRequestControlHeaders,
  SYNTHETIC_OUTPUT_SEGMENTS,
  SYNTHETIC_OUTPUT_TEXT,
  syntheticUsage,
  unparsedSseWeight,
  usageFromNumbers,
  withGeminiModel,
} from '../shared'
import type {
  EmptyTaskInput,
  MimicaiRequestControl,
  MimicaiRequestControlInspection,
  ProtocolAdapter,
  ProtocolDescriptor,
  ProtocolPathInput,
  ProtocolRequestControlInput,
  ProtocolRequestInput,
  ProtocolResponseInput,
  ProtocolSseResponseInput,
} from '../types'

export const googleGeminiProtocol: ProtocolDescriptor = {
  id: 'google-gemini',
  title: 'Google Gemini',
  iconKey: 'google',
  description: 'Gemini generateContent / streamGenerateContent 协议。',
  requestPaths: ['/v1beta/models'],
  endpointPathTemplate: '/v1beta/models/{model}:streamGenerateContent',
  measurement: {
    usageUnit: 'token',
    usageLabel: 'Token',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  },
}

function resolveGeminiPath(input: ProtocolPathInput): string {
  return withGeminiModel(
    requestPath(input, googleGeminiProtocol.requestPaths[0]),
    input.model,
    input.streaming,
  )
}

function modelFromPath(path: string): string | null {
  const matched = path.match(/\/models\/([^/:?]+)/)
  return matched === null ? null : decodeURIComponent(matched[1])
}

function responseModelFor(input: EmptyTaskInput): string {
  return modelFromPath(input.path) ?? responseModel(input)
}

function partsText(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .join('')
}

function contentsText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.contents)) return ''
  return body.contents
    .map((content) => {
      if (!isRecord(content)) return ''
      const role = typeof content.role === 'string' ? content.role : ''
      return `${role}:${partsText(content.parts)}`
    })
    .join('\n')
}

function lastUserText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.contents)) return ''
  for (let index = body.contents.length - 1; index >= 0; index -= 1) {
    const content = body.contents[index]
    if (!isRecord(content) || (content.role !== undefined && content.role !== 'user')) continue
    const text = partsText(content.parts)
    if (text !== '') return text
  }
  return ''
}

function inspectRequest(input: ProtocolRequestInput) {
  const path = input.path.split('?')[0]
  return {
    model: modelFromPath(path),
    streaming: path.includes(':streamGenerateContent'),
    text: contentsText(input.body),
    lastUserText: lastUserText(input.body),
    sessionId: requestSessionId(input),
  }
}

function scanGeminiParts(parts: unknown, matches: MimicaiRequestControlMatch[], issues: MimicaiRequestControlIssue[]): void {
  if (!Array.isArray(parts)) return
  for (const part of parts) {
    if (!isRecord(part) || typeof part.text !== 'string') continue
    const scanned = scanMimicaiRequestControlText(part.text)
    matches.push(...scanned.matches)
    issues.push(...scanned.issues)
  }
}

function inspectGeminiMessageControl(body: unknown): MimicaiRequestControlEvidence {
  const matches: MimicaiRequestControlMatch[] = []
  const issues: MimicaiRequestControlIssue[] = []
  if (!isRecord(body)) return { matches, issues }
  if (isRecord(body.systemInstruction)) {
    scanGeminiParts(body.systemInstruction.parts, matches, issues)
  }
  if (Array.isArray(body.contents)) {
    for (const content of body.contents) {
      if (isRecord(content)) scanGeminiParts(content.parts, matches, issues)
    }
  }
  return { matches, issues }
}

function stripGeminiParts(parts: unknown): { parts: unknown; changed: boolean; hadControl: boolean } {
  if (!Array.isArray(parts)) return { parts, changed: false, hadControl: false }
  let changed = false
  let hadControl = false
  const nextParts: unknown[] = []
  for (const part of parts) {
    if (!isRecord(part) || typeof part.text !== 'string') {
      nextParts.push(part)
      continue
    }
    const scanned = scanMimicaiRequestControlText(part.text)
    if (scanned.text === part.text) {
      nextParts.push(part)
      continue
    }
    changed = true
    if (scanned.matches.length > 0) hadControl = true
    if (
      scanned.text === ''
      && scanned.matches.length > 0
      && Object.keys(part).every((key) => key === 'text')
    ) continue
    nextParts.push({ ...part, text: scanned.text })
  }
  return { parts: changed ? nextParts : parts, changed, hadControl }
}

function stripGeminiRequestControl<T extends ProtocolRequestControlInput>(input: T): T {
  const body = structuredClone(input.body)
  if (isRecord(body)) {
    if (isRecord(body.systemInstruction)) {
      const parts = stripGeminiParts(body.systemInstruction.parts)
      if (parts.changed) body.systemInstruction.parts = parts.parts
    }
    if (Array.isArray(body.contents)) {
      const contents: unknown[] = []
      for (const content of body.contents) {
        if (!isRecord(content)) {
          contents.push(content)
          continue
        }
        const parts = stripGeminiParts(content.parts)
        if (
          parts.hadControl
          && Array.isArray(parts.parts)
          && parts.parts.length === 0
        ) continue
        contents.push(parts.changed ? { ...content, parts: parts.parts } : content)
      }
      body.contents = contents
    }
  }
  return {
    ...input,
    body,
    headers: stripMimicaiRequestControlHeaders(input.headers),
  } as T
}

function applyGeminiRequestControl<T extends ProtocolRequestControlInput>(input: T, control: MimicaiRequestControl): T {
  const stripped = stripGeminiRequestControl(input)
  const body = structuredClone(stripped.body)
  if (!isRecord(body) || !Array.isArray(body.contents)) {
    throw new RangeError('Google Gemini 请求缺少 contents，无法注入 MimicAI 请求控制标记')
  }
  const marker = encodeMimicaiRequestControlMarker(control)
  body.contents = [{ role: 'user', parts: [{ text: marker }] }, ...body.contents]

  return {
    ...stripped,
    body,
    headers: applyMimicaiRequestControlHeaders(stripped.headers, control),
  } as T
}

function inspectGeminiRequestControl(
  input: ProtocolRequestControlInput,
): MimicaiRequestControlInspection {
  return resolveMimicaiRequestControl([
    inspectMimicaiRequestControlHeaders(input.headers),
    inspectGeminiMessageControl(input.body),
  ])
}

function usageFrom(source: unknown): Usage | null {
  const record = isRecord(source) ? source : null
  return usageFromNumbers({
    inputUnits: numberField(record, 'promptTokenCount'),
    outputUnits: numberField(record, 'candidatesTokenCount'),
    totalUnits: numberField(record, 'totalTokenCount'),
  })
}

function responseText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.candidates)) return ''
  return body.candidates
    .map((candidate) => {
      if (!isRecord(candidate) || !isRecord(candidate.content)) return ''
      return partsText(candidate.content.parts)
    })
    .join('')
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text }] },
      finishReason: 'STOP',
    }],
    usageMetadata: {
      promptTokenCount: usage.inputUnits ?? 0,
      candidatesTokenCount: usage.outputUnits ?? 0,
      totalTokenCount: usage.totalUnits ?? 0,
    },
  }
}

function parseResponse(input: ProtocolResponseInput) {
  if (input.streaming && input.stream !== undefined) {
    let usage: Usage | null = null
    let rawUsage: Record<string, unknown> | null = null
    const text: string[] = []
    for (const item of ssePayloads(input.stream)) {
      if (!isRecord(item.payload)) continue
      const usageRecord = isRecord(item.payload.usageMetadata)
        ? item.payload.usageMetadata
        : null
      if (usageRecord !== null) rawUsage = { ...(rawUsage ?? {}), ...usageRecord }
      usage = mergeParsedUsage(usage, usageFrom(usageRecord))
      const chunk = responseText(item.payload)
      if (chunk !== '') text.push(chunk)
    }
    return { usage, rawUsage, text: text.join('') }
  }

  const root = isRecord(input.body) ? input.body : null
  const rawUsage = isRecord(root?.usageMetadata) ? root.usageMetadata : null
  return {
    usage: usageFrom(rawUsage),
    rawUsage,
    text: responseText(input.body),
  }
}

function validateResponse(input: ProtocolResponseInput): void {
  if (input.streaming) {
    if (input.stream === undefined || input.stream.length === 0) {
      throw new TypeError('Google Gemini 流式响应为空')
    }
    if (!input.stream.some((event) => {
      const payload = sseEventRecord(event)
      return payload !== null && Array.isArray(payload.candidates)
    })) {
      throw new TypeError('Google Gemini 流式响应缺少 candidates 事件')
    }
    return
  }
  const root = isRecord(input.body) ? input.body : null
  if (root === null || !Array.isArray(root.candidates)) {
    throw new TypeError('Google Gemini 响应体缺少 candidates')
  }
}

function usageMetadata(usage: Usage | null): Record<string, number> | null {
  if (usage === null) return null
  return {
    promptTokenCount: usage.inputUnits ?? 0,
    candidatesTokenCount: usage.outputUnits ?? 0,
    totalTokenCount: usage.totalUnits ?? (usage.inputUnits ?? 0) + (usage.outputUnits ?? 0),
  }
}

function withGeminiUsage(events: readonly SseEvent[], usage: Usage | null): SseEvent[] {
  const nextEvents = [...events]
  if (usage?.outputUnits === undefined) return nextEvents
  if (nextEvents.some((event) => sseEventRecord(event)?.usageMetadata != null)) return nextEvents

  let candidateIndex = -1
  for (let index = nextEvents.length - 1; index >= 0; index -= 1) {
    const payload = sseEventRecord(nextEvents[index])
    if (payload !== null && Array.isArray(payload.candidates)) {
      candidateIndex = index
      break
    }
  }
  const metadata = usageMetadata(usage)
  if (candidateIndex < 0) {
    return [...nextEvents, { data: JSON.stringify({ usageMetadata: metadata }) }]
  }
  return nextEvents.map((event, index) => {
    if (index !== candidateIndex) return event
    const payload = sseEventRecord(event)
    if (payload === null) return event
    return {
      ...event,
      data: JSON.stringify({ ...payload, usageMetadata: metadata }),
    }
  })
}

function bodyToSse(body: unknown, usage: Usage | null): SseEvent[] {
  const root = isRecord(body) ? body : null
  if (root === null) {
    return [{ data: typeof body === 'string' ? body : JSON.stringify(body) }]
  }

  const candidates = Array.isArray(root.candidates) ? root.candidates : []
  const candidate = isRecord(candidates[0]) ? candidates[0] : {}
  const text = responseText(root)
  const base = typeof root.modelVersion === 'string'
    ? { modelVersion: root.modelVersion }
    : {}
  const metadata = root.usageMetadata !== undefined && root.usageMetadata !== null
    ? root.usageMetadata
    : usageMetadata(usage)

  return [
    {
      data: JSON.stringify({
        ...base,
        candidates: [{
          content: { role: 'model', parts: [{ text }] },
        }],
      }),
    },
    {
      data: JSON.stringify({
        ...base,
        candidates: [{
          content: { role: 'model', parts: [{ text: '' }] },
          finishReason: typeof candidate.finishReason === 'string'
            ? candidate.finishReason
            : 'STOP',
        }],
        ...(metadata === null || metadata === undefined ? {} : { usageMetadata: metadata }),
      }),
    },
  ]
}

function collapseGeminiStream(events: readonly SseEvent[]): unknown {
  let last: Record<string, unknown> | null = null
  let template: Record<string, unknown> | null = null
  let text = ''
  let finishReason: string | null = null
  let metadata: unknown

  for (const event of events) {
    const payload = sseEventRecord(event)
    if (payload === null) continue
    last = payload
    if (payload.usageMetadata !== undefined) metadata = payload.usageMetadata
    if (!Array.isArray(payload.candidates)) continue

    template = { ...payload }
    const candidate = isRecord(payload.candidates[0]) ? payload.candidates[0] : null
    if (candidate === null) continue
    if (isRecord(candidate.content)) text += partsText(candidate.content.parts)
    if (typeof candidate.finishReason === 'string') finishReason = candidate.finishReason
  }

  if (template === null) return last
  return {
    ...template,
    candidates: [{
      content: { role: 'model', parts: [{ text }] },
      ...(finishReason === null ? {} : { finishReason }),
    }],
    ...(metadata === undefined ? {} : { usageMetadata: metadata }),
  }
}

function geminiSseEventWeight(event: SseEvent): number {
  const payload = sseEventRecord(event)
  if (payload === null) return unparsedSseWeight(event)
  if (!Array.isArray(payload.candidates)) return 0
  let length = 0
  for (const candidate of payload.candidates) {
    if (!isRecord(candidate) || !isRecord(candidate.content)) continue
    for (const part of Array.isArray(candidate.content.parts) ? candidate.content.parts : []) {
      if (isRecord(part) && typeof part.text === 'string') length += part.text.length
    }
  }
  return sseLengthWeight(length)
}

export const googleGeminiAdapter: ProtocolAdapter = {
  descriptor: googleGeminiProtocol,

  resolvePath: resolveGeminiPath,

  matchPathVariants(path) {
    const normalized = path.split('?')[0].replace(/(?::generateContent|:streamGenerateContent)$/, ':generateContent')
    const modelAgnostic = normalized.replace(/\/models\/[^:]+(?=:generateContent$)/, '/models/{model}')
    return standardPathVariants(modelAgnostic)
  },

  inspectRequest,

  parseResponse,

  validateResponse,

  prepareSseResponse(input: ProtocolSseResponseInput) {
    if (input.stream !== undefined) return withGeminiUsage(input.stream, input.usage)
    return bodyToSse(input.body, input.usage)
  },

  collapseStream: collapseGeminiStream,

  sseEventWeight: geminiSseEventWeight,

  buildTaskRequest(input) {
    return {
      path: resolveGeminiPath(input),
      body: input.sourceBody === null
        ? {
            contents: [{
              role: 'user',
              parts: [{ text: fallbackPrompt(input) }],
            }],
          }
        : input.sourceBody,
    }
  },

  buildEmptyTaskRequest(input) {
    return {
      path: resolveGeminiPath(input),
      body: {
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      },
    }
  },

  applyRequestControl: applyGeminiRequestControl,

  inspectRequestControl: inspectGeminiRequestControl,

  stripRequestControl: stripGeminiRequestControl,

  buildEmptyTaskResponse(input) {
    const body = responseBody(
      responseModelFor(input),
      'ok',
      { inputUnits: 1, outputUnits: 1, totalUnits: 2 },
    )
    if (!inspectRequest(input).streaming) return jsonResponse(body)
    return sseResponse([{ data: JSON.stringify(body) }])
  },

  buildDefaultResponse(input) {
    const model = responseModelFor(input)
    const request = inspectRequest(input)
    const usage = syntheticUsage(request.text)
    const body = responseBody(model, SYNTHETIC_OUTPUT_TEXT, usage)
    if (!request.streaming) return { status: 200, body, usage }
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
