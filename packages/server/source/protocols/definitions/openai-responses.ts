import type { Usage } from '@shared/types'
import type { SseEvent } from '@shared/types'

import type {
  MimicaiRequestControlEvidence,
  MimicaiRequestControlIssue,
  MimicaiRequestControlMatch,
} from '../shared'
import {
  applyMimicaiRequestControlHeaders,
  contentText,
  encodeMimicaiRequestControlMarker,
  fallbackPrompt,
  inspectMimicaiRequestControlHeaders,
  isRecord,
  jsonResponse,
  mergeParsedUsage,
  modelFromRequest,
  numberField,
  requestPath,
  requestSessionId,
  resolveMimicaiRequestControl,
  responseModel,
  scanMimicaiRequestControlText,
  sseEventRecord,
  ssePayloads,
  sseResponse,
  sseTextWeight,
  standardPathVariants,
  streamIsRequested,
  stripMimicaiRequestControlHeaders,
  SYNTHETIC_OUTPUT_SEGMENTS,
  SYNTHETIC_OUTPUT_TEXT,
  syntheticUsage,
  unparsedSseWeight,
  usageFromNumbers,
} from '../shared'
import type {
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

export const openaiResponsesProtocol: ProtocolDescriptor = {
  id: 'openai-responses',
  title: 'OpenAI Responses',
  iconKey: 'openai',
  description: 'OpenAI Responses API，包含 input、response 事件流与 input/output usage。',
  requestPaths: ['/v1/responses'],
  endpointPathTemplate: '/v1/responses',
  measurement: {
    usageUnit: 'token',
    usageLabel: 'Token',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  },
}

function resolveResponsesPath(input: ProtocolPathInput): string {
  return requestPath(input, openaiResponsesProtocol.requestPaths[0])
}

function inputText(input: unknown): string {
  const record = isRecord(input) ? input : null
  const root = record?.input
  if (typeof root === 'string') return root
  if (Array.isArray(root)) {
    return root
      .map((item) => {
        if (typeof item === 'string') return item
        if (!isRecord(item)) return ''
        return contentText(item.content) || (typeof item.text === 'string' ? item.text : '')
      })
      .join('\n')
  }
  return record?.instructions !== undefined ? contentText(record.instructions) : ''
}

function inspectRequest(input: ProtocolRequestInput) {
  const text = inputText(input.body)
  return {
    model: modelFromRequest(input.body),
    streaming: streamIsRequested({
      body: input.body,
      headers: input.headers ?? {},
    }),
    text,
    lastUserText: text,
    sessionId: requestSessionId(input),
  }
}

function scanResponsesText(text: string, matches: MimicaiRequestControlMatch[], issues: MimicaiRequestControlIssue[]): void {
  const scanned = scanMimicaiRequestControlText(text)
  matches.push(...scanned.matches)
  issues.push(...scanned.issues)
}

function scanResponsesContent(content: unknown, matches: MimicaiRequestControlMatch[], issues: MimicaiRequestControlIssue[]): void {
  if (typeof content === 'string') {
    scanResponsesText(content, matches, issues)
    return
  }
  if (!Array.isArray(content)) return
  for (const part of content) {
    if (isRecord(part) && typeof part.text === 'string') {
      scanResponsesText(part.text, matches, issues)
    }
  }
}

function inspectResponsesMessageControl(body: unknown): MimicaiRequestControlEvidence {
  const matches: MimicaiRequestControlMatch[] = []
  const issues: MimicaiRequestControlIssue[] = []
  if (!isRecord(body)) return { matches, issues }
  if (typeof body.instructions === 'string') {
    scanResponsesText(body.instructions, matches, issues)
  }
  if (typeof body.input === 'string') {
    scanResponsesText(body.input, matches, issues)
  } else if (Array.isArray(body.input)) {
    for (const item of body.input) {
      if (typeof item === 'string') {
        scanResponsesText(item, matches, issues)
      } else if (isRecord(item)) {
        scanResponsesContent(item.content, matches, issues)
        if (typeof item.text === 'string') scanResponsesText(item.text, matches, issues)
      }
    }
  }
  return { matches, issues }
}

function stripResponsesContent(content: unknown): { content: unknown; changed: boolean; hadControl: boolean } {
  if (typeof content === 'string') {
    const scanned = scanMimicaiRequestControlText(content)
    return {
      content: scanned.text,
      changed: scanned.text !== content,
      hadControl: scanned.matches.length > 0,
    }
  }
  if (!Array.isArray(content)) return { content, changed: false, hadControl: false }
  let changed = false
  let hadControl = false
  const parts: unknown[] = []
  for (const part of content) {
    if (!isRecord(part) || typeof part.text !== 'string') {
      parts.push(part)
      continue
    }
    const scanned = scanMimicaiRequestControlText(part.text)
    if (scanned.text === part.text) {
      parts.push(part)
      continue
    }
    changed = true
    if (scanned.matches.length > 0) hadControl = true
    if (
      scanned.text === ''
      && scanned.matches.length > 0
      && part.type === 'input_text'
      && Object.keys(part).every((key) => key === 'type' || key === 'text')
    ) continue
    parts.push({ ...part, text: scanned.text })
  }
  return { content: changed ? parts : content, changed, hadControl }
}

function stripResponsesRequestControl<T extends ProtocolRequestControlInput>(input: T): T {
  const body = structuredClone(input.body)
  if (isRecord(body)) {
    if (typeof body.instructions === 'string') {
      body.instructions = scanMimicaiRequestControlText(body.instructions).text
    }
    if (typeof body.input === 'string') {
      body.input = scanMimicaiRequestControlText(body.input).text
    } else if (Array.isArray(body.input)) {
      const input: unknown[] = []
      for (const item of body.input) {
        if (typeof item === 'string') {
          const scanned = scanMimicaiRequestControlText(item)
          if (scanned.text === '' && scanned.matches.length > 0) continue
          input.push(scanned.text)
          continue
        }
        if (!isRecord(item)) {
          input.push(item)
          continue
        }
        const content = stripResponsesContent(item.content)
        let next: Record<string, unknown> = content.changed ? { ...item, content: content.content } : item
        let textHadControl = false
        if (typeof next.text === 'string') {
          const scanned = scanMimicaiRequestControlText(next.text)
          textHadControl = scanned.matches.length > 0
          if (scanned.text !== next.text) next = { ...next, text: scanned.text }
        }
        const contentEmpty = content.hadControl
          && (
            content.content === ''
            || (Array.isArray(content.content) && content.content.length === 0)
          )
        if (contentEmpty || (textHadControl && next.text === '')) continue
        input.push(next)
      }
      body.input = input
    }
  }
  return {
    ...input,
    body,
    headers: stripMimicaiRequestControlHeaders(input.headers),
  } as T
}

function applyResponsesRequestControl<T extends ProtocolRequestControlInput>(input: T, control: MimicaiRequestControl): T {
  const stripped = stripResponsesRequestControl(input)
  const body = structuredClone(stripped.body)
  if (!isRecord(body)) {
    throw new RangeError('OpenAI Responses 请求体无效，无法注入 MimicAI 请求控制标记')
  }
  const marker = encodeMimicaiRequestControlMarker(control)
  const markerMessage = {
    role: 'user',
    content: [{ type: 'input_text', text: marker }],
  }

  if (typeof body.input === 'string') {
    body.input = [markerMessage, { role: 'user', content: body.input }]
  } else if (Array.isArray(body.input)) {
    body.input = [markerMessage, ...body.input]
  } else if (body.input === undefined) {
    body.input = [markerMessage]
  } else {
    throw new RangeError('OpenAI Responses input 不是合法结构，无法注入 MimicAI 请求控制标记')
  }

  return {
    ...stripped,
    body,
    headers: applyMimicaiRequestControlHeaders(stripped.headers, control),
  } as T
}

function inspectResponsesRequestControl(
  input: ProtocolRequestControlInput,
): MimicaiRequestControlInspection {
  return resolveMimicaiRequestControl([
    inspectMimicaiRequestControlHeaders(input.headers),
    inspectResponsesMessageControl(input.body),
  ])
}

function usageFrom(source: unknown): Usage | null {
  const record = isRecord(source) ? source : null
  return usageFromNumbers({
    inputUnits: numberField(record, 'input_tokens'),
    outputUnits: numberField(record, 'output_tokens'),
    totalUnits: numberField(record, 'total_tokens'),
  })
}

function responseText(body: unknown): string {
  if (!isRecord(body)) return ''
  if (typeof body.output_text === 'string') return body.output_text
  if (!Array.isArray(body.output)) return ''
  return body.output
    .map((item) => (isRecord(item) ? contentText(item.content) : ''))
    .join('')
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    id: 'resp_mimicai_empty_task',
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model,
    output_text: text,
    output: [{
      id: 'msg_mimicai_empty_task',
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
    }],
    usage: {
      input_tokens: usage.inputUnits ?? 0,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: usage.outputUnits ?? 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.totalUnits ?? 0,
    },
  }
}

