import { formatSseEvents } from '@helpers/sse'
import type { SseEvent, Usage } from '@helpers/types'
import { estimateUnits, mergeUsage } from '@helpers/usage'

import type {
  EmptyTaskInput,
  EmptyTaskResponse,
  MimicaiRequestControl,
  MimicaiRequestKind,
  ProtocolRequestControlCarrier,
} from './types'

interface UsageNumbersInput {
  readonly inputUnits?: number
  readonly outputUnits?: number
  readonly totalUnits?: number
}

interface RequestPathInput {
  readonly recordedPath?: string | null
}

interface StreamRequestedInput {
  readonly body: unknown
  readonly headers: Record<string, string | string[] | undefined>
}

interface RequestSessionIdInput {
  readonly body: unknown
}

interface FallbackPromptInput {
  readonly prompt: string | null
}

export const SYNTHETIC_OUTPUT_SEGMENTS = ['mimicai ', 'synthetic ', 'output'] as const
export const SYNTHETIC_OUTPUT_TEXT = SYNTHETIC_OUTPUT_SEGMENTS.join('')

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
} as const

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
} as const

const CONTROL_TASK_ID_KEY = 'mimicai_task_id'
const CONTROL_PLAN_ID_KEY = 'mimicai_plan_id'
const CONTROL_KIND_KEY = 'mimicai_request_kind'
const ANTHROPIC_CONTROL_PREFIX = 'mimicai:v1:'
const GEMINI_ENCODED_VALUE = /^[a-z0-9_-]{1,63}$/

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function stringField(source: Record<string, unknown> | null, key: string): string | null {
  if (source === null) return null
  const value = source[key]
  return typeof value === 'string' && value !== '' ? value : null
}

export function numberField(source: Record<string, unknown> | null, ...keys: string[]): number | undefined {
  if (source === null) return undefined
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  }
  return undefined
}

export function usageFromNumbers(input: UsageNumbersInput): Usage | null {
  if (
    input.inputUnits === undefined
    && input.outputUnits === undefined
    && input.totalUnits === undefined
  ) return null
  return {
    ...(input.inputUnits === undefined ? {} : { inputUnits: input.inputUnits }),
    ...(input.outputUnits === undefined ? {} : { outputUnits: input.outputUnits }),
    totalUnits: input.totalUnits
      ?? (input.inputUnits ?? 0) + (input.outputUnits ?? 0),
  }
}

export function syntheticUsage(requestText: string): Usage {
  const inputUnits = Math.max(1, estimateUnits(requestText))
  const outputUnits = estimateUnits(SYNTHETIC_OUTPUT_TEXT)
  return {
    inputUnits,
    outputUnits,
    totalUnits: inputUnits + outputUnits,
  }
}

export function headerValue(headers: Record<string, string | string[] | undefined> | undefined, name: string): string | undefined {
  if (headers === undefined) return undefined
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    const first = Array.isArray(value) ? value[0] : value
    return first?.trim()
  }
  return undefined
}

export function acceptsEventStream(
  headers: Record<string, string | string[] | undefined> | undefined,
): boolean {
  return headerValue(headers, 'accept')?.includes('text/event-stream') ?? false
}

function requestKind(value: unknown): MimicaiRequestKind | null {
  return value === 'empty-task' || value === 'formal' || value === 'synthetic'
    ? value
    : null
}

function controlOf(taskId: unknown, planId: unknown, kind: unknown): MimicaiRequestControl | null {
  if (typeof taskId !== 'string' || taskId.trim() === '') return null
  const normalizedKind = requestKind(kind)
  if (normalizedKind === null) return null
  const normalizedPlanId = typeof planId === 'string' && planId.trim() !== ''
    ? planId.trim()
    : null
  if (normalizedKind === 'formal' && normalizedPlanId === null) return null
  if (normalizedKind !== 'formal' && normalizedPlanId !== null) return null
  return {
    taskId: taskId.trim(),
    planId: normalizedPlanId,
    requestKind: normalizedKind,
  }
}

function withoutControlKeys(source: Record<string, unknown>): Record<string, unknown> {
  const result = { ...source }
  delete result[CONTROL_TASK_ID_KEY]
  delete result[CONTROL_PLAN_ID_KEY]
  delete result[CONTROL_KIND_KEY]
  return result
}

