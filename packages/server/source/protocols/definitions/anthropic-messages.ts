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

export const anthropicMessagesProtocol: ProtocolDescriptor = {
  id: 'anthropic-messages',
  title: 'Anthropic Messages',
  iconKey: 'anthropic',
  description: 'Anthropic Messages API，包含流式 SSE 与 input/output usage。',
  requestPaths: ['/v1/messages'],
  endpointPathTemplate: '/v1/messages',
  measurement: {
    usageUnit: 'token',
    usageLabel: 'Token',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  },
}

function resolveMessagesPath(input: ProtocolPathInput): string {
  return requestPath(input, anthropicMessagesProtocol.requestPaths[0])
}

function messagesText(body: unknown): string {
  if (!isRecord(body)) return ''
  const parts: string[] = []
  if (body.system !== undefined) {
    const system = contentText(body.system)
    if (system !== '') parts.push(`system:${system}`)
  }
  if (!Array.isArray(body.messages)) return parts.join('\n')
  for (const message of body.messages) {
    if (!isRecord(message)) continue
    const role = typeof message.role === 'string' ? message.role : ''
    parts.push(`${role}:${contentText(message.content)}`)
  }
  return parts.join('\n')
}

function lastUserText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.messages)) return ''
  for (let index = body.messages.length - 1; index >= 0; index -= 1) {
    const message = body.messages[index]
    if (!isRecord(message) || message.role !== 'user') continue
    return contentText(message.content)
  }
  return ''
}

function inspectRequest(input: ProtocolRequestInput) {
  return {
    model: modelFromRequest(input.body),
    streaming: streamIsRequested({
      body: input.body,
      headers: input.headers ?? {},
    }),
    text: messagesText(input.body),
    lastUserText: lastUserText(input.body),
    sessionId: requestSessionId(input),
  }
}

function scanAnthropicContent(content: unknown, matches: MimicaiRequestControlMatch[], issues: MimicaiRequestControlIssue[]): void {
  if (typeof content === 'string') {
    const scanned = scanMimicaiRequestControlText(content)
    matches.push(...scanned.matches)
    issues.push(...scanned.issues)
    return
  }
  if (!Array.isArray(content)) return
  for (const block of content) {
    if (!isRecord(block) || typeof block.text !== 'string') continue
    const scanned = scanMimicaiRequestControlText(block.text)
    matches.push(...scanned.matches)
    issues.push(...scanned.issues)
  }
}

function inspectAnthropicMessageControl(body: unknown): MimicaiRequestControlEvidence {
  const matches: MimicaiRequestControlMatch[] = []
  const issues: MimicaiRequestControlIssue[] = []
  if (!isRecord(body)) return { matches, issues }
  scanAnthropicContent(body.system, matches, issues)
  if (Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (isRecord(message)) scanAnthropicContent(message.content, matches, issues)
    }
  }
  return { matches, issues }
}

function stripAnthropicContent(content: unknown): { content: unknown; changed: boolean; hadControl: boolean } {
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
  const blocks: unknown[] = []
  for (const block of content) {
    if (!isRecord(block) || typeof block.text !== 'string') {
      blocks.push(block)
      continue
    }
    const scanned = scanMimicaiRequestControlText(block.text)
    if (scanned.text === block.text) {
      blocks.push(block)
      continue
    }
    changed = true
    if (scanned.matches.length > 0) hadControl = true
    if (
      scanned.text === ''
      && scanned.matches.length > 0
      && block.type === 'text'
      && Object.keys(block).every((key) => key === 'type' || key === 'text')
    ) continue
    blocks.push({ ...block, text: scanned.text })
  }
  return { content: changed ? blocks : content, changed, hadControl }
}