function parseResponse(input: ProtocolResponseInput) {
  if (input.streaming && input.stream !== undefined) {
    let usage: Usage | null = null
    let rawUsage: Record<string, unknown> | null = null
    const deltas: string[] = []
    let completedText = ''
    for (const item of ssePayloads(input.stream)) {
      if (!isRecord(item.payload)) continue
      const type = typeof item.payload.type === 'string' ? item.payload.type : ''
      if (type === 'response.output_text.delta' && typeof item.payload.delta === 'string') {
        deltas.push(item.payload.delta)
      }
      const response = isRecord(item.payload.response) ? item.payload.response : null
      if (response !== null) {
        const usageRecord = isRecord(response.usage) ? response.usage : null
        if (usageRecord !== null) rawUsage = { ...(rawUsage ?? {}), ...usageRecord }
        usage = mergeParsedUsage(usage, usageFrom(usageRecord))
        completedText = responseText(response) || completedText
      }
    }
    return {
      usage,
      rawUsage,
      text: deltas.length > 0 ? deltas.join('') : completedText,
    }
  }

  const root = isRecord(input.body) ? input.body : null
  const rawUsage = isRecord(root?.usage) ? root.usage : null
  return {
    usage: usageFrom(rawUsage),
    rawUsage,
    text: responseText(input.body),
  }
}