function metadataRoot(body: unknown): { readonly root: Record<string, unknown>; readonly metadata: Record<string, unknown> } | null {
  if (!isRecord(body)) return null
  if (body.metadata === undefined) return { root: body, metadata: {} }
  if (!isRecord(body.metadata)) return null
  return { root: body, metadata: body.metadata }
}

function metadataRequestControlCarrier(carrier: string): ProtocolRequestControlCarrier {
  return {
    carrier,
    apply(input, control) {
      const target = metadataRoot(input.body)
      if (target === null) throw new RangeError('MimicAI 请求控制信息需要对象形式的请求体')
      const metadata = withoutControlKeys(target.metadata)
      metadata[CONTROL_TASK_ID_KEY] = control.taskId
      metadata[CONTROL_PLAN_ID_KEY] = control.planId ?? ''
      metadata[CONTROL_KIND_KEY] = control.requestKind
      if (control.planId === null) delete metadata[CONTROL_PLAN_ID_KEY]
      return {
        ...input,
        body: {
          ...target.root,
          metadata,
        },
      }
    },
    extract(input) {
      const target = metadataRoot(input.body)
      if (target === null) return null
      return controlOf(
        target.metadata[CONTROL_TASK_ID_KEY],
        target.metadata[CONTROL_PLAN_ID_KEY],
        target.metadata[CONTROL_KIND_KEY],
      )
    },
    strip(input) {
      const target = metadataRoot(input.body)
      if (target === null) return input
      const metadata = withoutControlKeys(target.metadata)
      if (Object.keys(metadata).length === 0) {
        const body = { ...target.root }
        delete body.metadata
        return { ...input, body }
      }
      return {
        ...input,
        body: {
          ...target.root,
          metadata,
        },
      }
    },
  }
}

export function openAiMetadataRequestControlCarrier(): ProtocolRequestControlCarrier {
  return metadataRequestControlCarrier('body:metadata')
}

interface AnthropicControlEnvelope {
  readonly taskId: string
  readonly planId: string | null
  readonly requestKind: MimicaiRequestKind
  readonly originalUserId: string | null
}

function decodeAnthropicControl(value: unknown): AnthropicControlEnvelope | null {
  if (typeof value !== 'string' || !value.startsWith(ANTHROPIC_CONTROL_PREFIX)) return null
  try {
    const parsed = JSON.parse(Buffer.from(value.slice(ANTHROPIC_CONTROL_PREFIX.length), 'base64url').toString('utf8')) as unknown
    if (!isRecord(parsed)) return null
    const control = controlOf(parsed.taskId, parsed.planId, parsed.requestKind)
    if (control === null) return null
    const originalUserId = parsed.originalUserId
    if (originalUserId !== undefined && originalUserId !== null && typeof originalUserId !== 'string') return null
    return {
      ...control,
      originalUserId: originalUserId ?? null,
    }
  } catch {
    return null
  }
}

export function anthropicMetadataRequestControlCarrier(): ProtocolRequestControlCarrier {
  return {
    carrier: 'body:metadata.user_id',
    apply(input, control) {
      const target = metadataRoot(input.body)
      if (target === null) throw new RangeError('MimicAI 请求控制信息需要对象形式的请求体')
      const originalUserId = typeof target.metadata.user_id === 'string'
        ? target.metadata.user_id
        : null
      const envelope: AnthropicControlEnvelope = {
        ...control,
        originalUserId,
      }
      return {
        ...input,
        body: {
          ...target.root,
          metadata: {
            ...target.metadata,
            user_id: `${ANTHROPIC_CONTROL_PREFIX}${Buffer.from(JSON.stringify(envelope)).toString('base64url')}`,
          },
        },
      }
    },
    extract(input) {
      const target = metadataRoot(input.body)
      if (target === null) return null
      const envelope = decodeAnthropicControl(target.metadata.user_id)
      return envelope === null
        ? null
        : {
            taskId: envelope.taskId,
            planId: envelope.planId,
            requestKind: envelope.requestKind,
          }
    },
    strip(input) {
      const target = metadataRoot(input.body)
      if (target === null) return input
      const envelope = decodeAnthropicControl(target.metadata.user_id)
      if (envelope === null) return input
      const metadata = { ...target.metadata }
      if (envelope.originalUserId === null) delete metadata.user_id
      else metadata.user_id = envelope.originalUserId
      if (Object.keys(metadata).length === 0) {
        const body = { ...target.root }
        delete body.metadata
        return { ...input, body }
      }
      return {
        ...input,
        body: {
          ...target.root,
          metadata,
        },
      }
    },
  }
}

