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

export function executionRequestIdentity(target: ExecutionTarget, entries: readonly ReplayEntry[], requestIndex: number): { readonly path: string; readonly requestShapeDigest: string } {
  const payload = payloadForTarget(target, entries, requestIndex)
  return {
    path: payload.path,
    requestShapeDigest: digestJson(payload.body),
  }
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

function executionSpecificationDigest(target: ExecutionTarget): string {
  return digestJson({
    gatewayId: target.gatewayId,
    protocol: target.protocol,
    model: target.model,
    streaming: target.streaming,
    timeoutMilliseconds: target.timeoutMilliseconds,
    timing: target.timing,
    datasetRevisionId: target.datasetRevisionId,
    datasetName: target.datasetName,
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
    succeeded: false,
    latencyMilliseconds: null,
    latencySource: 'not_observed',
    totalDurationMilliseconds: 0,
    firstByteMilliseconds: null,
    firstContentMilliseconds: null,
    lastChunkMilliseconds: null,
    inputUnits: null,
    outputUnits: null,
    generationDurationMilliseconds: null,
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
          'x-mimicai-dataset': payload.entry.datasetName,
          'x-mimicai-dataset-revision-id': payload.entry.datasetRevisionId,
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
      specificationDigest: executionSpecificationDigest(target),
      seed: `${executionId}:${requestKey}`,
      method: 'POST',
      path: correlated.path,
      body: correlated.body,
      headers: correlated.headers,
      query: {},
      timing: target.timing,
      timeToLiveMilliseconds: target.timeoutMilliseconds + 30_000,
    })
  } catch (error) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMilliseconds)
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
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
      },
    })
  }

  if (!prepared.succeeded) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMilliseconds)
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
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
      },
    })
  }
  if (prepared.plan.id !== planId || !verifySimulationPlan(prepared.plan)) {
    const now = clock.now()
    const epoch = epochMillisecondsToDate(now.epochMilliseconds)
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
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
      },
    })
  }

  const url = `${target.gatewayBaseUrl}${correlated.path}`
  const started = clock.now()
  const startedTime = epochMillisecondsToDate(started.epochMilliseconds)
  const issues: MeasurementIssue[] = []
  let clockRegressed = false
  const elapsedMillisecondsOf = (instant: ReturnType<MonotonicClock['now']>): number => {
    const duration = elapsedMonotonic(started, instant)
    if (duration.regressed && !clockRegressed) {
      clockRegressed = true
      issues.push({
        code: 'CLOCK_REGRESSED',
        severity: 'error',
        message: '执行器单调时钟出现逆序读数',
      })
    }
    return duration.durationMilliseconds
  }
  let associationValid = false
  let responseHeadersMilliseconds: number | null = null

  try {
    const response = await request(url, {
      method: 'POST',
      headers: correlated.headers,
      body: actualBody,
      headersTimeout: target.timeoutMilliseconds,
      bodyTimeout: target.timeoutMilliseconds,
      dispatcher,
      signal,
    })
    responseHeadersMilliseconds = elapsedMillisecondsOf(clock.now())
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

    let firstByteMilliseconds: number | null = null
    let firstContentMilliseconds: number | null = null
    let lastChunkMilliseconds: number | null = null
    let chunkCount = 0
    let sseRemainder = ''
    const sseDecoder = target.streaming ? new TextDecoder() : null
    const chunks: Buffer[] = []
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (buffer.byteLength > 0) {
        const arrivedMilliseconds = elapsedMillisecondsOf(clock.now())
        firstByteMilliseconds ??= arrivedMilliseconds
        lastChunkMilliseconds = arrivedMilliseconds
        chunkCount += 1

        if (sseDecoder !== null) {
          const decoded = sseDecoder.decode(buffer, { stream: true })
          const drained = drainCompleteSseEvents(sseRemainder + decoded)
          sseRemainder = drained.remainder
          if (
            firstContentMilliseconds === null
            && streamingAdapter !== null
            && drained.events.some((event) => streamingAdapter.sseEventWeight(event) > 0)
          ) {
            firstContentMilliseconds = arrivedMilliseconds
          }
        }
      }
      chunks.push(buffer)
    }
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const totalDurationMilliseconds = elapsedMillisecondsOf(finished)
    if (sseDecoder !== null) {
      const pending = sseRemainder + sseDecoder.decode()
      if (
        firstContentMilliseconds === null
        && pending.trim() !== ''
        && streamingAdapter !== null
        && parseSseText(pending).some((event) => streamingAdapter.sseEventWeight(event) > 0)
      ) {
        firstContentMilliseconds = lastChunkMilliseconds ?? totalDurationMilliseconds
      }
    }

    const raw = Buffer.concat(chunks)
    const responseBytes = raw.byteLength
    const text = raw.toString('utf8')
    const statusCode = response.statusCode
    const succeeded = statusCode >= 200 && statusCode < 300
    let latencyMilliseconds: number
    let latencySource: ExecutedRequest['latencySource']
    if (!target.streaming) {
      latencyMilliseconds = totalDurationMilliseconds
      latencySource = 'response_complete'
    } else if (firstContentMilliseconds !== null) {
      latencyMilliseconds = firstContentMilliseconds
      latencySource = 'first_content'
    } else if (firstByteMilliseconds !== null) {
      latencyMilliseconds = firstByteMilliseconds
      latencySource = 'first_chunk'
      issues.push({
        code: 'STREAM_CONTENT_LATENCY_FALLBACK',
        severity: 'warning',
        message: '流式响应未观察到有效内容事件，延迟回退为首个数据分片',
      })
    } else {
      latencyMilliseconds = totalDurationMilliseconds
      latencySource = 'response_complete'
      issues.push({
        code: 'STREAM_CONTENT_LATENCY_FALLBACK',
        severity: 'warning',
        message: '流式响应未观察到数据分片，延迟回退为完整响应时间',
      })
    }

    const { usage, fallbackText } = succeeded
      ? usageOfResponse(target.protocol, target.streaming, text)
      : { usage: null, fallbackText: '' }
    const requestText = inspectProtocolRequest(target.protocol, {
      path: correlated.path,
      body: correlated.body,
    }).text
    const inputUnits = succeeded ? usage?.inputUnits ?? estimateUnits(requestText) : null
    const outputUnits = succeeded ? usage?.outputUnits ?? estimateUnits(fallbackText) : null
    let generationDurationMilliseconds: number | null = null
    if (target.streaming) {
      const duration = totalDurationMilliseconds - latencyMilliseconds
      if (duration >= 0) {
        generationDurationMilliseconds = duration
      } else {
        issues.push({
          code: 'DURATION_INCONSISTENT',
          severity: 'error',
          message: '响应总时长小于已观测延迟',
        })
      }
    }
    const generationSpeed = succeeded
      && generationDurationMilliseconds !== null
      && generationDurationMilliseconds > 0
      && outputUnits !== null
      ? outputUnits / (generationDurationMilliseconds / 1000)
      : null
    const throughputSpeed = succeeded
      && generationDurationMilliseconds !== null
      && generationDurationMilliseconds > 0
      && inputUnits !== null
      && outputUnits !== null
      ? (inputUnits + outputUnits) / (generationDurationMilliseconds / 1000)
      : null
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
      associationValid,
      immutablePlan: prepared.plan,
    }
    const plannedLatencyMilliseconds = plan.streaming
      ? plan.timing.latencyMilliseconds
      : plan.timing.totalDurationMilliseconds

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
      succeeded,
      latencyMilliseconds,
      latencySource,
      totalDurationMilliseconds,
      firstByteMilliseconds,
      firstContentMilliseconds,
      lastChunkMilliseconds,
      inputUnits,
      outputUnits,
      generationDurationMilliseconds,
      generationSpeed,
      throughputSpeed,
      plan,
      issues,
      errorCode: succeeded ? null : `HTTP_${statusCode}`,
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
        plannedLatencyMilliseconds,
        plannedTimingMilliseconds: plan.timing,
        responseHeadersMilliseconds,
        firstByteMilliseconds,
        firstContentMilliseconds,
        lastChunkMilliseconds,
        chunkCount,
        latencySource,
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
        responseContentType: String(response.headers['content-type'] ?? ''),
        planResponseHeader: plannedHeader,
        planResponseId: responsePlanId || null,
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const totalDurationMilliseconds = elapsedMillisecondsOf(finished)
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
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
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
      succeeded: false,
      latencyMilliseconds: null,
      latencySource: 'not_observed',
      totalDurationMilliseconds,
      firstByteMilliseconds: null,
      firstContentMilliseconds: null,
      lastChunkMilliseconds: null,
      inputUnits: null,
      outputUnits: null,
      generationDurationMilliseconds: null,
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
        plannedLatencyMilliseconds: plan.streaming
          ? plan.timing.latencyMilliseconds
          : plan.timing.totalDurationMilliseconds,
        plannedTimingMilliseconds: plan.timing,
        responseHeadersMilliseconds,
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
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
  const startedTime = epochMillisecondsToDate(started.epochMilliseconds)
  const requestId = randomUUID()
  const startedRecorded = started
  const issues: MeasurementIssue[] = []
  let clockRegressed = false
  const elapsedMillisecondsOf = (instant: ReturnType<MonotonicClock['now']>): number => {
    const duration = elapsedMonotonic(startedRecorded, instant)
    if (duration.regressed && !clockRegressed) {
      clockRegressed = true
      issues.push({
        code: 'CLOCK_REGRESSED',
        severity: 'error',
        message: '基础探测的单调时钟出现逆序读数',
      })
    }
    return duration.durationMilliseconds
  }

  try {
    const response = await request(url, {
      method: 'POST',
      headers,
      body: serialized,
      headersTimeout: target.timeoutMilliseconds,
      bodyTimeout: target.timeoutMilliseconds,
      dispatcher,
      signal,
    })
    const chunks: Buffer[] = []
    let firstByteMilliseconds: number | null = null
    let lastChunkMilliseconds: number | null = null
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      if (buffer.byteLength > 0) {
        const arrivedMilliseconds = elapsedMillisecondsOf(clock.now())
        firstByteMilliseconds ??= arrivedMilliseconds
        lastChunkMilliseconds = arrivedMilliseconds
      }
      chunks.push(buffer)
    }
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const durationMilliseconds = elapsedMillisecondsOf(finished)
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
    const succeeded = statusOk && validation.errorCode === null && clockFailure === undefined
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
      succeeded,
      latencyMilliseconds: durationMilliseconds,
      latencySource: 'response_complete',
      totalDurationMilliseconds: durationMilliseconds,
      firstByteMilliseconds,
      firstContentMilliseconds: null,
      lastChunkMilliseconds,
      inputUnits: null,
      outputUnits: null,
      generationDurationMilliseconds: null,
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
        firstByteMilliseconds,
        lastChunkMilliseconds,
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const durationMilliseconds = elapsedMillisecondsOf(finished)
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
      succeeded: false,
      latencyMilliseconds: null,
      latencySource: 'not_observed',
      totalDurationMilliseconds: durationMilliseconds,
      firstByteMilliseconds: null,
      firstContentMilliseconds: null,
      lastChunkMilliseconds: null,
      inputUnits: null,
      outputUnits: null,
      generationDurationMilliseconds: null,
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