function validateResponse(input: ProtocolResponseInput): void {
  if (input.streaming) {
    if (input.stream === undefined || input.stream.length === 0) {
      throw new TypeError('OpenAI Responses 流式响应为空')
    }
    if (!input.stream.some((event) => {
      const payload = sseEventRecord(event)
      return payload !== null
        && typeof payload.type === 'string'
        && payload.type.startsWith('response.')
    })) {
      throw new TypeError('OpenAI Responses 流式响应缺少 response.* 事件')
    }
    return
  }
  const root = isRecord(input.body) ? input.body : null
  if (
    root === null
    || (
      typeof root.output_text !== 'string'
      && !Array.isArray(root.output)
    )
  ) {
    throw new TypeError('OpenAI Responses 响应体缺少 output 或 output_text')
  }
}

function responseUsagePayload(usage: Usage | null): Record<string, number> | null {
  if (usage === null) return null
  return {
    input_tokens: usage.inputUnits ?? 0,
    output_tokens: usage.outputUnits ?? 0,
    total_tokens: usage.totalUnits ?? (usage.inputUnits ?? 0) + (usage.outputUnits ?? 0),
  }
}

function withResponseUsage(events: readonly SseEvent[], usage: Usage | null): SseEvent[] {
  const nextEvents = [...events]
  if (usage?.outputUnits === undefined) return nextEvents
  if (nextEvents.some((event) => {
    const payload = sseEventRecord(event)
    const response = payload !== null && isRecord(payload.response) ? payload.response : null
    return response?.usage !== undefined && response.usage !== null
  })) return nextEvents

  return nextEvents.map((event) => {
    const payload = sseEventRecord(event)
    if (payload?.type !== 'response.completed' || !isRecord(payload.response)) return event
    return {
      ...event,
      data: JSON.stringify({
        ...payload,
        response: {
          ...payload.response,
          usage: responseUsagePayload(usage),
        },
      }),
    }
  })
}