function stripAnthropicRequestControl<T extends ProtocolRequestControlInput>(input: T): T {
  const body = structuredClone(input.body)
  if (isRecord(body)) {
    const system = stripAnthropicContent(body.system)
    if (system.changed) body.system = system.content
    if (Array.isArray(body.messages)) {
      const messages: unknown[] = []
      for (const message of body.messages) {
        if (!isRecord(message)) {
          messages.push(message)
          continue
        }
        const content = stripAnthropicContent(message.content)
        const emptyContent = content.content === ''
          || (Array.isArray(content.content) && content.content.length === 0)
        if (content.hadControl && emptyContent) continue
        messages.push(content.changed ? { ...message, content: content.content } : message)
      }
      body.messages = messages
    }
  }
  return {
    ...input,
    body,
    headers: stripMimicaiRequestControlHeaders(input.headers),
  } as T
}

function applyAnthropicRequestControl<T extends ProtocolRequestControlInput>(input: T, control: MimicaiRequestControl): T {
  const stripped = stripAnthropicRequestControl(input)
  const body = structuredClone(stripped.body)
  if (!isRecord(body) || !Array.isArray(body.messages)) {
    throw new RangeError('Anthropic Messages 请求缺少 messages，无法注入 MimicAI 请求控制标记')
  }
  const marker = encodeMimicaiRequestControlMarker(control)
  body.messages = [{ role: 'user', content: marker }, ...body.messages]

  return {
    ...stripped,
    body,
    headers: applyMimicaiRequestControlHeaders(stripped.headers, control),
  } as T
}

function inspectAnthropicRequestControl(
  input: ProtocolRequestControlInput,
): MimicaiRequestControlInspection {
  return resolveMimicaiRequestControl([
    inspectMimicaiRequestControlHeaders(input.headers),
    inspectAnthropicMessageControl(input.body),
  ])
}

function usageFrom(source: unknown): Usage | null {
  const record = isRecord(source) ? source : null
  if (record === null) return null
  const uncached = numberField(record, 'input_tokens')
  const cacheCreation = numberField(record, 'cache_creation_input_tokens') ?? 0
  const cacheRead = numberField(record, 'cache_read_input_tokens') ?? 0
  return usageFromNumbers({
    inputUnits: uncached === undefined ? undefined : uncached + cacheCreation + cacheRead,
    outputUnits: numberField(record, 'output_tokens'),
    totalUnits: numberField(record, 'total_tokens'),
  })
}

function responseText(body: unknown): string {
  return isRecord(body) ? contentText(body.content) : ''
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    id: 'msg_mimicai_empty_task',
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: usage.inputUnits ?? 0,
      output_tokens: usage.outputUnits ?? 0,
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
      const message = isRecord(item.payload.message) ? item.payload.message : null
      const startUsage = isRecord(message?.usage) ? message.usage : null
      const deltaUsage = isRecord(item.payload.usage) ? item.payload.usage : null
      if (startUsage !== null) rawUsage = { ...(rawUsage ?? {}), ...startUsage }
      if (deltaUsage !== null) rawUsage = { ...(rawUsage ?? {}), ...deltaUsage }
      usage = mergeParsedUsage(usage, usageFrom(startUsage))
      usage = mergeParsedUsage(usage, usageFrom(deltaUsage))

      const type = typeof item.payload.type === 'string' ? item.payload.type : ''
      if (type === 'content_block_delta' && isRecord(item.payload.delta)) {
        const chunk = item.payload.delta.text
        if (typeof chunk === 'string' && chunk !== '') text.push(chunk)
      }
      if (type === 'content_block_start' && isRecord(item.payload.content_block)) {
        const chunk = item.payload.content_block.text
        if (typeof chunk === 'string' && chunk !== '') text.push(chunk)
      }
    }
    return { usage, rawUsage, text: text.join('') }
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
      throw new TypeError('Anthropic Messages 流式响应为空')
    }
    const eventTypes = new Set([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
      'ping',
    ])
    if (!input.stream.some((event) => {
      const payload = sseEventRecord(event)
      return payload !== null
        && typeof payload.type === 'string'
        && eventTypes.has(payload.type)
    })) {
      throw new TypeError('Anthropic Messages 流式响应缺少协议事件')
    }
    return
  }
  const root = isRecord(input.body) ? input.body : null
  if (
    root === null
    || (
      root.type !== 'message'
      && !Array.isArray(root.content)
    )
  ) {
    throw new TypeError('Anthropic Messages 响应体缺少 message 类型或 content')
  }
}

