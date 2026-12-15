import { performance } from 'node:perf_hooks'

import { drainCompleteSseEvents, parseSseText } from '@helpers/sse'
import { round } from '@helpers/stats'
import type { ReplayEntry } from '@helpers/types'
import { estimateUnits } from '@helpers/usage'
import {
  BASELINE_HEADER,
  buildBaselineRequest,
  buildProtocolHeaders,
  buildTaskRequest,
  getProtocolAdapter,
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

interface BaselineValidation {
  readonly errorCode: string | null
  readonly issues: readonly string[]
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

function responseHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name.toLowerCase()) continue
    return Array.isArray(value) ? value.join(', ') : value ?? ''
  }
  return ''
}

function validateBaselineResponse(input: {
  readonly protocol: string
  readonly streaming: boolean
  readonly headers: Record<string, string | string[] | undefined>
  readonly text: string
}): BaselineValidation {
  const issues: string[] = []
  const expectedContentType = input.streaming ? 'text/event-stream' : 'application/json'
  const contentType = responseHeader(input.headers, 'content-type').toLowerCase()

  if (responseHeader(input.headers, BASELINE_HEADER).trim() !== '1') {
    issues.push('BASELINE_HEADER_INVALID')
  }
  if (!contentType.includes(expectedContentType)) {
    issues.push('BASELINE_CONTENT_TYPE_INVALID')
  }

  try {
    const observation = input.streaming
      ? parseProtocolResponse(input.protocol, {
          streaming: true,
          stream: parseSseText(input.text.trim()),
        })
      : parseProtocolResponse(input.protocol, {
          streaming: false,
          body: JSON.parse(input.text) as unknown,
        })
    if (observation.text.trim() !== 'ok') issues.push('BASELINE_BODY_INVALID')
  } catch {
    issues.push('BASELINE_BODY_INVALID')
  }

  return {
    errorCode: issues[0] ?? null,
    issues,
  }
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
  readonly outputUnits: number | null
}): number {
  if (input.streaming || input.outputUnits === null) return input.expectedLatencyMs
  return input.expectedLatencyMs
    + (input.outputUnits / Math.max(0.001, input.expectedGenerationSpeed)) * 1000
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
  const streamingAdapter = target.streaming ? getProtocolAdapter(target.protocol) : null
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
    let firstUnitMs: number | null = null
    let lastChunkMs: number | null = null
    let sseRemainder = ''
    const sseDecoder = target.streaming ? new TextDecoder() : null
    const chunks: Buffer[] = []
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (buffer.byteLength > 0) {
        const arrivedMs = Math.max(0, Math.round(performance.now() - started))
        firstChunkMs ??= arrivedMs
        lastChunkMs = arrivedMs

        if (sseDecoder !== null) {
          const decoded = sseDecoder.decode(buffer, { stream: true })
          const drained = drainCompleteSseEvents(sseRemainder + decoded)
          sseRemainder = drained.remainder
          if (
            firstUnitMs === null
            && streamingAdapter !== null
            && drained.events.some((event) => streamingAdapter.sseEventWeight(event) > 0)
          ) {
            firstUnitMs = arrivedMs
          }
        }
      }
      chunks.push(buffer)
    }
    const finishedTime = new Date()
    const totalMs = Math.max(0, Math.round(performance.now() - started))
    if (sseDecoder !== null) {
      const pending = sseRemainder + sseDecoder.decode()
      if (
        firstUnitMs === null
        && pending.trim() !== ''
        && streamingAdapter !== null
        && parseSseText(pending).some((event) => streamingAdapter.sseEventWeight(event) > 0)
      ) {
        firstUnitMs = lastChunkMs ?? totalMs
      }
    }
    const raw = Buffer.concat(chunks)
    const responseBytes = raw.byteLength
    const text = raw.toString('utf8')
    const statusCode = response.statusCode
    const ok = statusCode >= 200 && statusCode < 300
    const latencyMs = target.streaming ? firstUnitMs ?? firstChunkMs ?? totalMs : totalMs
    const latencySource = !target.streaming
      ? 'response_complete'
      : firstUnitMs !== null
        ? 'first_unit'
        : firstChunkMs !== null
          ? 'first_chunk'
          : 'response_complete'
    const { usage, fallbackText } = ok
      ? usageOfResponse(target.protocol, target.streaming, text)
      : { usage: null, fallbackText: '' }
    const requestText = inspectProtocolRequest(target.protocol, {
      path: payload.path,
      body: payload.body,
    }).text
    const inputUnits = ok ? usage?.inputUnits ?? estimateUnits(requestText) : null
    const outputUnits = ok ? usage?.outputUnits ?? estimateUnits(fallbackText) : null
    const generationMs = latencyMs !== null ? Math.max(0, totalMs - latencyMs) : 0
    const generationSpeed = target.streaming && ok && outputUnits !== null && generationMs > 0
      ? round(outputUnits / (generationMs / 1000), 3)
      : null
    const throughputSpeed = ok && inputUnits !== null && outputUnits !== null && generationMs > 0
      ? round((inputUnits + outputUnits) / (generationMs / 1000), 3)
      : null
    const simulatedLatency = ok
      ? simulatedLatencyMs({
          streaming: target.streaming,
          expectedLatencyMs: target.expectedLatencyMs,
          expectedGenerationSpeed: target.expectedGenerationSpeed,
          outputUnits,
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
      inputUnits,
      outputUnits,
      generationSpeed,
      throughputSpeed,
      errorCode: ok ? null : `HTTP_${statusCode}`,
      details: {
        executionId,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        responseContentType: String(response.headers['content-type'] ?? ''),
        latencySource,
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
      inputUnits: null,
      outputUnits: null,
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
    const chunks: Buffer[] = []
    for await (const chunk of response.body) chunks.push(Buffer.from(chunk))
    const finishedTime = new Date()
    const durationMs = Math.max(0, Math.round(performance.now() - started))
    const raw = Buffer.concat(chunks)
    const responseBytes = raw.byteLength
    const text = raw.toString('utf8')
    const statusOk = response.statusCode >= 200 && response.statusCode < 300
    const validation = statusOk
      ? validateBaselineResponse({
          protocol: target.protocol,
          streaming: target.streaming,
          headers: response.headers,
          text,
        })
      : { errorCode: null, issues: [] }
    const ok = statusOk && validation.errorCode === null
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
      inputUnits: null,
      outputUnits: null,
      generationSpeed: null,
      throughputSpeed: null,
      errorCode: statusOk ? validation.errorCode : `HTTP_${response.statusCode}`,
      details: {
        executionId,
        baselineHeader: BASELINE_HEADER,
        responseContentType: String(response.headers['content-type'] ?? ''),
        baselineResponseHeader: responseHeader(response.headers, BASELINE_HEADER),
        baselineValidationIssues: validation.issues,
        baselineResponsePreview: text.slice(0, 200),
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
      inputUnits: null,
      outputUnits: null,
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
