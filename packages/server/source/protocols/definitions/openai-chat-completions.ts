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

export const openaiChatCompletionsProtocol: ProtocolDescriptor = {
  id: 'openai-chat-completions',
  title: 'OpenAI Chat Completions',
  iconKey: 'openai',
  description: 'OpenAI Chat Completions API，包含 Chat 请求、SSE 增量与 prompt/completion usage。',
  requestPaths: ['/v1/chat/completions'],
  endpointPathTemplate: '/v1/chat/completions',
  measurement: {
    usageUnit: 'token',
    usageLabel: 'Token',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  },
}

function resolveChatPath(input: ProtocolPathInput): string {
  return requestPath(input, openaiChatCompletionsProtocol.requestPaths[0])
}

function messagesText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.messages)) return ''
  return body.messages
    .map((message) => {
      if (!isRecord(message)) return ''
      const role = typeof message.role === 'string' ? message.role : ''
      return `${role}:${contentText(message.content)}`
    })
    .join('\n')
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

function inspectChatMessageControl(body: unknown): MimicaiRequestControlEvidence {
  const matches: MimicaiRequestControlMatch[] = []
  const issues: MimicaiRequestControlIssue[] = []
  if (isRecord(body) && Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (!isRecord(message)) continue
      const content = message.content
      if (typeof content === 'string') {
        const scanned = scanMimicaiRequestControlText(content)
        matches.push(...scanned.matches)
        issues.push(...scanned.issues)
      } else if (Array.isArray(content)) {
        for (const part of content) {
          if (!isRecord(part) || typeof part.text !== 'string') continue
          const scanned = scanMimicaiRequestControlText(part.text)
          matches.push(...scanned.matches)
          issues.push(...scanned.issues)
        }
      }
    }
  }
  return { matches, issues }
}

function stripChatRequestControl<T extends ProtocolRequestControlInput>(input: T): T {
  const body = structuredClone(input.body)
  if (isRecord(body) && Array.isArray(body.messages)) {
    const messages: unknown[] = []
    for (const message of body.messages) {
      if (!isRecord(message)) {
        messages.push(message)
        continue
      }
      const content = message.content
      if (typeof content === 'string') {
        const scanned = scanMimicaiRequestControlText(content)
        if (scanned.text === content) {
          messages.push(message)
        } else if (scanned.text === '' && scanned.matches.length > 0) {
          continue
        } else {
          messages.push({ ...message, content: scanned.text })
        }
        continue
      }
      if (!Array.isArray(content)) {
        messages.push(message)
        continue
      }
      let changed = false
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
        if (
          scanned.text === ''
          && scanned.matches.length > 0
          && part.type === 'text'
          && Object.keys(part).every((key) => key === 'type' || key === 'text')
        ) continue
        parts.push({ ...part, text: scanned.text })
      }
      if (!changed) messages.push(message)
      else if (parts.length > 0) messages.push({ ...message, content: parts })
    }
    body.messages = messages
  }
  return {
    ...input,
    body,
    headers: stripMimicaiRequestControlHeaders(input.headers),
  } as T
}

function applyChatRequestControl<T extends ProtocolRequestControlInput>(input: T, control: MimicaiRequestControl): T {
  const stripped = stripChatRequestControl(input)
  const body = structuredClone(stripped.body)
  if (!isRecord(body) || !Array.isArray(body.messages)) {
    throw new RangeError('OpenAI Chat Completions 请求缺少 messages，无法注入 MimicAI 请求控制标记')
  }
  const marker = encodeMimicaiRequestControlMarker(control)
  body.messages = [{ role: 'user', content: marker }, ...body.messages]

  return {
    ...stripped,
    body,
    headers: applyMimicaiRequestControlHeaders(stripped.headers, control),
  } as T
}

function inspectChatRequestControl(
  input: ProtocolRequestControlInput,
): MimicaiRequestControlInspection {
  return resolveMimicaiRequestControl([
    inspectMimicaiRequestControlHeaders(input.headers),
    inspectChatMessageControl(input.body),
  ])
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

function usageFrom(source: unknown): Usage | null {
  const record = isRecord(source) ? source : null
  return usageFromNumbers({
    inputUnits: numberField(record, 'prompt_tokens'),
    outputUnits: numberField(record, 'completion_tokens'),
    totalUnits: numberField(record, 'total_tokens'),
  })
}

function responseText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.choices)) return ''
  const choice = body.choices[0]
  if (!isRecord(choice)) return ''
  if (isRecord(choice.message)) return contentText(choice.message.content)
  return typeof choice.text === 'string' ? choice.text : ''
}

