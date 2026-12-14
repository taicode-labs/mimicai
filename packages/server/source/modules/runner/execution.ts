import { performance } from 'node:perf_hooks'

import { parseSseText } from '@helpers/sse'
import { round } from '@helpers/stats'
import type { ReplayEntry, Usage } from '@helpers/types'
import { estimateTokens, extractUsageDeep, mergeUsage } from '@helpers/usage'
import {
  BASELINE_HEADER,
  buildBaselineRequest,
  buildProtocolHeaders,
  buildTaskRequest,
} from '@root/protocols'
import type { Dispatcher } from 'undici'
import { request } from 'undici'

export interface RunnerTaskSnapshot {
  readonly id: string
  readonly name: string
  readonly gatewayId: string
  readonly gatewayName: string
  readonly gatewayBaseUrl: string
  readonly apiKey: string
  readonly protocol: string
  readonly protocolConfig: Record<string, unknown>
  readonly model: string
  readonly path: string
  readonly prompt: string | null
  readonly cassetteName: string | null
  readonly profileName: string | null
  readonly streaming: boolean
  readonly concurrency: number
  readonly totalRequests: number
  readonly warmupRequests: number
  readonly timeoutMs: number
  readonly expectedLatencyMs: number
  readonly expectedGenerationSpeed: number
  readonly baselineRequests: number
}

export interface ExecutedRequest {
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly method: 'POST'
  readonly path: string
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly baselineLatencyMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly totalMs: number
  readonly outputTokens: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly errorCode: string | null
  readonly details: Record<string, unknown>
}

interface RequestFailure {
  readonly code: string
  readonly name: string
  readonly message: string
}

function errorInfo(error: unknown, aborted: boolean): RequestFailure {
  if (aborted || (error instanceof Error && error.name === 'AbortError')) {
    return { code: 'ABORTED', name: 'AbortError', message: '请求已取消' }
  }
  if (error instanceof Error) {
    const name = error.name
    const code = name === 'HeadersTimeoutError'
      ? 'HEADERS_TIMEOUT'
      : name === 'BodyTimeoutError'
        ? 'BODY_TIMEOUT'
        : typeof (error as Error & { code?: unknown }).code === 'string'
          ? String((error as Error & { code?: unknown }).code)
          : 'REQUEST_FAILED'
    return { code, name, message: error.message.slice(0, 500) }
  }
  return { code: 'REQUEST_FAILED', name: 'Error', message: String(error).slice(0, 500) }
}

function bodyRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function serializeBody(body: unknown): string {
  return JSON.stringify(body)
}

function requestPath(entry: ReplayEntry | undefined, fallback: string): string {
  const candidate = entry?.request.path.trim()
  return candidate === undefined || candidate === '' ? fallback : candidate
}

function baseHeaders(
  task: RunnerTaskSnapshot,
  runId: string,
  accept: string,
): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    'user-agent': 'mimicai-benchmark/0.1',
    'x-mimicai-test-id': runId,
    'x-mimicai-protocol': task.protocol,
    ...(task.profileName === null ? {} : { 'x-mimicai-profile': task.profileName }),
    ...buildProtocolHeaders(task.protocol, {
      apiKey: task.apiKey,
      streaming: task.streaming,
      protocolConfig: task.protocolConfig,
    }),
  }
}

function payloadForTask(
  task: RunnerTaskSnapshot,
  entries: readonly ReplayEntry[],
  index: number,
): { path: string; body: Record<string, unknown>; entry: ReplayEntry | null } {
  const entry = entries.length === 0 ? null : entries[index % entries.length] ?? null
  const path = requestPath(entry ?? undefined, task.path)
  const payload = buildTaskRequest(task.protocol, {
    path,
    model: task.model,
    streaming: task.streaming,
    prompt: task.prompt,
    index,
    sourceBody: entry === null ? null : bodyRecord(entry.request.body),
    protocolConfig: task.protocolConfig,
  })
  return { ...payload, entry }
}

function usageOfResponse(streaming: boolean, text: string): {
  readonly usage: Usage | null
  readonly fallbackText: string
} {
  if (!streaming) {
    try {
      const payload = JSON.parse(text) as unknown
      return { usage: extractUsageDeep(payload), fallbackText: text }
    } catch {
      return { usage: null, fallbackText: text }
    }
  }

  let usage: Usage | null = null
  const textParts: string[] = []
  for (const event of parseSseText(text)) {
    if (event.data.trim() === '[DONE]') continue
    try {
      const payload = JSON.parse(event.data) as unknown
      usage = mergeUsage(usage, extractUsageDeep(payload))
      textParts.push(event.data)
    } catch {
      textParts.push(event.data)
    }
  }
  return { usage, fallbackText: textParts.join('\n') }
}

export function simulatedLatencyMs(input: {
  readonly streaming: boolean
  readonly expectedLatencyMs: number
  readonly expectedGenerationSpeed: number
  readonly outputTokens: number | null
}): number {
  if (input.streaming || input.outputTokens === null) return input.expectedLatencyMs
  return input.expectedLatencyMs
    + (input.outputTokens / Math.max(0.001, input.expectedGenerationSpeed)) * 1000
}

