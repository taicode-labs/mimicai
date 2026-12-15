import { formatSseEvents } from '@helpers/sse'
import type { SseEvent, Usage } from '@helpers/types'
import { estimateUnits, mergeUsage } from '@helpers/usage'

import type {
  BaselineInput,
  BaselineResponse,
  ProtocolPlanCorrelation,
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
  readonly headers?: Record<string, string | string[] | undefined>
}

interface FallbackPromptInput {
  readonly prompt: string | null
  readonly index: number
}

export const BASELINE_HEADER = 'x-mimicai-baseline'
export const MIMICAI_PLAN_HEADER = 'x-mimicai-plan-id'
export const MIMICAI_SYNTHETIC_HEADER = 'x-mimicai-synthetic'
export const MIMICAI_LATENCY_HEADER = 'x-mimicai-latency-ms'
export const MIMICAI_LATENCY_JITTER_HEADER = 'x-mimicai-latency-jitter'
export const MIMICAI_GENERATION_SPEED_HEADER = 'x-mimicai-generation-speed'
export const MIMICAI_GENERATION_SPEED_JITTER_HEADER = 'x-mimicai-generation-speed-jitter'
export const MIMICAI_PROFILE_HEADER = 'x-mimicai-profile'

export const SYNTHETIC_OUTPUT_SEGMENTS = ['mimicai ', 'synthetic ', 'output'] as const
export const SYNTHETIC_OUTPUT_TEXT = SYNTHETIC_OUTPUT_SEGMENTS.join('')

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-mimicai-baseline': '1',
} as const

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
  'x-mimicai-baseline': '1',
} as const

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

export function isBaselineProbe(headers: Record<string, string | string[] | undefined>): boolean {
  const value = headerValue(headers, BASELINE_HEADER)?.toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

export function isSyntheticRequest(headers: Record<string, string | string[] | undefined>): boolean {
  const value = headerValue(headers, MIMICAI_SYNTHETIC_HEADER)?.toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

export function headerPlanCorrelation(
  headerName = MIMICAI_PLAN_HEADER,
): ProtocolPlanCorrelation {
  const normalized = headerName.toLowerCase()
  return {
    carrier: `header:${normalized}`,
    apply(input, planId) {
      return {
        ...input,
        headers: {
          ...input.headers,
          [normalized]: planId,
        },
      }
    },
    extract(input) {
      return headerValue(input.headers, normalized) ?? null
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

export function jsonResponse(body: unknown): BaselineResponse {
  return {
    status: 200,
    headers: { ...JSON_HEADERS },
    body: JSON.stringify(body),
  }
}

export function sseResponse(events: readonly SseEvent[]): BaselineResponse {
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
  const fromHeader = headerValue(input.headers, 'x-mimicai-session')
    ?? headerValue(input.headers, 'x-session-id')
    ?? headerValue(input.headers, 'x-conversation-id')
  if (fromHeader !== undefined && fromHeader !== '') return fromHeader

  const root = isRecord(input.body) ? input.body : null
  if (root === null) return null
  const metadata = isRecord(root.metadata) ? root.metadata : null
  for (const value of [root.session_id, root.conversation_id, metadata?.session_id, metadata?.conversation_id]) {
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

export function responseModel(input: BaselineInput): string {
  return modelFromRequest(input.body) ?? 'mimicai-baseline'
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
  return input.prompt?.trim() || `mimicai benchmark #${input.index + 1}`
}

export function mergeParsedUsage(current: Usage | null, next: Usage | null): Usage | null {
  return mergeUsage(current, next)
}