function withMessagesUsage(events: readonly SseEvent[], usage: Usage | null): SseEvent[] {
  const nextEvents = [...events]
  if (usage?.outputUnits === undefined) return nextEvents

  let hasOutputUsage = false
  for (const event of nextEvents) {
    const payload = sseEventRecord(event)
    if (payload === null) continue
    if (payload.type === 'message_start' && isRecord(payload.message) && isRecord(payload.message.usage)) {
      if (typeof payload.message.usage.output_tokens === 'number') hasOutputUsage = true
    }
    if (payload.type === 'message_delta' && isRecord(payload.usage)) {
      if (typeof payload.usage.output_tokens === 'number') hasOutputUsage = true
    }
  }
  if (hasOutputUsage) return nextEvents

  let injectedDelta = false
  const updated = nextEvents.map((event) => {
    const payload = sseEventRecord(event)
    if (payload?.type === 'message_start' && isRecord(payload.message)) {
      if (usage.inputUnits === undefined || isRecord(payload.message.usage) && payload.message.usage.input_tokens !== undefined) {
        return event
      }
      return {
        ...event,
        data: JSON.stringify({
          ...payload,
          message: {
            ...payload.message,
            usage: {
              ...(isRecord(payload.message.usage) ? payload.message.usage : {}),
              input_tokens: usage.inputUnits,
            },
          },
        }),
      }
    }
    if (payload?.type !== 'message_delta') return event
    injectedDelta = true
    return {
      ...event,
      data: JSON.stringify({
        ...payload,
        usage: {
          ...(isRecord(payload.usage) ? payload.usage : {}),
          output_tokens: usage.outputUnits,
        },
      }),
    }
  })
  if (injectedDelta) return updated

  const stopIndex = updated.findIndex((event) => sseEventRecord(event)?.type === 'message_stop')
  const frame: SseEvent = {
    event: 'message_delta',
    data: JSON.stringify({
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: usage.outputUnits },
    }),
  }
  if (stopIndex < 0) return [...updated, frame]
  return [...updated.slice(0, stopIndex), frame, ...updated.slice(stopIndex)]
}

function bodyToSse(body: unknown, usage: Usage | null): SseEvent[] {
  const root = isRecord(body) ? body : null
  if (root === null) {
    return [{ data: typeof body === 'string' ? body : JSON.stringify(body) }]
  }

  const text = responseText(root)
  const rawUsage = isRecord(root.usage) ? root.usage : null
  const messageUsage = rawUsage === null && usage !== null
    ? {
        ...(usage.inputUnits === undefined ? {} : { input_tokens: usage.inputUnits }),
        ...(usage.outputUnits === undefined ? {} : { output_tokens: 0 }),
      }
    : rawUsage
  const deltaUsage = {
    ...(rawUsage ?? {}),
    output_tokens: usage?.outputUnits
      ?? (rawUsage !== null && typeof rawUsage.output_tokens === 'number'
        ? rawUsage.output_tokens
        : 0),
  }
  const stopReason = typeof root.stop_reason === 'string' ? root.stop_reason : 'end_turn'
  const stopSequence = typeof root.stop_sequence === 'string' || root.stop_sequence === null
    ? root.stop_sequence
    : null

  return [
    {
      event: 'message_start',
      data: JSON.stringify({
        type: 'message_start',
        message: {
          ...root,
          content: [],
          stop_reason: null,
          ...(messageUsage === null ? {} : { usage: messageUsage }),
        },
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
    ...(text === ''
      ? []
      : [{
          event: 'content_block_delta',
          data: JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text },
          }),
        }]),
    {
      event: 'content_block_stop',
      data: JSON.stringify({ type: 'content_block_stop', index: 0 }),
    },
    {
      event: 'message_delta',
      data: JSON.stringify({
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: stopSequence },
        usage: deltaUsage,
      }),
    },
    {
      event: 'message_stop',
      data: JSON.stringify({ type: 'message_stop' }),
    },
  ]
}