function encodeGeminiLabelValue(name: string, value: string): string {
  let encoded = ''
  for (const byte of Buffer.from(value, 'utf8')) {
    const isLowercaseLetter = byte >= 0x61 && byte <= 0x7a
    const isDigit = byte >= 0x30 && byte <= 0x39
    if (isLowercaseLetter || isDigit || byte === 0x2d) {
      encoded += String.fromCharCode(byte)
    } else {
      encoded += `_${byte.toString(16).padStart(2, '0')}`
    }
  }
  if (!GEMINI_ENCODED_VALUE.test(encoded)) {
    throw new RangeError(
      `Gemini 标签 ${name} 编码后必须为 1-63 位小写字母、数字、下划线或连字符，请缩短任务或计划 ID`,
    )
  }
  return encoded
}

function decodeGeminiLabelValue(value: unknown): string | null {
  if (typeof value !== 'string' || !GEMINI_ENCODED_VALUE.test(value)) return null
  const bytes: number[] = []
  for (let index = 0; index < value.length;) {
    if (value[index] !== '_') {
      bytes.push(value.charCodeAt(index))
      index += 1
      continue
    }
    const hexadecimal = value.slice(index + 1, index + 3)
    if (!/^[0-9a-f]{2}$/.test(hexadecimal)) return null
    bytes.push(Number.parseInt(hexadecimal, 16))
    index += 3
  }
  const decoded = Buffer.from(bytes).toString('utf8')
  return decoded === '' ? null : decoded
}

export function geminiLabelsRequestControlCarrier(): ProtocolRequestControlCarrier {
  return {
    carrier: 'body:labels',
    apply(input, control) {
      if (!isRecord(input.body)) throw new RangeError('MimicAI 请求控制信息需要对象形式的请求体')
      if (input.body.labels !== undefined && !isRecord(input.body.labels)) {
        throw new RangeError('Gemini labels 必须是对象')
      }
      const labels = withoutControlKeys(isRecord(input.body.labels) ? input.body.labels : {})
      labels[CONTROL_TASK_ID_KEY] = encodeGeminiLabelValue(CONTROL_TASK_ID_KEY, control.taskId)
      if (control.planId === null) delete labels[CONTROL_PLAN_ID_KEY]
      else labels[CONTROL_PLAN_ID_KEY] = encodeGeminiLabelValue(CONTROL_PLAN_ID_KEY, control.planId)
      labels[CONTROL_KIND_KEY] = encodeGeminiLabelValue(CONTROL_KIND_KEY, control.requestKind)
      return {
        ...input,
        body: {
          ...input.body,
          labels,
        },
      }
    },
    extract(input) {
      if (!isRecord(input.body) || !isRecord(input.body.labels)) return null
      return controlOf(
        decodeGeminiLabelValue(input.body.labels[CONTROL_TASK_ID_KEY]),
        decodeGeminiLabelValue(input.body.labels[CONTROL_PLAN_ID_KEY]),
        decodeGeminiLabelValue(input.body.labels[CONTROL_KIND_KEY]),
      )
    },
    strip(input) {
      if (!isRecord(input.body) || !isRecord(input.body.labels)) return input
      const labels = withoutControlKeys(input.body.labels)
      if (Object.keys(labels).length === 0) {
        const body = { ...input.body }
        delete body.labels
        return { ...input, body }
      }
      return {
        ...input,
        body: {
          ...input.body,
          labels,
        },
      }
    },
  }
}

