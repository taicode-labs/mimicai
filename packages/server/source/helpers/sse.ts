import type { SseEvent } from './types'

function fieldLines(value: string): string[] {
  return value.split('\n').map((line) => `data: ${line}`)
}

export function formatSseEvents(event: SseEvent): string {
  const lines: string[] = []
  if (event.event !== undefined) lines.push(`event: ${event.event}`)
  if (event.id !== undefined) lines.push(`id: ${event.id}`)
  if (event.retry !== undefined) lines.push(`retry: ${event.retry}`)
  lines.push(...fieldLines(event.data))
  return `${lines.join('\n')}\n\n`
}

/**
 * 解析已录制好的 SSE 正文。空块被忽略；多行 data 按 SSE 规则用换行拼接。
 */
export function parseSseText(text: string): SseEvent[] {
  const normalized = text.replace(/\r\n/g, '\n')
  const blocks = normalized.split(/\n\n+/)
  const events: SseEvent[] = []

  for (const block of blocks) {
    if (block.trim() === '') continue
    const data: string[] = []
    const event: Omit<SseEvent, 'data'> = {}

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue
      const separator = line.indexOf(':')
      if (separator < 0) continue
      const key = line.slice(0, separator)
      const value = line.slice(separator + 1).replace(/^ /, '')
      if (key === 'data') data.push(value)
      else if (key === 'event') event.event = value
      else if (key === 'id') event.id = value
      else if (key === 'retry' && Number.isFinite(Number(value))) event.retry = Number(value)
    }

    if (data.length > 0) events.push({ ...event, data: data.join('\n') })
  }

  return events
}