function bodyToSse(body: unknown, usage: Usage | null): SseEvent[] {
  const root = isRecord(body) ? body : null
  if (root === null) {
    return [{ data: typeof body === 'string' ? body : JSON.stringify(body) }]
  }

  const text = responseText(root)
  const completed = root.usage === undefined && usage !== null
    ? { ...root, usage: responseUsagePayload(usage) }
    : root
  return [
    {
      event: 'response.created',
      data: JSON.stringify({
        type: 'response.created',
        response: { ...root, status: 'in_progress', output: [] },
      }),
    },
    ...(text === ''
      ? []
      : [{
          event: 'response.output_text.delta',
          data: JSON.stringify({ type: 'response.output_text.delta', delta: text }),
        }]),
    {
      event: 'response.completed',
      data: JSON.stringify({ type: 'response.completed', response: completed }),
    },
  ]
}

function collapseResponsesStream(events: readonly SseEvent[]): unknown {
  let last: Record<string, unknown> | null = null
  let text = ''
  let completed: unknown

  for (const event of events) {
    const payload = sseEventRecord(event)
    if (payload === null) continue
    last = payload
    if (payload.type === 'response.completed') {
      completed = payload.response
      continue
    }
    if (payload.type === 'response.output_text.delta' && typeof payload.delta === 'string') {
      text += payload.delta
    }
  }

  if (completed !== undefined) return completed
  if (text !== '') return { output_text: text }
  return last
}

function responsesSseEventWeight(event: SseEvent): number {
  const payload = sseEventRecord(event)
  if (payload === null) return unparsedSseWeight(event)
  if (payload.type !== 'response.output_text.delta' || typeof payload.delta !== 'string') return 0
  return sseTextWeight(payload.delta)
}

export const openaiResponsesAdapter: ProtocolAdapter = {
  descriptor: openaiResponsesProtocol,

  resolvePath: resolveResponsesPath,

  matchPathVariants: standardPathVariants,

  inspectRequest,

  parseResponse,

  validateResponse,

  prepareSseResponse(input: ProtocolSseResponseInput) {
    if (input.stream !== undefined) return withResponseUsage(input.stream, input.usage)
    return bodyToSse(input.body, input.usage)
  },

  collapseStream: collapseResponsesStream,

  sseEventWeight: responsesSseEventWeight,

  buildTaskRequest(input) {
    return {
      path: resolveResponsesPath(input),
      body: input.sourceBody === null
        ? {
            model: input.model,
            stream: input.streaming,
            input: fallbackPrompt(input),
          }
        : {
            ...input.sourceBody,
            model: input.model,
            stream: input.streaming,
          },
    }
  },

  buildEmptyTaskRequest(input) {
    return {
      path: resolveResponsesPath(input),
      body: {
        model: input.model,
        stream: input.streaming,
        input: 'ping',
      },
    }
  },

  applyRequestControl: applyResponsesRequestControl,

  inspectRequestControl: inspectResponsesRequestControl,

  stripRequestControl: stripResponsesRequestControl,

  buildEmptyTaskResponse(input) {
    const model = responseModel(input)
    const body = responseBody(model, 'ok', { inputUnits: 1, outputUnits: 1, totalUnits: 2 })
    if (!streamIsRequested(input)) return jsonResponse(body)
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

  buildDefaultResponse(input) {
    const model = responseModel(input)
    const request = inspectRequest(input)
    const usage = syntheticUsage(request.text)
    const body = responseBody(model, SYNTHETIC_OUTPUT_TEXT, usage)
    if (!request.streaming) return { status: 200, body, usage }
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