export async function executeFormalRequest(input: {
  readonly task: RunnerTaskSnapshot
  readonly entries: readonly ReplayEntry[]
  readonly runId: string
  readonly index: number
  readonly baselineLatencyMs: number | null
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
}): Promise<ExecutedRequest> {
  const { task, entries, runId, index, baselineLatencyMs, signal, dispatcher } = input
  const payload = payloadForTask(task, entries, index)
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const url = `${task.gatewayBaseUrl}${payload.path}`
  const headers = {
    ...baseHeaders(task, runId, task.streaming ? 'text/event-stream' : 'application/json'),
    ...(payload.entry === null ? {} : { 'x-mimicai-cassette': payload.entry.cassetteName }),
  }
  const startedTime = new Date()
  const started = performance.now()

  try {
    const response = await request(url, {
      method: 'POST',
      headers,
      body: serialized,
      headersTimeout: task.timeoutMs,
      bodyTimeout: task.timeoutMs,
      dispatcher,
      signal,
    })

    let firstChunkMs: number | null = null
    const chunks: Buffer[] = []
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (firstChunkMs === null && buffer.byteLength > 0) {
        firstChunkMs = Math.max(0, Math.round(performance.now() - started))
      }
      chunks.push(buffer)
    }
    const finishedTime = new Date()
    const totalMs = Math.max(0, Math.round(performance.now() - started))
    const raw = Buffer.concat(chunks)
    const responseBytes = raw.byteLength
    const text = raw.toString('utf8')
    const statusCode = response.statusCode
    const ok = statusCode >= 200 && statusCode < 300
    const latencyMs = task.streaming ? firstChunkMs ?? totalMs : totalMs
    const { usage, fallbackText } = ok
      ? usageOfResponse(task.streaming, text)
      : { usage: null, fallbackText: '' }
    const outputTokens = ok ? usage?.outputTokens ?? estimateTokens(fallbackText) : null
    const generationMs = task.streaming && latencyMs !== null ? Math.max(0, totalMs - latencyMs) : 0
    const generationSpeed = task.streaming && ok && outputTokens !== null && generationMs > 0
      ? round(outputTokens / (generationMs / 1000), 3)
      : null
    const throughputSpeed = ok && outputTokens !== null && totalMs > 0
      ? round(outputTokens / (totalMs / 1000), 3)
      : null
    const simulatedLatency = ok
      ? simulatedLatencyMs({
          streaming: task.streaming,
          expectedLatencyMs: task.expectedLatencyMs,
          expectedGenerationSpeed: task.expectedGenerationSpeed,
          outputTokens,
        })
      : task.expectedLatencyMs
    const gatewayLatencyMs = ok
      ? Math.max(0, Math.round(latencyMs - simulatedLatency - (baselineLatencyMs ?? 0)))
      : null

    return {
      startedTime,
      finishedTime,
      method: 'POST',
      path: payload.path,
      requestBytes,
      responseBytes,
      statusCode,
      ok,
      latencyMs,
      baselineLatencyMs,
      gatewayLatencyMs,
      totalMs,
      outputTokens,
      generationSpeed,
      throughputSpeed,
      errorCode: ok ? null : `HTTP_${statusCode}`,
      details: {
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        responseContentType: String(response.headers['content-type'] ?? ''),
        latencySource: task.streaming ? 'first_chunk' : 'response_complete',
        simulatedLatencyMs: Math.round(simulatedLatency),
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finishedTime = new Date()
    return {
      startedTime,
      finishedTime,
      method: 'POST',
      path: payload.path,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      ok: false,
      latencyMs: null,
      baselineLatencyMs,
      gatewayLatencyMs: null,
      totalMs: Math.max(0, Math.round(performance.now() - started)),
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: failure.code,
      details: {
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}

export async function executeBaselineRequest(input: {
  readonly task: RunnerTaskSnapshot
  readonly entries: readonly ReplayEntry[]
  readonly runId: string
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
}): Promise<ExecutedRequest> {
  const { task, entries, runId, signal, dispatcher } = input
  const formalPath = requestPath(entries[0], task.path)
  const payload = buildBaselineRequest(task.protocol, {
    path: formalPath,
    model: task.model,
    streaming: task.streaming,
  })
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const url = `${task.gatewayBaseUrl}${payload.path}`
  const headers = {
    ...baseHeaders(task, runId, task.streaming ? 'text/event-stream' : 'application/json'),
    [BASELINE_HEADER]: '1',
    'user-agent': 'mimicai-baseline/0.1',
  }
  const startedTime = new Date()
  const started = performance.now()

  try {
    const response = await request(url, {
      method: 'POST',
      headers,
      body: serialized,
      headersTimeout: task.timeoutMs,
      bodyTimeout: task.timeoutMs,
      dispatcher,
      signal,
    })
    let responseBytes = 0
    for await (const chunk of response.body) responseBytes += Buffer.byteLength(chunk)
    const finishedTime = new Date()
    const durationMs = Math.max(0, Math.round(performance.now() - started))
    const ok = response.statusCode >= 200 && response.statusCode < 300
    return {
      startedTime,
      finishedTime,
      method: 'POST',
      path: payload.path,
      requestBytes,
      responseBytes,
      statusCode: response.statusCode,
      ok,
      latencyMs: durationMs,
      baselineLatencyMs: null,
      gatewayLatencyMs: null,
      totalMs: durationMs,
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: ok ? null : `HTTP_${response.statusCode}`,
      details: {
        baselineHeader: BASELINE_HEADER,
        responseContentType: String(response.headers['content-type'] ?? ''),
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    return {
      startedTime,
      finishedTime: new Date(),
      method: 'POST',
      path: payload.path,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      ok: false,
      latencyMs: null,
      baselineLatencyMs: null,
      gatewayLatencyMs: null,
      totalMs: Math.max(0, Math.round(performance.now() - started)),
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: failure.code,
      details: {
        baselineHeader: BASELINE_HEADER,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}