function collapseMessagesStream(events: readonly SseEvent[]): unknown {
  let last: Record<string, unknown> | null = null
  let message: Record<string, unknown> | null = null
  let text = ''
  let usage: Record<string, unknown> | null = null

  for (const event of events) {
    const payload = sseEventRecord(event)
    if (payload === null) continue
    last = payload

    if (payload.type === 'message_start' && isRecord(payload.message)) {
      message = { ...payload.message }
      if (isRecord(payload.message.usage)) usage = { ...payload.message.usage }
      continue
    }
    if (payload.type === 'content_block_start' && isRecord(payload.content_block)) {
      if (typeof payload.content_block.text === 'string') text += payload.content_block.text
      continue
    }
    if (payload.type === 'content_block_delta' && isRecord(payload.delta)) {
      if (typeof payload.delta.text === 'string') text += payload.delta.text
      continue
    }
    if (payload.type === 'message_delta') {
      if (message === null) message = {}
      if (isRecord(payload.delta)) {
        if (typeof payload.delta.stop_reason === 'string') {
          message.stop_reason = payload.delta.stop_reason
        }
        if (payload.delta.stop_sequence === null || typeof payload.delta.stop_sequence === 'string') {
          message.stop_sequence = payload.delta.stop_sequence
        }
      }
      if (isRecord(payload.usage)) usage = { ...(usage ?? {}), ...payload.usage }
    }
  }

  if (message === null) return last
  message.content = [{ type: 'text', text }]
  if (usage !== null) message.usage = usage
  return message
}

function messagesSseEventWeight(event: SseEvent): number {
  const payload = sseEventRecord(event)
  if (payload === null) return unparsedSseWeight(event)
  if (payload.type !== 'content_block_delta' || !isRecord(payload.delta)) return 0
  return typeof payload.delta.text === 'string' ? sseTextWeight(payload.delta.text) : 0
}

export const anthropicMessagesAdapter: ProtocolAdapter = {
  descriptor: anthropicMessagesProtocol,

  resolvePath: resolveMessagesPath,

  matchPathVariants: standardPathVariants,

  inspectRequest,

  parseResponse,

  validateResponse,

  prepareSseResponse(input: ProtocolSseResponseInput) {
    if (input.stream !== undefined) return withMessagesUsage(input.stream, input.usage)
    return bodyToSse(input.body, input.usage)
  },

  collapseStream: collapseMessagesStream,

  sseEventWeight: messagesSseEventWeight,

  buildTaskRequest(input) {
    return {
      path: resolveMessagesPath(input),
      body: input.sourceBody === null
        ? {
            model: input.model,
            stream: input.streaming,
            max_tokens: 64,
            messages: [{
              role: 'user',
              content: fallbackPrompt(input),
            }],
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
      path: resolveMessagesPath(input),
      body: {
        model: input.model,
        stream: input.streaming,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      },
    }
  },

  applyRequestControl: applyAnthropicRequestControl,

  inspectRequestControl: inspectAnthropicRequestControl,

  stripRequestControl: stripAnthropicRequestControl,

  buildEmptyTaskResponse(input) {
    const model = responseModel(input)
    const body = responseBody(model, 'ok', { inputUnits: 1, outputUnits: 1, totalUnits: 2 })
    if (!streamIsRequested(input)) return jsonResponse(body)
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
        ...SYNTHETIC_OUTPUT_SEGMENTS.map((segment) => ({
          event: 'content_block_delta',
          data: JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: segment },
          }),
        })),
        {
          event: 'content_block_stop',
          data: JSON.stringify({ type: 'content_block_stop', index: 0 }),
        },
        {
          event: 'message_delta',
          data: JSON.stringify({
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { output_tokens: usage.outputUnits ?? 0 },
          }),
        },
        { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
      ],
    }
  },

  buildRequestHeaders(input) {
    return {
      'anthropic-version': '2023-06-01',
      ...(input.apiKey === '' ? {} : { 'x-api-key': input.apiKey }),
    }
  },
}
