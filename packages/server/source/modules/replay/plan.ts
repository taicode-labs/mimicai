import type { SimulationSource } from '@modules/simulation'
import type { EmptyTaskResponse } from '@root/protocols'
import { requireProtocolAdapter } from '@root/protocols'
import { formatSseEvents, parseSseText } from '@shared/sse'
import type { SseEvent, TimingResolution, Usage } from '@shared/types'

export interface PlannedEvent {
  readonly elapsedMilliseconds: number
  readonly frame: string
}

export interface ReplayPlan {
  readonly mode: 'sse' | 'json'
  readonly status: number
  readonly headers: Record<string, string>
  readonly events: readonly PlannedEvent[]
  readonly body?: string
  readonly source: SimulationSource
}

export interface ReplaySampleResponse {
  readonly responseSampleId: string
  readonly protocol: string
  readonly status: number
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
  readonly usage: Usage | null
}

export type ReplayPlanPayload =
  | {
      readonly kind: 'generated'
    }
  | {
      readonly kind: 'sample'
      readonly sample: ReplaySampleResponse
    }
  | {
      readonly kind: 'emptyTask'
    }

export type ReplayPlanSource =
  | {
      readonly kind: 'generated'
      readonly protocol: string
      readonly status: number
      readonly body?: unknown
      readonly stream?: readonly SseEvent[]
      readonly usage: Usage
    }
  | {
      readonly kind: 'sample'
      readonly sample: ReplaySampleResponse
    }
  | {
      readonly kind: 'emptyTask'
      readonly protocol: string
      readonly streaming: boolean
      readonly response: EmptyTaskResponse
    }

export interface PlanInput {
  source: ReplayPlanSource
  stream: boolean
  timing: TimingResolution
}

interface BuildPlannedResponseOptions {
  readonly protocol: string
  readonly status: number
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
  readonly usage: Usage | null
  readonly source: SimulationSource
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
 * 按内容单元权重把 SSE 事件铺到 [延迟, 延迟 + 生成阶段] 上。
 *
 * 权重只用于分配时间，不会改变最终发送的 usage；固定生成速度的含义是
 * 「生成阶段时长 = outputUnits / generationSpeed」。首个内容单元落在延迟点，
 * 其后的分片按剩余权重铺开，收尾帧落在生成阶段结束点。
 */
export function scheduleEvents(events: readonly SseEvent[], timing: TimingResolution, weightOf: (event: SseEvent) => number): PlannedEvent[] {
  if (events.length === 0) return []

  const weights = events.map(weightOf)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const firstUnitIndex = weights.findIndex((weight) => weight > 0)

  if (firstUnitIndex < 0) {
    return events.map((event, index) => ({
      elapsedMilliseconds: index === 0
        ? timing.latencyMilliseconds
        : timing.latencyMilliseconds + (index / (events.length - 1)) * timing.generationDurationMilliseconds,
      frame: formatSseEvents(event),
    }))
  }

  const firstUnitWeight = weights[firstUnitIndex] ?? 0
  const remainingWeight = Math.max(0, totalWeight - firstUnitWeight)
  let cumulative = 0
  let lastMilliseconds = timing.latencyMilliseconds

  return events.map((event, index) => {
    cumulative += weights[index] ?? 0
    let elapsedMilliseconds: number
    if (index <= firstUnitIndex) {
      elapsedMilliseconds = timing.latencyMilliseconds
    } else if (remainingWeight <= 0) {
      elapsedMilliseconds = timing.latencyMilliseconds + timing.generationDurationMilliseconds
    } else {
      const ratio = Math.min(1, Math.max(0, (cumulative - firstUnitWeight) / remainingWeight))
      elapsedMilliseconds = timing.latencyMilliseconds + ratio * timing.generationDurationMilliseconds
    }
    elapsedMilliseconds = Math.max(lastMilliseconds, elapsedMilliseconds)
    lastMilliseconds = elapsedMilliseconds
    return { elapsedMilliseconds, frame: formatSseEvents(event) }
  })
}

function buildPlannedResponse(input: PlanInput, options: BuildPlannedResponseOptions): ReplayPlan {
  const adapter = requireProtocolAdapter(options.protocol)
  const baseHeaders = filteredHeaders(options.headers)

  if (!input.stream) {
    const body = options.body
      ?? (options.stream === undefined ? undefined : adapter.collapseStream(options.stream))
    if (body === undefined || body === null) {
      throw new Error('该响应样本只有流式内容，无法以非流式方式回放')
    }
    return {
      mode: 'json',
      status: options.status,
      headers: { ...baseHeaders, 'content-type': 'application/json; charset=utf-8' },
      events: [{ elapsedMilliseconds: input.timing.totalDurationMilliseconds, frame: '' }],
      body: JSON.stringify(body),
      source: options.source,
    }
  }

  const events = adapter.prepareSseResponse(
    options.stream === undefined
      ? { body: options.body, usage: options.usage }
      : { stream: options.stream, usage: options.usage },
  )
  const planned = scheduleEvents(
    events,
    input.timing,
    (event) => adapter.sseEventWeight(event),
  )

  return {
    mode: 'sse',
    status: options.status,
    headers: {
      ...baseHeaders,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
    events: planned,
    source: options.source,
  }
}

export function buildReplayPlan(input: PlanInput): ReplayPlan {
  const { source } = input
  if (source.kind === 'emptyTask') {
    if (source.streaming) {
      return {
        mode: 'sse',
        status: source.response.status,
        headers: { ...source.response.headers },
        events: parseSseText(source.response.body).map((event) => ({
          elapsedMilliseconds: 0,
          frame: formatSseEvents(event),
        })),
        source: 'emptyTask',
      }
    }
    return {
      mode: 'json',
      status: source.response.status,
      headers: { ...source.response.headers },
      events: [{ elapsedMilliseconds: 0, frame: '' }],
      body: source.response.body,
      source: 'emptyTask',
    }
  }

  if (source.kind === 'sample') {
    return buildPlannedResponse(input, {
      protocol: source.sample.protocol,
      status: source.sample.status,
      ...(source.sample.headers === undefined ? {} : { headers: source.sample.headers }),
      ...(source.sample.body === undefined ? {} : { body: source.sample.body }),
      ...(source.sample.stream === undefined ? {} : { stream: source.sample.stream }),
      usage: source.sample.usage,
      source: 'sample',
    })
  }

  return buildPlannedResponse(input, {
    protocol: source.protocol,
    status: source.status,
    ...(source.body === undefined ? {} : { body: source.body }),
    ...(source.stream === undefined ? {} : { stream: source.stream }),
    usage: source.usage,
    source: 'generated',
  })
}
