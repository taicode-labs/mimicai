import { performance } from 'node:perf_hooks'

import { parseSseText } from '@helpers/sse'
import { round } from '@helpers/stats'
import type { ReplayEntry } from '@helpers/types'
import { estimateTokens } from '@helpers/usage'
import {
  BASELINE_HEADER,
  buildBaselineRequest,
  buildProtocolHeaders,
  buildTaskRequest,
  inspectProtocolRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_GENERATION_SPEED_JITTER_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_LATENCY_JITTER_HEADER,
  MIMICAI_SYNTHETIC_HEADER,
  parseProtocolResponse,
} from '@root/protocols'
import type { Dispatcher } from 'undici'
import { request } from 'undici'

import type { ExecutedRequest, ExecutionTarget } from './types'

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

function baseHeaders(
  target: ExecutionTarget,
  executionId: string,
  accept: string,
): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    'user-agent': 'mimicai-executor/0.1',
    'x-mimicai-execution-id': executionId,
    'x-mimicai-protocol': target.protocol,
    ...buildProtocolHeaders(target.protocol, {
      apiKey: target.apiKey,
      streaming: target.streaming,
    }),
  }
}

function payloadForTarget(
  target: ExecutionTarget,
  entries: readonly ReplayEntry[],
  index: number,
): { path: string; body: Record<string, unknown>; entry: ReplayEntry | null } {
  const entry = entries.length === 0 ? null : entries[index % entries.length] ?? null
  const payload = buildTaskRequest(target.protocol, {
    model: target.model,
    streaming: target.streaming,
    prompt: target.prompt,
    index,
    sourceBody: entry === null ? null : bodyRecord(entry.request.body),
    recordedPath: entry?.request.path ?? null,
  })
  return { ...payload, entry }
}

function usageOfResponse(protocol: string, streaming: boolean, text: string): {
  readonly usage: ReturnType<typeof parseProtocolResponse>['usage']
  readonly fallbackText: string
} {
  const stream = streaming ? parseSseText(text) : undefined
  let body: unknown
  if (!streaming) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = undefined
    }
  }
  const observation = parseProtocolResponse(protocol, {
    streaming,
    ...(body === undefined ? {} : { body }),
    ...(stream === undefined ? {} : { stream }),
  })
  return {
    usage: observation.usage,
    fallbackText: observation.text || text,
  }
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
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly index: number
  readonly baselineLatencyMs: number | null
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
}): Promise<ExecutedRequest> {
  const { target, entries, executionId, index, baselineLatencyMs, signal, dispatcher } = input
  const payload = payloadForTarget(target, entries, index)
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const url = `${target.gatewayBaseUrl}${payload.path}`
  const headers = {
    ...baseHeaders(target, executionId, target.streaming ? 'text/event-stream' : 'application/json'),
    [MIMICAI_LATENCY_HEADER]: String(target.expectedLatencyMs),
    [MIMICAI_LATENCY_JITTER_HEADER]: String(target.expectedLatencyJitter),
    [MIMICAI_GENERATION_SPEED_HEADER]: String(target.expectedGenerationSpeed),
    [MIMICAI_GENERATION_SPEED_JITTER_HEADER]: String(target.expectedGenerationSpeedJitter),
    ...(payload.entry === null
      ? { [MIMICAI_SYNTHETIC_HEADER]: '1' }
      : { 'x-mimicai-cassette': payload.entry.cassetteName }),
  }
  const startedTime = new Date()
  const started = performance.now()

  try {
    const response = await request(url, {
      method: 'POST',
      headers,
      body: serialized,
      headersTimeout: target.timeoutMs,
      bodyTimeout: target.timeoutMs,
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
    const latencyMs = target.streaming ? firstChunkMs ?? totalMs : totalMs
    const { usage, fallbackText } = ok
      ? usageOfResponse(target.protocol, target.streaming, text)
      : { usage: null, fallbackText: '' }
    const requestText = inspectProtocolRequest(target.protocol, {
      path: payload.path,
      body: payload.body,
    }).text
    const inputTokens = ok ? usage?.inputTokens ?? estimateTokens(requestText) : null
    const outputTokens = ok ? usage?.outputTokens ?? estimateTokens(fallbackText) : null
    const generationMs = latencyMs !== null ? Math.max(0, totalMs - latencyMs) : 0
    const generationSpeed = target.streaming && ok && outputTokens !== null && generationMs > 0
      ? round(outputTokens / (generationMs / 1000), 3)
      : null
    const throughputSpeed = ok && inputTokens !== null && outputTokens !== null && generationMs > 0
      ? round((inputTokens + outputTokens) / (generationMs / 1000), 3)
      : null
    const simulatedLatency = ok
      ? simulatedLatencyMs({
          streaming: target.streaming,
          expectedLatencyMs: target.expectedLatencyMs,
          expectedGenerationSpeed: target.expectedGenerationSpeed,
          outputTokens,
        })
      : target.expectedLatencyMs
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
      inputTokens,
      outputTokens,
      generationSpeed,
      throughputSpeed,
      errorCode: ok ? null : `HTTP_${statusCode}`,
      details: {
        executionId,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        responseContentType: String(response.headers['content-type'] ?? ''),
        latencySource: target.streaming ? 'first_chunk' : 'response_complete',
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
      inputTokens: null,
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: failure.code,
      details: {
        executionId,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}

export async function executeBaselineRequest(input: {
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
}): Promise<ExecutedRequest> {
  const { target, entries, executionId, signal, dispatcher } = input
  const payload = buildBaselineRequest(target.protocol, {
    model: target.model,
    streaming: target.streaming,
    recordedPath: entries[0]?.request.path ?? null,
  })
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const url = `${target.gatewayBaseUrl}${payload.path}`
  const headers = {
    ...baseHeaders(target, executionId, target.streaming ? 'text/event-stream' : 'application/json'),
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
      headersTimeout: target.timeoutMs,
      bodyTimeout: target.timeoutMs,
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
      inputTokens: null,
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: ok ? null : `HTTP_${response.statusCode}`,
      details: {
        executionId,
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
      inputTokens: null,
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: failure.code,
      details: {
        executionId,
        baselineHeader: BASELINE_HEADER,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}