function responseBody(model: string, text: string, usage: Usage): Record<string, unknown> {
  return {
    id: 'chatcmpl-mimicai-empty-task',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text },
      finish_reason: 'stop',
    }],
    usage: {
      prompt_tokens: usage.inputUnits ?? 0,
      completion_tokens: usage.outputUnits ?? 0,
      total_tokens: usage.totalUnits ?? 0,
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
      const usageRecord = isRecord(item.payload.usage) ? item.payload.usage : null
      if (usageRecord !== null) rawUsage = { ...(rawUsage ?? {}), ...usageRecord }
      usage = mergeParsedUsage(usage, usageFrom(usageRecord))
      const choices = Array.isArray(item.payload.choices) ? item.payload.choices : []
      for (const value of choices) {
        if (!isRecord(value)) continue
        if (isRecord(value.delta)) {
          const chunk = contentText(value.delta.content)
          if (chunk !== '') text.push(chunk)
        }
        if (isRecord(value.message)) {
          const chunk = contentText(value.message.content)
          if (chunk !== '') text.push(chunk)
        }
        if (typeof value.text === 'string' && value.text !== '') text.push(value.text)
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
      throw new TypeError('OpenAI Chat Completions 流式响应为空')
    }
    if (!input.stream.some((event) => {
      const payload = sseEventRecord(event)
      return payload !== null
        && Array.isArray(payload.choices)
        && payload.choices.length > 0
    })) {
      throw new TypeError('OpenAI Chat Completions 流式响应缺少 choices 事件')
    }
    return
  }
  const root = isRecord(input.body) ? input.body : null
  if (root === null || !Array.isArray(root.choices) || root.choices.length === 0) {
    throw new TypeError('OpenAI Chat Completions 响应体缺少 choices')
  }
  const choice = root.choices[0]
  if (
    !isRecord(choice)
    || (
      !isRecord(choice.message)
      && typeof choice.text !== 'string'
    )
  ) {
    throw new TypeError('OpenAI Chat Completions 响应的 choice 缺少 message 或 text')
  }
}

function isDoneEvent(event: SseEvent): boolean {
  return event.data.trim() === '[DONE]'
}

function usagePayload(usage: Usage | null): Record<string, number> | null {
  if (usage === null) return null
  return {
    prompt_tokens: usage.inputUnits ?? 0,
    completion_tokens: usage.outputUnits ?? 0,
    total_tokens: usage.totalUnits ?? (usage.inputUnits ?? 0) + (usage.outputUnits ?? 0),
  }
}

function appendUsage(events: readonly SseEvent[], usage: Usage | null): SseEvent[] {
  const nextEvents = [...events]
  if (usage?.outputUnits === undefined) return nextEvents
  if (nextEvents.some((event) => (
    sseEventRecord(event)?.usage !== undefined
    && sseEventRecord(event)?.usage !== null
  ))) return nextEvents

  let template: Record<string, unknown> | null = null
  for (const event of nextEvents) {
    const payload = sseEventRecord(event)
    if (payload === null || !Array.isArray(payload.choices)) continue
    template = payload
    break
  }
  if (template === null) return nextEvents

  const frame: SseEvent = {
    data: JSON.stringify({
      id: typeof template.id === 'string' ? template.id : 'chatcmpl-mimicai',
      object: 'chat.completion.chunk',
      created: typeof template.created === 'number'
        ? template.created
        : Math.floor(Date.now() / 1000),
      ...(typeof template.model === 'string' ? { model: template.model } : {}),
      choices: [],
      usage: usagePayload(usage),
    }),
  }
  const doneIndex = nextEvents.findIndex(isDoneEvent)
  if (doneIndex < 0) return [...nextEvents, frame]
  return [
    ...nextEvents.slice(0, doneIndex),
    frame,
    ...nextEvents.slice(doneIndex),
  ]
}

function bodyToSse(body: unknown, usage: Usage | null): SseEvent[] {
  const root = isRecord(body) ? body : null
  if (root === null) {
    return [
      { data: typeof body === 'string' ? body : JSON.stringify(body) },
      { data: '[DONE]' },
    ]
  }

  const choices = Array.isArray(root.choices) ? root.choices : []
  if (choices.length === 0) return [{ data: JSON.stringify(root) }, { data: '[DONE]' }]

  const choice = isRecord(choices[0]) ? choices[0] : {}
  const message = isRecord(choice.message) ? choice.message : null
  const text = message === null
    ? typeof choice.text === 'string' ? choice.text : ''
    : contentText(message.content)
  const id = typeof root.id === 'string' ? root.id : `chatcmpl-${Date.now()}`
  const created = typeof root.created === 'number' ? root.created : Math.floor(Date.now() / 1000)
  const finish = typeof choice.finish_reason === 'string' ? choice.finish_reason : 'stop'
  const base = {
    id,
    object: 'chat.completion.chunk',
    created,
    ...(typeof root.model === 'string' ? { model: root.model } : {}),
  }
  const chunks: SseEvent[] = [
    {
      data: JSON.stringify({
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
      }),
    },
  ]
  if (text !== '') {
    chunks.push({
      data: JSON.stringify({
        ...base,
        choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
      }),
    })
  }
  chunks.push({
    data: JSON.stringify({
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: finish }],
    }),
  })
  if (usage?.outputUnits !== undefined && usagePayload(usage) !== null) {
    chunks.push({
      data: JSON.stringify({
        ...base,
        choices: [],
        usage: usagePayload(usage),
      }),
    })
  }
  chunks.push({ data: '[DONE]' })
  return chunks
}

