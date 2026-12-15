import { randomUUID } from 'node:crypto'

import { drainCompleteSseEvents, parseSseText } from '@helpers/sse'
import type { ReplayEntry } from '@helpers/types'
import { estimateUnits } from '@helpers/usage'
import {
  createSystemMonotonicClock,
  elapsedMonotonic,
  epochMillisecondsToDate,
  type MeasurementIssue,
  type MonotonicClock,
} from '@modules/measurement'
import { digestJson, verifySimulationPlan } from '@modules/simulation'
import {
  BASELINE_HEADER,
  buildProtocolHeaders,
  buildTaskRequest,
  correlateProtocolPlanRequest,
  getProtocolAdapter,
  inspectProtocolRequest,
  MIMICAI_SYNTHETIC_HEADER,
  parseProtocolResponse,
} from '@root/protocols'
import type { Dispatcher } from 'undici'
import { request } from 'undici'

import {
  createExecutedObservationContext,
  observationContextDigest,
} from './context'
import type {
  ExecutedObservationContext,
  ExecutedRequest,
  ExecutedSimulationPlan,
  ExecutionPlanRequester,
  ExecutionTarget,
  ObservationContext,
} from './types'

const processClock = createSystemMonotonicClock()

interface RequestFailure {
  readonly code: string
  readonly name: string
  readonly message: string
}

interface BaselineValidation {
  readonly errorCode: string | null
  readonly issues: readonly string[]
}

interface BaselineValidationInput {
  readonly protocol: string
  readonly streaming: boolean
  readonly headers: Record<string, string | string[] | undefined>
  readonly text: string
}

interface EmptyRequestResultInput {
  readonly requestId: string
  readonly context: ExecutedObservationContext
  readonly contextDigest: string
  readonly requestShapeDigest: string
  readonly requestDigest: string
  readonly target: ExecutionTarget
  readonly path: string
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly requestBytes: number
  readonly issue?: MeasurementIssue
  readonly errorCode: string
  readonly details: Record<string, unknown>
}

interface ExecuteFormalRequestInput {
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly index: number
  readonly requestKey: string
  readonly context: ObservationContext
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
  readonly planRequester: ExecutionPlanRequester
  readonly clock?: MonotonicClock
}

interface ExecuteBaselineRequestInput {
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly requestIndex: number
  readonly sampleIndex: number
  readonly sampleCount: number
  readonly context: ObservationContext
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
  readonly clock?: MonotonicClock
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

function responseHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name.toLowerCase()) continue
    return Array.isArray(value) ? value.join(', ') : value ?? ''
  }
  return ''
}

function validateBaselineResponse(input: BaselineValidationInput): BaselineValidation {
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

function baseHeaders(target: ExecutionTarget, executionId: string, accept: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    'user-agent': 'mimicai-executor/0.2',
    'x-mimicai-execution-id': executionId,
    'x-mimicai-protocol': target.protocol,
    ...buildProtocolHeaders(target.protocol, {
      apiKey: target.apiKey,
      streaming: target.streaming,
    }),
  }
}

function payloadForTarget(target: ExecutionTarget, entries: readonly ReplayEntry[], index: number): { path: string; body: Record<string, unknown>; entry: ReplayEntry | null } {
  const entry = entries.length === 0 ? null : entries[index % entries.length] ?? null
  const payload = buildTaskRequest(target.protocol, {
    model: target.model,
    streaming: target.streaming,
    prompt: target.prompt,
    sourceBody: entry === null ? null : bodyRecord(entry.request.body),
    recordedPath: entry?.request.path ?? null,
  })
  return { ...payload, entry }
}

function usageOfResponse(protocol: string, streaming: boolean, text: string): {
  readonly usage: ReturnType<typeof parseProtocolResponse>['usage']
  readonly fallbackText: string
} {
  try {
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
  } catch {
    return { usage: null, fallbackText: text }
  }
}

function planSpecDigest(target: ExecutionTarget): string {
  return digestJson({
    gatewayId: target.gatewayId,
    protocol: target.protocol,
    model: target.model,
    streaming: target.streaming,
    timeoutMs: target.timeoutMs,
    timing: target.timing,
    cassetteId: target.cassetteId,
    prompt: target.prompt,
  })
}

function planIssue(code: string, message: string): MeasurementIssue {
  return { code, severity: 'error', message }
}