export function isDoneEvent(event: SseEvent): boolean {
  return event.data.trim() === '[DONE]'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/** 为一个 SSE 分片估一个相对 token 权重；控制事件为 0，正文事件按文本长度。 */
export function eventWeight(event: SseEvent): number {
  if (isDoneEvent(event)) return 0
  let payload: unknown
  try {
    payload = JSON.parse(event.data)
  } catch {
    return Math.max(1, event.data.length / 4)
  }

  const root = asRecord(payload)
  if (root === null) return 1

  const choices = root.choices
  if (Array.isArray(choices) && choices.length > 0) {
    const choice = asRecord(choices[0])
    const delta = choice === null ? null : asRecord(choice.delta)
    if (delta !== null && typeof delta.content === 'string') return Math.max(0.25, delta.content.length / 2)
    if (choice !== null && typeof choice.text === 'string') return Math.max(0.25, choice.text.length / 2)
  }

  if (typeof root.delta === 'string') return Math.max(0.25, root.delta.length / 2)
  const delta = asRecord(root.delta)
  if (delta !== null && typeof delta.text === 'string') return Math.max(0.25, delta.text.length / 2)
  if (typeof root.text === 'string') return Math.max(0.25, root.text.length / 2)
  if (Array.isArray(root.candidates)) {
    const candidate = asRecord(root.candidates[0])
    const content = candidate === null ? null : asRecord(candidate.content)
    const parts = content === null ? null : content.parts
    if (Array.isArray(parts)) {
      const length = parts.reduce((sum, part) => {
        const record = asRecord(part)
        return sum + (record !== null && typeof record.text === 'string' ? record.text.length : 0)
      }, 0)
      if (length > 0) return Math.max(0.25, length / 2)
    }
  }
  return 0
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/**
 * 把非流式响应转换为常见协议的 SSE 序列。
 *
 * 支持 OpenAI Chat / Completions / Responses 与 Anthropic Messages 的基本形态；
 * 其它响应退化为一个 data 事件加 `[DONE]`，保证客户端仍能完成读取。
 */
export function synthesizeStream(path: string, body: unknown, usage: { outputTokens?: number } | null): SseEvent[] {
  const root = asRecord(body)
  if (root === null) {
    return [{ data: typeof body === 'string' ? body : JSON.stringify(body) }, { data: '[DONE]' }]
  }

  if (path.includes('/messages')) {
    const content = Array.isArray(root.content) ? root.content : []
    const text = content
      .map((item) => {
        const record = asRecord(item)
        return record === null ? '' : asString(record.text) ?? ''
      })
      .join('')
    return [
      { event: 'message_start', data: JSON.stringify({ type: 'message_start', message: { ...root, content: [] } }) },
      { event: 'content_block_start', data: JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) },
      ...(text === '' ? [] : [{ event: 'content_block_delta', data: JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) }]),
      { event: 'content_block_stop', data: JSON.stringify({ type: 'content_block_stop', index: 0 }) },
      { event: 'message_delta', data: JSON.stringify({ type: 'message_delta', delta: { stop_reason: root.stop_reason ?? 'end_turn' }, usage: root.usage ?? {} }) },
      { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
    ]
  }

  if (path.includes('/responses')) {
    const text = asString(root.output_text) ?? ''
    return [
      { event: 'response.created', data: JSON.stringify({ type: 'response.created', response: { ...root, output: [] } }) },
      ...(text === '' ? [] : [{ event: 'response.output_text.delta', data: JSON.stringify({ type: 'response.output_text.delta', delta: text }) }]),
      { event: 'response.completed', data: JSON.stringify({ type: 'response.completed', response: root }) },
    ]
  }

  if (path.includes('/models/') && Array.isArray(root.candidates)) {
    const candidate = asRecord(root.candidates[0]) ?? {}
    const content = asRecord(candidate.content)
    const parts = Array.isArray(content?.parts) ? content.parts : []
    const text = parts
      .map((part) => {
        const record = asRecord(part)
        return record === null ? '' : asString(record.text) ?? ''
      })
      .join('')
    const modelVersion = asString(root.modelVersion)
    const base = modelVersion === null ? {} : { modelVersion }
    return [
      {
        data: JSON.stringify({
          ...base,
          candidates: [{ content: { role: 'model', parts: [{ text }] } }],
        }),
      },
      {
        data: JSON.stringify({
          ...base,
          candidates: [{
            content: { role: 'model', parts: [{ text: '' }] },
            finishReason: asString(candidate.finishReason) ?? 'STOP',
          }],
          ...(root.usageMetadata === undefined ? {} : { usageMetadata: root.usageMetadata }),
        }),
      },
    ]
  }

  if (Array.isArray(root.choices) && root.choices.length > 0) {
    const choice = asRecord(root.choices[0]) ?? {}
    const message = asRecord(choice.message)
    const text = message === null ? asString(choice.text) ?? '' : asString(message.content) ?? ''
    const id = asString(root.id) ?? `chatcmpl-${Date.now()}`
    const model = asString(root.model)
    const created = typeof root.created === 'number' ? root.created : Math.floor(Date.now() / 1000)
    const finish = asString(choice.finish_reason) ?? 'stop'
    const base = { id, object: 'chat.completion.chunk', created, ...(model === null ? {} : { model }) }
    const chunks: SseEvent[] = [
      { data: JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] }) },
    ]
    if (text !== '') {
      chunks.push({ data: JSON.stringify({ ...base, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }) })
    }
    chunks.push({ data: JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }] }) })
    if (usage?.outputTokens !== undefined) {
      chunks.push({ data: JSON.stringify({ ...base, choices: [], usage: root.usage }) })
    }
    chunks.push({ data: '[DONE]' })
    return chunks
  }

  return [{ data: JSON.stringify(root) }, { data: '[DONE]' }]
}

/** 判断录制流里是否已经带了 usage 分片 */
export function streamHasUsage(events: readonly SseEvent[]): boolean {
  return events.some((event) => {
    if (isDoneEvent(event)) return false
    try {
      const payload = JSON.parse(event.data) as Record<string, unknown>
      return payload.usage !== undefined && payload.usage !== null
    } catch {
      return false
    }
  })
}

