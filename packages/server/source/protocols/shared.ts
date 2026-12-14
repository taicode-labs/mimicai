import { requestModel, requestStream } from '@helpers/matcher'
import { formatSseEvents } from '@helpers/sse'
import type { SseEvent } from '@helpers/types'

import type { BaselineInput, BaselineResponse } from './types'

export const BASELINE_HEADER = 'x-mimicai-baseline'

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

export function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    const first = Array.isArray(value) ? value[0] : value
    return first?.trim()
  }
  return undefined
}

export function isBaselineProbe(headers: Record<string, string | string[] | undefined>): boolean {
  const value = headerValue(headers, BASELINE_HEADER)?.toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

export function normalizePathname(path: string): string {
  const clean = path.split('?')[0].replace(/\/+$/, '')
  return clean === '' ? '/' : clean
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

export function requestIsStreaming(input: BaselineInput): boolean {
  return input.path.includes(':streamGenerateContent') || requestStream(input.body, input.headers)
}

export function modelFromBaseline(input: BaselineInput): string {
  const embedded = input.path.match(/\/models\/([^/:?]+)/)
  return requestModel(input.body)
    ?? (embedded === null ? null : decodeURIComponent(embedded[1]))
    ?? 'mimicai-baseline'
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

export function fallbackPrompt(input: { readonly prompt: string | null; readonly index: number }): string {
  return input.prompt?.trim() || `mimicai benchmark #${input.index + 1}`
}