function emptyRequestResult(input: EmptyRequestResultInput): ExecutedRequest {
  return {
    requestId: input.requestId,
    context: input.context,
    contextDigest: input.contextDigest,
    requestShapeDigest: input.requestShapeDigest,
    requestDigest: input.requestDigest,
    startedTime: input.startedTime,
    finishedTime: input.finishedTime,
    method: 'POST',
    path: input.path,
    protocol: input.target.protocol,
    model: input.target.model,
    streaming: input.target.streaming,
    requestBytes: input.requestBytes,
    responseBytes: 0,
    statusCode: null,
    ok: false,
    latencyMs: null,
    latencySource: 'not_observed',
    totalDurationMs: 0,
    firstByteMs: null,
    firstContentMs: null,
    lastChunkMs: null,
    inputUnits: null,
    outputUnits: null,
    generationDurationMs: null,
    generationSpeed: null,
    throughputSpeed: null,
    plan: null,
    issues: input.issue === undefined ? [] : [input.issue],
    errorCode: input.errorCode,
    details: input.details,
  }
}

export async function executeFormalRequest(input: ExecuteFormalRequestInput): Promise<ExecutedRequest> {
  const {
    target,
    entries,
    executionId,
    index,
    requestKey,
    context,
    signal,
    dispatcher,
    planRequester,
  } = input
  const clock = input.clock ?? processClock
  const streamingAdapter = target.streaming ? getProtocolAdapter(target.protocol) : null
  const payload = payloadForTarget(target, entries, index)
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const requestShapeDigest = digestJson(payload.body)
  const requestDigest = digestJson(payload.body)
  const preparedContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: payload.path,
    streaming: target.streaming,
    requestShapeDigest,
    requestDigest,
  })
  const preparedContextDigest = observationContextDigest(preparedContext)
  const planId = randomUUID()
  const preparedHeaders = {
    ...baseHeaders(target, executionId, target.streaming ? 'text/event-stream' : 'application/json'),
    ...(payload.entry === null
      ? { [MIMICAI_SYNTHETIC_HEADER]: '1' }
      : {
          'x-mimicai-cassette': payload.entry.cassetteName,
          'x-mimicai-dataset-revision': payload.entry.cassetteId,
        }),
  }
  const correlated = correlateProtocolPlanRequest(target.protocol, {
    path: payload.path,
    body: payload.body,
    headers: preparedHeaders,
  }, planId)
  const actualBody = serializeBody(correlated.body)
  const actualRequestDigest = digestJson(correlated.body)
  const actualContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: correlated.path,
    streaming: target.streaming,
    requestShapeDigest,
    requestDigest: actualRequestDigest,
  })
  const actualContextDigest = observationContextDigest(actualContext)

  let prepared: Awaited<ReturnType<ExecutionPlanRequester>>
  try {
    prepared = await planRequester({
      planId,
      specDigest: planSpecDigest(target),
      seed: `${executionId}:${requestKey}`,
      method: 'POST',
      path: correlated.path,
      body: correlated.body,
      headers: correlated.headers,
      query: {},
      timing: target.timing,
      ttlMs: target.timeoutMs + 30_000,
    })
  } catch (error) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMs)
    return emptyRequestResult({
      requestId: planId,
      context: preparedContext,
      contextDigest: preparedContextDigest,
      requestShapeDigest,
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes,
      issue: planIssue('PLAN_PREPARE_FAILED', '模拟计划申请失败，正式请求未发送'),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestShapeDigest,
        requestDigest,
        planPrepareErrorCode: 'PLAN_PREPARE_EXCEPTION',
        planPrepareErrorMessage: errorInfo(error, signal.aborted).message,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
      },
    })
  }

  if (!prepared.ok) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMs)
    return emptyRequestResult({
      requestId: planId,
      context: preparedContext,
      contextDigest: preparedContextDigest,
      requestShapeDigest,
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes,
      issue: planIssue(
        'PLAN_PREPARE_FAILED',
        `模拟计划申请失败：${prepared.code}`,
      ),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestShapeDigest,
        requestDigest,
        planPrepareErrorCode: prepared.code,
        planPrepareErrorMessage: prepared.message,
        planPrepareStatus: prepared.status,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
      },
    })
  }
  if (prepared.plan.id !== planId || !verifySimulationPlan(prepared.plan)) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMs)
    return emptyRequestResult({
      requestId: planId,
      context: preparedContext,
      contextDigest: preparedContextDigest,
      requestShapeDigest,
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes,
      issue: planIssue('PLAN_INTEGRITY_INVALID', '模拟计划完整性校验失败，正式请求未发送'),
      errorCode: 'PLAN_INTEGRITY_INVALID',
      details: {
        executionId,
        planId,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestShapeDigest,
        requestDigest,
        planPrepareErrorCode: 'PLAN_INTEGRITY_INVALID',
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
      },
    })
  }

  const url = `${target.gatewayBaseUrl}${correlated.path}`
  const started = clock.now()
  const startedTime = epochMillisecondsToDate(started.epochMs)
  const issues: MeasurementIssue[] = []
  let clockRegressed = false
  const elapsedAt = (instant: ReturnType<MonotonicClock['now']>): number => {
    const duration = elapsedMonotonic(started, instant)
    if (duration.regressed && !clockRegressed) {
      clockRegressed = true
      issues.push({
        code: 'CLOCK_REGRESSED',
        severity: 'error',
        message: '执行器单调时钟出现逆序读数',
      })
    }
    return duration.durationMs
  }
  let associationValid = false
  let responseHeadersMs: number | null = null

  try {
    const response = await request(url, {
      method: 'POST',
      headers: correlated.headers,
      body: actualBody,
      headersTimeout: target.timeoutMs,
      bodyTimeout: target.timeoutMs,
      dispatcher,
      signal,
    })
    responseHeadersMs = elapsedAt(clock.now())
    const plannedHeader = responseHeader(response.headers, 'x-mimicai-planned').trim()
    const responsePlanId = responseHeader(response.headers, 'x-mimicai-plan-id').trim()
    if (plannedHeader !== '1') {
      issues.push(planIssue(
        'PLAN_RESPONSE_NOT_CALIBRATED',
        '模拟数据面未确认响应按不可变计划执行',
      ))
    }
    if (responsePlanId !== planId) {
      issues.push(planIssue(
        'PLAN_RESPONSE_ID_MISMATCH',
        '模拟数据面返回的计划标识与请求不一致',
      ))
    }
    associationValid = plannedHeader === '1' && responsePlanId === planId

    let firstByteMs: number | null = null
    let firstContentMs: number | null = null
    let lastChunkMs: number | null = null
    let chunkCount = 0
    let sseRemainder = ''
    const sseDecoder = target.streaming ? new TextDecoder() : null
    const chunks: Buffer[] = []
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (buffer.byteLength > 0) {
        const arrivedMs = elapsedAt(clock.now())
        firstByteMs ??= arrivedMs
        lastChunkMs = arrivedMs
        chunkCount += 1

        if (sseDecoder !== null) {
          const decoded = sseDecoder.decode(buffer, { stream: true })
          const drained = drainCompleteSseEvents(sseRemainder + decoded)
          sseRemainder = drained.remainder
          if (
            firstContentMs === null
            && streamingAdapter !== null
            && drained.events.some((event) => streamingAdapter.sseEventWeight(event) > 0)
          ) {
            firstContentMs = arrivedMs
          }
        }
      }
      chunks.push(buffer)
    }
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMs)
    const totalDurationMs = elapsedAt(finished)
    if (sseDecoder !== null) {
      const pending = sseRemainder + sseDecoder.decode()
      if (
        firstContentMs === null
        && pending.trim() !== ''
        && streamingAdapter !== null
        && parseSseText(pending).some((event) => streamingAdapter.sseEventWeight(event) > 0)
      ) {
        firstContentMs = lastChunkMs ?? totalDurationMs
      }
    }

    const raw = Buffer.concat(chunks)
    const responseBytes = raw.byteLength
    const text = raw.toString('utf8')
    const statusCode = response.statusCode
    const ok = statusCode >= 200 && statusCode < 300
    let latencyMs: number
    let latencySource: ExecutedRequest['latencySource']
    if (!target.streaming) {
      latencyMs = totalDurationMs
      latencySource = 'response_complete'
    } else if (firstContentMs !== null) {
      latencyMs = firstContentMs
      latencySource = 'first_content'
    } else if (firstByteMs !== null) {
      latencyMs = firstByteMs
      latencySource = 'first_chunk'
      issues.push({
        code: 'STREAM_CONTENT_LATENCY_FALLBACK',
        severity: 'warning',
        message: '流式响应未观察到有效内容事件，延迟回退为首个数据分片',
      })
    } else {
      latencyMs = totalDurationMs
      latencySource = 'response_complete'
      issues.push({
        code: 'STREAM_CONTENT_LATENCY_FALLBACK',
        severity: 'warning',
        message: '流式响应未观察到数据分片，延迟回退为完整响应时间',
      })
    }

    const { usage, fallbackText } = ok
      ? usageOfResponse(target.protocol, target.streaming, text)
      : { usage: null, fallbackText: '' }
    const requestText = inspectProtocolRequest(target.protocol, {
      path: correlated.path,
      body: correlated.body,
    }).text
    const inputUnits = ok ? usage?.inputUnits ?? estimateUnits(requestText) : null
    const outputUnits = ok ? usage?.outputUnits ?? estimateUnits(fallbackText) : null
    let generationDurationMs: number | null = null
    if (target.streaming) {
      const duration = totalDurationMs - latencyMs
      if (duration >= 0) {
        generationDurationMs = duration
      } else {
        issues.push({
          code: 'DURATION_INCONSISTENT',
          severity: 'error',
          message: '响应总时长小于已观测延迟',
        })
      }
    }
    const generationSpeed = ok
      && generationDurationMs !== null
      && generationDurationMs > 0
      && outputUnits !== null
      ? outputUnits / (generationDurationMs / 1000)
      : null
    const throughputSpeed = ok
      && generationDurationMs !== null
      && generationDurationMs > 0
      && inputUnits !== null
      && outputUnits !== null
      ? (inputUnits + outputUnits) / (generationDurationMs / 1000)
      : null
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresAtMs: prepared.plan.expiresAtMs,
      associationValid,
      immutablePlan: prepared.plan,
    }
    const plannedLatencyMs = plan.streaming
      ? plan.timing.latencyMs
      : plan.timing.totalDurationMs

    return {
      requestId: planId,
      context: actualContext,
      contextDigest: actualContextDigest,
      requestShapeDigest,
      requestDigest: actualRequestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: correlated.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes,
      statusCode,
      ok,
      latencyMs,
      latencySource,
      totalDurationMs,
      firstByteMs,
      firstContentMs,
      lastChunkMs,
      inputUnits,
      outputUnits,
      generationDurationMs,
      generationSpeed,
      throughputSpeed,
      plan,
      issues,
      errorCode: ok ? null : `HTTP_${statusCode}`,
      details: {
        executionId,
        planId: plan.id,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestShapeDigest,
        requestDigest: actualRequestDigest,
        planProtocol: plan.protocol,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        plannedLatencyMs,
        plannedTimingMs: plan.timing,
        responseHeadersMs,
        firstByteMs,
        firstContentMs,
        lastChunkMs,
        chunkCount,
        latencySource,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        responseContentType: String(response.headers['content-type'] ?? ''),
        planResponseHeader: plannedHeader,
        planResponseId: responsePlanId || null,
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMs)
    const totalDurationMs = elapsedAt(finished)
    if (!associationValid) {
      issues.push(planIssue(
        'PLAN_RESPONSE_NOT_OBSERVED',
        '正式请求未收到可验证的计划执行确认',
      ))
    }
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresAtMs: prepared.plan.expiresAtMs,
      associationValid,
      immutablePlan: prepared.plan,
    }
    return {
      requestId: planId,
      context: actualContext,
      contextDigest: actualContextDigest,
      requestShapeDigest,
      requestDigest: actualRequestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: correlated.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      ok: false,
      latencyMs: null,
      latencySource: 'not_observed',
      totalDurationMs,
      firstByteMs: null,
      firstContentMs: null,
      lastChunkMs: null,
      inputUnits: null,
      outputUnits: null,
      generationDurationMs: null,
      generationSpeed: null,
      throughputSpeed: null,
      plan,
      issues,
      errorCode: failure.code,
      details: {
        executionId,
        planId: plan.id,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestShapeDigest,
        requestDigest: actualRequestDigest,
        planProtocol: plan.protocol,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        plannedLatencyMs: plan.streaming
          ? plan.timing.latencyMs
          : plan.timing.totalDurationMs,
        plannedTimingMs: plan.timing,
        responseHeadersMs,
        cassetteName: payload.entry?.cassetteName ?? null,
        cassetteEntryId: payload.entry?.id ?? null,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}

export async function executeBaselineRequest(input: ExecuteBaselineRequestInput): Promise<ExecutedRequest> {
  const {
    target,
    entries,
    executionId,
    requestIndex,
    sampleIndex,
    sampleCount,
    context,
    signal,
    dispatcher,
  } = input
  const clock = input.clock ?? processClock
  const payload = payloadForTarget(target, entries, requestIndex)
  const serialized = serializeBody(payload.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const requestShapeDigest = digestJson(payload.body)
  const requestDigest = digestJson(payload.body)
  const executedContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: payload.path,
    streaming: target.streaming,
    requestShapeDigest,
    requestDigest,
  })
  const contextDigest = observationContextDigest(executedContext)
  const url = `${target.gatewayBaseUrl}${payload.path}`
  const headers = {
    ...baseHeaders(target, executionId, target.streaming ? 'text/event-stream' : 'application/json'),
    [BASELINE_HEADER]: '1',
    'user-agent': 'mimicai-baseline/0.2',
  }
  const started = clock.now()
  const startedTime = epochMillisecondsToDate(started.epochMs)
  const requestId = randomUUID()
  const startedRecorded = started
  const issues: MeasurementIssue[] = []
  let clockRegressed = false
  const elapsedAt = (instant: ReturnType<MonotonicClock['now']>): number => {
    const duration = elapsedMonotonic(startedRecorded, instant)
    if (duration.regressed && !clockRegressed) {
      clockRegressed = true
      issues.push({
        code: 'CLOCK_REGRESSED',
        severity: 'error',
        message: '基础探测的单调时钟出现逆序读数',
      })
    }
    return duration.durationMs
  }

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
    let firstByteMs: number | null = null
    let lastChunkMs: number | null = null
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (buffer.byteLength > 0) {
        const arrivedMs = elapsedAt(clock.now())
        firstByteMs ??= arrivedMs
        lastChunkMs = arrivedMs
      }
      chunks.push(buffer)
    }
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMs)
    const durationMs = elapsedAt(finished)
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
    const clockFailure = issues.find((issue) => issue.severity === 'error')
    const ok = statusOk && validation.errorCode === null && clockFailure === undefined
    const resultErrorCode = statusOk
      ? validation.errorCode ?? clockFailure?.code ?? null
      : `HTTP_${response.statusCode}`
    return {
      requestId,
      context: executedContext,
      contextDigest,
      requestShapeDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: payload.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes,
      statusCode: response.statusCode,
      ok,
      latencyMs: durationMs,
      latencySource: 'response_complete',
      totalDurationMs: durationMs,
      firstByteMs,
      firstContentMs: null,
      lastChunkMs,
      inputUnits: null,
      outputUnits: null,
      generationDurationMs: null,
      generationSpeed: null,
      throughputSpeed: null,
      plan: null,
      issues: [
        ...issues,
        ...validation.issues.map((code) => ({
          code,
          severity: 'error' as const,
        })),
      ],
      errorCode: resultErrorCode,
      details: {
        executionId,
        observationContext: executedContext,
        contextDigest,
        requestShapeDigest,
        requestDigest,
        baselineSampleIndex: sampleIndex,
        baselineSampleCount: sampleCount,
        baselineRequestIndex: requestIndex,
        baselineHeader: BASELINE_HEADER,
        responseContentType: String(response.headers['content-type'] ?? ''),
        baselineResponseHeader: responseHeader(response.headers, BASELINE_HEADER),
        baselineValidationIssues: validation.issues,
        baselineResponsePreview: text.slice(0, 200),
        firstByteMs,
        lastChunkMs,
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMs)
    const durationMs = elapsedAt(finished)
    return {
      requestId,
      context: executedContext,
      contextDigest,
      requestShapeDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: payload.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      ok: false,
      latencyMs: null,
      latencySource: 'not_observed',
      totalDurationMs: durationMs,
      firstByteMs: null,
      firstContentMs: null,
      lastChunkMs: null,
      inputUnits: null,
      outputUnits: null,
      generationDurationMs: null,
      generationSpeed: null,
      throughputSpeed: null,
      plan: null,
      issues,
      errorCode: failure.code,
      details: {
        executionId,
        observationContext: executedContext,
        contextDigest,
        requestShapeDigest,
        requestDigest,
        baselineSampleIndex: sampleIndex,
        baselineSampleCount: sampleCount,
        baselineRequestIndex: requestIndex,
        baselineHeader: BASELINE_HEADER,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}