function jsonOf(event: SseEvent): Record<string, unknown> | null {
  if (isDoneEvent(event)) return null
  try {
    return asRecord(JSON.parse(event.data))
  } catch {
    return null
  }
}

/**
 * 把已录制的 SSE 折叠回非流式响应。
 *
 * 网关可能对同一份录制发起 stream=false 的请求；能还原的协议尽量还原，
 * 无法识别的协议返回最后一个 JSON 事件，避免直接丢数据。
 */
export function collapseStream(events: readonly SseEvent[]): unknown {
  let last: Record<string, unknown> | null = null
  let id: string | undefined
  let model: string | undefined
  let created: number | undefined
  let content = ''
  let finishReason: string | null = null
  let role = 'assistant'
  let usage: unknown

  let anthropic: Record<string, unknown> | null = null
  let anthropicText = ''
  let responsesText = ''
  let responsesBody: unknown
  let geminiTemplate: Record<string, unknown> | null = null
  let geminiText = ''
  let geminiFinishReason: string | null = null
  let geminiUsage: unknown

  for (const event of events) {
    const payload = jsonOf(event)
    if (payload === null) continue
    last = payload

    if (typeof payload.id === 'string') id = payload.id
    if (typeof payload.model === 'string') model = payload.model
    if (typeof payload.created === 'number') created = payload.created
    if (payload.usage !== undefined) usage = payload.usage

    if (payload.type === 'message_start') {
      const message = asRecord(payload.message)
      if (message !== null) anthropic = { ...message }
      continue
    }
    if (payload.type === 'content_block_delta') {
      const delta = asRecord(payload.delta)
      if (delta !== null && typeof delta.text === 'string') anthropicText += delta.text
      continue
    }
    if (payload.type === 'message_delta') {
      const delta = asRecord(payload.delta)
      if (anthropic !== null && delta !== null) anthropic.stop_reason = delta.stop_reason
      if (payload.usage !== undefined) {
        if (anthropic === null) anthropic = {}
        anthropic.usage = payload.usage
      }
      continue
    }
    if (payload.type === 'response.completed') {
      responsesBody = payload.response
      continue
    }
    if (payload.type === 'response.output_text.delta' && typeof payload.delta === 'string') {
      responsesText += payload.delta
      continue
    }
    if (Array.isArray(payload.candidates)) {
      const candidate = asRecord(payload.candidates[0])
      if (candidate !== null) {
        geminiTemplate = { ...payload }
        const content = asRecord(candidate.content)
        const parts = content?.parts
        if (Array.isArray(parts)) {
          geminiText += parts
            .map((part) => {
              const record = asRecord(part)
              return record !== null && typeof record.text === 'string' ? record.text : ''
            })
            .join('')
        }
        if (typeof candidate.finishReason === 'string') geminiFinishReason = candidate.finishReason
      }
      if (payload.usageMetadata !== undefined) geminiUsage = payload.usageMetadata
    }

    if (Array.isArray(payload.choices) && payload.choices.length > 0) {
      const choice = asRecord(payload.choices[0])
      if (choice === null) continue
      const delta = asRecord(choice.delta)
      if (delta !== null) {
        if (typeof delta.role === 'string') role = delta.role
        if (typeof delta.content === 'string') content += delta.content
      }
      if (typeof choice.text === 'string') content += choice.text
      if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason
    }
  }

  if (anthropic !== null) {
    anthropic.content = [{ type: 'text', text: anthropicText }]
    if (usage !== undefined) anthropic.usage = usage
    return anthropic
  }

  if (responsesBody !== undefined) return responsesBody
  if (responsesText !== '') return { output_text: responsesText }

  if (geminiTemplate !== null) {
    return {
      ...geminiTemplate,
      candidates: [{
        content: { role: 'model', parts: [{ text: geminiText }] },
        ...(geminiFinishReason === null ? {} : { finishReason: geminiFinishReason }),
      }],
      ...(geminiUsage === undefined ? {} : { usageMetadata: geminiUsage }),
    }
  }

  if (content !== '' || finishReason !== null) {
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
