import { UserError } from '@errors'
import type { SimulationSource } from '@modules/simulation'
import type { EmptyTaskResponse } from '@root/protocols'
import { requireProtocolAdapter } from '@root/protocols'
import { formatSseEvents, parseSseText } from '@shared/sse'
import type { ReplayEntry, SseEvent, TimingResolution, Usage } from '@shared/types'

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

export interface ReplayPlanPayload extends ReplayPlan {
  readonly protocol: string
  readonly streaming: boolean
  readonly model: string | null
  readonly inputUnits: number | null
  readonly outputUnits: number
  readonly usage: Usage | null
}

export type ReplayPlanSource =
  | {
      readonly kind: 'datasetRevision'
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

export interface ReplayPlanPayloadInput {
  readonly plan: ReplayPlan
  readonly protocol: string
  readonly streaming: boolean
  readonly model: string | null
  readonly usage: Usage | null
  readonly timing: TimingResolution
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

  // 没有可识别内容单元的流只能按事件顺序平均铺开，首帧仍落在延迟点。
  if (firstUnitIndex < 0) {
    return events.map((event, index) => ({
      elapsedMilliseconds: index === 0
        ? timing.latencyMilliseconds
        : timing.latencyMilliseconds + (index / (events.length - 1)) * timing.generationDurationMilliseconds,
      frame: formatSseEvents(event),
    }))
  }

  // 延迟指标的定义是首个内容单元到达时间。定义之前的元数据帧（例如
  // response.created / message_start）与首个内容单元一起落在延迟点，避免
  // “首包准点、首个内容单元迟到”。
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
      // 只有一个内容帧时，后续收尾帧仍撑满配置的生成阶段，
      // 保证客户端测得的总生成速度与设置一致。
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

export function buildReplayPlan(input: PlanInput): ReplayPlan {
  const { source, timing } = input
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
        source: source.kind,
      }
    }
    return {
      mode: 'json',
      status: source.response.status,
      headers: { ...source.response.headers },
      events: [{ elapsedMilliseconds: 0, frame: '' }],
      body: source.response.body,
      source: source.kind,
    }
  }

  const entry = source.kind === 'datasetRevision' ? source.entry : null
  const protocol = source.kind === 'datasetRevision' ? source.entry.protocol : source.protocol
  const adapter = requireProtocolAdapter(protocol)
  const status = source.kind === 'datasetRevision' ? source.entry.response.status : source.status
  const responseBody = source.kind === 'datasetRevision' ? source.entry.response.body : source.body
  const responseStream = source.kind === 'datasetRevision' ? source.entry.response.stream : source.stream
  const usage = source.kind === 'datasetRevision' ? source.entry.usage : source.usage
  const baseHeaders = filteredHeaders(
    source.kind === 'datasetRevision' ? source.entry.response.headers : undefined,
  )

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
      events: [{ elapsedMilliseconds: timing.totalDurationMilliseconds, frame: '' }],
      body: JSON.stringify(body),
      source: source.kind,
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
    source: source.kind,
  }
}

export function toReplayPlanPayload(input: ReplayPlanPayloadInput): ReplayPlanPayload {
  return {
    ...input.plan,
    headers: { ...input.plan.headers },
    events: input.plan.events.map((event) => ({ ...event })),
    protocol: input.protocol,
    streaming: input.streaming,
    model: input.model,
    inputUnits: input.usage?.inputUnits ?? null,
    outputUnits: input.timing.outputUnits,
    usage: input.usage,
  }
}
