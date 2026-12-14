import type { Usage } from './types'

function pickNumber(source: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  }
  return undefined
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/**
 * 从各协议的响应体中提取 usage。
 *
 * OpenAI 用 prompt/completion，Anthropic 与 Responses API 用 input/output，
 * Gemini 用 usageMetadata 的 camelCase 字段。
 */
export function extractUsage(body: unknown): Usage | null {
  const root = asRecord(body)
  if (root === null) return null

  const usage = asRecord(root.usage) ?? asRecord(root.usageMetadata) ?? asRecord(root.usage_metadata)
  if (usage === null) return null

  const inputTokens = pickNumber(usage, ['input_tokens', 'prompt_tokens', 'promptTokenCount'])
  const outputTokens = pickNumber(usage, ['output_tokens', 'completion_tokens', 'candidatesTokenCount', 'outputTokens'])
  const totalTokens = pickNumber(usage, ['total_tokens', 'totalTokenCount', 'totalTokenCount'])

  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return null
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens: totalTokens ?? (inputTokens ?? 0) + (outputTokens ?? 0) }),
  }
}

/**
 * 流式协议常把 usage 放在 message / response 等包装节点中。
 * 找到 usage 对象就停止下沉，避免误读正文中的同名字段。
 */
export function extractUsageDeep(body: unknown, depth = 0): Usage | null {
  const direct = extractUsage(body)
  if (direct !== null) return direct
  if (depth >= 5 || typeof body !== 'object' || body === null) return null

  if (Array.isArray(body)) {
    let merged: Usage | null = null
    for (const item of body) {
      merged = mergeUsage(merged, extractUsageDeep(item, depth + 1))
    }
    return merged
  }

  let merged: Usage | null = null
  for (const value of Object.values(body as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    merged = mergeUsage(merged, extractUsageDeep(value, depth + 1))
  }
  return merged
}

export function mergeUsage(left: Usage | null, right: Usage | null): Usage | null {
  if (left === null) return right
  if (right === null) return left
  const inputTokens = right.inputTokens ?? left.inputTokens
  const outputTokens = right.outputTokens ?? left.outputTokens
  const totalTokens = right.totalTokens ?? left.totalTokens
    ?? (inputTokens === undefined && outputTokens === undefined
      ? undefined
      : (inputTokens ?? 0) + (outputTokens ?? 0))
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
  }
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      const record = asRecord(part)
      if (record === null) return ''
      if (typeof record.text === 'string') return record.text
      if (typeof record.content === 'string') return record.content
      return ''
    })
    .join('')
}

/** 从响应体中提取可回放的正文，用于把非流式录制合成为 SSE。 */
export function extractResponseText(body: unknown): string {
  const root = asRecord(body)
  if (root === null) return ''

  if (typeof root.output_text === 'string') return root.output_text

  if (Array.isArray(root.choices) && root.choices.length > 0) {
    const choice = asRecord(root.choices[0])
    if (choice !== null) {
      const message = asRecord(choice.message)
      const fromMessage = message === null ? '' : textOfContent(message.content)
      if (fromMessage !== '') return fromMessage
      if (typeof choice.text === 'string') return choice.text
    }
  }

  if (Array.isArray(root.content)) {
    const text = textOfContent(root.content)
    if (text !== '') return text
  }

  if (Array.isArray(root.output)) {
    const parts: string[] = []
    for (const item of root.output) {
      const record = asRecord(item)
      if (record === null) continue
      const fromContent = textOfContent(record.content)
      if (fromContent !== '') parts.push(fromContent)
    }
    if (parts.length > 0) return parts.join('')
  }

  return ''
}

export function estimateTokens(text: string): number {
  const compact = text.replace(/\s+/g, '')
  if (compact === '') return 1
  return Math.max(1, Math.ceil(compact.length / 3))
}