export function normalizePathname(path: string): string {
  const clean = path.split('?')[0].replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

export function standardPathVariants(path: string): readonly string[] {
  const normalized = normalizePathname(path)
  const stripped = normalized.replace(/^\/v\d+(?:beta\d*)?(?=\/)/, '')
  return stripped === normalized ? [normalized] : [normalized, stripped]
}

export function requestPath(input: RequestPathInput, fallback: string): string {
  const recorded = input.recordedPath?.trim()
  return recorded === undefined || recorded === '' ? fallback : recorded
}

export function jsonResponse(body: unknown): EmptyTaskResponse {
  return {
    status: 200,
    headers: { ...JSON_HEADERS },
    body: JSON.stringify(body),
  }
}

export function sseResponse(events: readonly SseEvent[]): EmptyTaskResponse {
  return {
    status: 200,
    headers: { ...SSE_HEADERS },
    body: events.map((event) => formatSseEvents(event)).join(''),
  }
}

export function streamIsRequested(input: StreamRequestedInput): boolean {
  if (isRecord(input.body) && typeof input.body.stream === 'boolean') return input.body.stream
  return acceptsEventStream(input.headers)
}

export function modelFromRequest(body: unknown): string | null {
  return isRecord(body) ? stringField(body, 'model') : null
}

export function requestSessionId(input: RequestSessionIdInput): string | null {
  const root = isRecord(input.body) ? input.body : null
  if (root === null) return null
  const metadata = isRecord(root.metadata) ? root.metadata : null
  for (const value of [
    root.session_id,
    root.conversation_id,
    metadata?.session_id,
    metadata?.conversation_id,
  ]) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return null
}

export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (!isRecord(part)) return ''
      if (typeof part.text === 'string') return part.text
      if (typeof part.content === 'string') return part.content
      return ''
    })
    .join('')
}

export interface ParsedSsePayload {
  readonly event?: string
  readonly data: string
  readonly payload: unknown
}

export function ssePayloads(stream: readonly SseEvent[]): readonly ParsedSsePayload[] {
  return stream.map((event) => {
    if (event.data.trim() === '[DONE]') {
      return { ...(event.event === undefined ? {} : { event: event.event }), data: event.data, payload: null }
    }
    try {
      return {
        ...(event.event === undefined ? {} : { event: event.event }),
        data: event.data,
        payload: JSON.parse(event.data) as unknown,
      }
    } catch {
      return {
        ...(event.event === undefined ? {} : { event: event.event }),
        data: event.data,
        payload: null,
      }
    }
  })
}

export function sseEventPayload(event: SseEvent): unknown {
  if (event.data.trim() === '[DONE]') return null
  try {
    return JSON.parse(event.data) as unknown
  } catch {
    return null
  }
}

export function sseEventRecord(event: SseEvent): Record<string, unknown> | null {
  const payload = sseEventPayload(event)
  return isRecord(payload) ? payload : null
}

export function sseTextWeight(text: string): number {
  return text === '' ? 0 : Math.max(0.25, text.length / 2)
}

export function sseLengthWeight(length: number): number {
  return length <= 0 ? 0 : Math.max(0.25, length / 2)
}

export function unparsedSseWeight(event: SseEvent): number {
  return Math.max(1, event.data.length / 4)
}

export function responseModel(input: EmptyTaskInput): string {
  return modelFromRequest(input.body) ?? 'mimicai-empty-task'
}

export function withGeminiModel(path: string, model: string, streaming: boolean): string {
  const [pathname, query] = path.split('?')
  const action = streaming ? ':streamGenerateContent' : ':generateContent'
  const clean = pathname.replace(/:streamGenerateContent$|:generateContent$/, '')
  const normalized = /\/models\/[^/:?]+$/.test(clean)
    ? clean.replace(/\/models\/[^/:?]+$/, `/models/${encodeURIComponent(model)}`) + action
    : clean.endsWith('/models')
      ? `${clean}/${encodeURIComponent(model)}${action}`
      : clean.replace(/\/models\/[^/:?]+/, `/models/${encodeURIComponent(model)}`) + action
  return query === undefined ? normalized : `${normalized}?${query}`
}

export function fallbackPrompt(input: FallbackPromptInput): string {
  return input.prompt?.trim() || 'mimicai benchmark'
}

export function mergeParsedUsage(current: Usage | null, next: Usage | null): Usage | null {
  return mergeUsage(current, next)
}
