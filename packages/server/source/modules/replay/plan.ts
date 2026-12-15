import { UserError } from '@errors'
import { formatSseEvents } from '@helpers/sse'
import type { ReplayEntry, SseEvent, TimingResolution, Usage } from '@helpers/types'
import { requireProtocolAdapter } from '@root/protocols'

export interface PlannedEvent {
  atMs: number
  frame: string
}

export interface ReplayPlan {
  mode: 'sse' | 'json'
  status: number
  headers: Record<string, string>
  events: PlannedEvent[]
  body?: string
  timing: TimingResolution
  source: 'cassette' | 'synthetic'
  entry: ReplayEntry | null
}

export type ReplayPlanSource =
  | {
      readonly kind: 'cassette'
      readonly entry: ReplayEntry
    }
  | {
      readonly kind: 'synthetic'
      readonly protocol: string
      readonly status: number
      readonly body?: unknown
      readonly stream?: readonly SseEvent[]
      readonly usage: Usage
    }

export interface PlanInput {
  source: ReplayPlanSource
  requestId: string
  stream: boolean
  timing: TimingResolution
}

const HOP_HEADERS = new Set([
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'content-encoding',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'upgrade',
])

function filteredHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  if (headers === undefined) return {}
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([key]) => !HOP_HEADERS.has(key.toLowerCase()))
      .map(([key, value]) => [key.toLowerCase(), value]),
  )
}

/**
 * 按累计 token 权重把 SSE 事件铺到 [延迟, 延迟 + 生成阶段] 上。
 *
 * 权重只用于分配时间，不会改变最终发送的 usage；固定生成速度的含义是
 * 「生成阶段时长 = output_tokens / generation_speed」，每个分片落在其累计占比的位置。
 */
export function scheduleEvents(
  events: readonly SseEvent[],
  timing: TimingResolution,
  weightOf: (event: SseEvent) => number,
): PlannedEvent[] {
  if (events.length === 0) return []

  const weights = events.map(weightOf)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  // 首帧固定落在延迟点；它的权重仍要计入累计，否则后续零权重帧
  //（例如 usage / [DONE]）会全部挤在延迟点，生成阶段被压缩成 0。
  let cumulative = weights[0] ?? 0
  let lastAt = 0

  return events.map((event, index) => {
    let atMs: number
    if (index === 0) {
      atMs = timing.latencyMs
    } else if (totalWeight <= 0) {
      atMs = timing.latencyMs + Math.round(((index + 1) / events.length) * timing.generationMs)
    } else {
      cumulative += weights[index] ?? 0
      atMs = timing.latencyMs + Math.round((cumulative / totalWeight) * timing.generationMs)
    }
    atMs = Math.max(lastAt, atMs)
    lastAt = atMs
    return { atMs, frame: formatSseEvents(event) }
  })
}

export function buildReplayPlan(input: PlanInput): ReplayPlan {
  const { source, timing } = input
  const entry = source.kind === 'cassette' ? source.entry : null
  const protocol = source.kind === 'cassette' ? source.entry.protocol : source.protocol
  const adapter = requireProtocolAdapter(protocol)
  const status = source.kind === 'cassette' ? source.entry.response.status : source.status
  const responseBody = source.kind === 'cassette' ? source.entry.response.body : source.body
  const responseStream = source.kind === 'cassette' ? source.entry.response.stream : source.stream
  const usage = source.kind === 'cassette' ? source.entry.usage : source.usage
  const baseHeaders = {
    ...filteredHeaders(source.kind === 'cassette' ? source.entry.response.headers : undefined),
    ...(source.kind === 'cassette'
      ? {
          'x-mimicai-cassette': source.entry.cassetteName,
          'x-mimicai-cassette-version': source.entry.cassetteVersion,
          'x-mimicai-entry': source.entry.id,
        }
      : { 'x-mimicai-source': 'synthetic' }),
    'x-mimicai-protocol': protocol,
    'x-mimicai-request-id': input.requestId,
    'x-mimicai-latency-ms': String(timing.latencyMs),
    'x-mimicai-generation-speed': timing.generationSpeed.toFixed(3),
    'x-mimicai-output-tokens': String(timing.outputTokens),
  }

  if (!input.stream) {
    const body = responseBody
      ?? (responseStream === undefined ? undefined : adapter.collapseStream(responseStream))
    if (body === undefined || body === null) {
      throw new UserError(
        'STREAM_RECORDING_ONLY',
        { source: source.kind, entryId: entry?.id ?? null },
        '该条目只有流式录制，无法以非流式方式回放',
      )
    }
    return {
      mode: 'json',
      status,
      headers: { ...baseHeaders, 'content-type': 'application/json; charset=utf-8' },
      events: [{ atMs: timing.totalMs, frame: '' }],
      body: JSON.stringify(body),
      timing,
      source: source.kind,
      entry,
    }
  }

  const events = adapter.prepareSseResponse(
    responseStream === undefined
      ? { body: responseBody, usage }
      : { stream: responseStream, usage },
  )
  const planned = scheduleEvents(events, timing, (event) => adapter.sseEventWeight(event))

  return {
    mode: 'sse',
    status,
    headers: {
      ...baseHeaders,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
    events: planned,
    timing,
    source: source.kind,
    entry,
  }
}