function collapseChatStream(events: readonly SseEvent[]): unknown {
  let last: Record<string, unknown> | null = null
  let id: string | undefined
  let model: string | undefined
  let created: number | undefined
  let content = ''
  let finishReason: string | null = null
  let role = 'assistant'
  let usage: unknown

  for (const event of events) {
    if (isDoneEvent(event)) continue
    const payload = sseEventRecord(event)
    if (payload === null) continue
    last = payload

    if (typeof payload.id === 'string') id = payload.id
    if (typeof payload.model === 'string') model = payload.model
    if (typeof payload.created === 'number') created = payload.created
    if (payload.usage !== undefined) usage = payload.usage
    if (!Array.isArray(payload.choices) || payload.choices.length === 0) continue

    const choice = isRecord(payload.choices[0]) ? payload.choices[0] : null
    if (choice === null) continue
    const delta = isRecord(choice.delta) ? choice.delta : null
    const message = isRecord(choice.message) ? choice.message : null
    if (delta !== null) {
      if (typeof delta.role === 'string') role = delta.role
      content += contentText(delta.content)
    }
    if (message !== null) {
      if (typeof message.role === 'string') role = message.role
      content += contentText(message.content)
    }
    if (typeof choice.text === 'string') content += choice.text
    if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason
  }

  if (content !== '' || finishReason !== null || usage !== undefined) {
    return {
      id: id ?? 'chatcmpl-mimicai',
      object: 'chat.completion',
      created: created ?? Math.floor(Date.now() / 1000),
      ...(model === undefined ? {} : { model }),
      choices: [{
        index: 0,
        message: { role, content },
        finish_reason: finishReason ?? 'stop',
      }],
      ...(usage === undefined ? {} : { usage }),
    }
  }
  return last
}

function chatSseEventWeight(event: SseEvent): number {
  if (isDoneEvent(event)) return 0
  const payload = sseEventRecord(event)
  if (payload === null) return unparsedSseWeight(event)
  if (!Array.isArray(payload.choices) || payload.choices.length === 0) return 0

  const choice = isRecord(payload.choices[0]) ? payload.choices[0] : null
  if (choice === null) return 0
  const delta = isRecord(choice.delta) ? choice.delta : null
  if (delta !== null && typeof delta.reasoning_content === 'string') {
    return sseTextWeight(delta.reasoning_content)
  }
  if (delta !== null && typeof delta.content === 'string') {
    return sseTextWeight(delta.content)
  }
  const message = isRecord(choice.message) ? choice.message : null
  if (message !== null && typeof message.content === 'string') {
    return sseTextWeight(message.content)
  }
  if (typeof choice.text === 'string') return sseTextWeight(choice.text)
  return 0
}

export const openaiChatCompletionsAdapter: ProtocolAdapter = {
  descriptor: openaiChatCompletionsProtocol,

  resolvePath: resolveChatPath,

  matchPathVariants: standardPathVariants,

  inspectRequest,

  parseResponse,

  validateResponse,

  prepareSseResponse(input: ProtocolSseResponseInput) {
    if (input.stream !== undefined) return appendUsage(input.stream, input.usage)
    return bodyToSse(input.body, input.usage)
  },

  collapseStream: collapseChatStream,

  sseEventWeight: chatSseEventWeight,

  buildTaskRequest(input) {
    return {
      path: resolveChatPath(input),
      body: input.sourceBody === null
        ? {
            model: input.model,
            stream: input.streaming,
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
      path: resolveChatPath(input),
      body: {
        model: input.model,
        stream: input.streaming,
        messages: [{ role: 'user', content: 'ping' }],
      },
    }
  },

  applyRequestControl: applyChatRequestControl,

  inspectRequestControl: inspectChatRequestControl,

  stripRequestControl: stripChatRequestControl,

  buildEmptyTaskResponse(input) {
    const model = responseModel(input)
    const body = responseBody(model, 'ok', { inputUnits: 1, outputUnits: 1, totalUnits: 2 })
    if (!streamIsRequested(input)) return jsonResponse(body)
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

  buildDefaultResponse(input) {
    const model = responseModel(input)
    const request = inspectRequest(input)
    const usage = syntheticUsage(request.text)
    const body = responseBody(model, SYNTHETIC_OUTPUT_TEXT, usage)
    if (!request.streaming) return { status: 200, body, usage }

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
