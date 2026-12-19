import { randomUUID } from 'node:crypto'

import {
  createSystemMonotonicClock,
  elapsedMonotonic,
  epochMillisecondsToDate,
  type MeasurementIssue,
  type MonotonicClock,
} from '@modules/measurement'
import {
  MIMICAI_INSTANCE_HEADER,
  MIMICAI_INSTANCE_ID,
} from '@modules/replay/instance'
import { verifySimulationPlan } from '@modules/simulation'
import {
  applyMimicaiRequestControl,
  buildEmptyTaskRequest,
  buildProtocolHeaders,
  buildTaskRequest,
  getProtocolAdapter,
  inspectProtocolRequest,
  parseProtocolResponse,
} from '@root/protocols'
import { digestJson } from '@shared/canonical-json'
import { requestDigest as semanticRequestDigest } from '@shared/request-identity'
import { drainCompleteSseEvents, parseSseText } from '@shared/sse'
import type { ReplayEntry } from '@shared/types'
import { estimateUnits } from '@shared/usage'
import type { Dispatcher } from 'undici'
import { request } from 'undici'

import { endpointRequestUrl } from './configuration'
import {
  createExecutedObservationContext,
  observationContextDigest,
} from './context'
import type {
  ExecutedObservationContext,
  ExecutedRequest,
  ExecutedSimulationPlan,
  ExecutionPlanCoordinator,
  ExecutionTarget,
  ObservationContext,
  ProbeEndpoint,
} from './types'

const processClock = createSystemMonotonicClock()

interface RequestFailure {
  readonly code: string
  readonly name: string
  readonly message: string
}

interface EmptyTaskValidation {
  readonly errorCode: string | null
  readonly issues: readonly string[]
}

interface EmptyTaskValidationInput {
  readonly protocol: string
  readonly streaming: boolean
  readonly headers: Record<string, string | string[] | undefined>
  readonly text: string
}

interface EmptyRequestResultInput {
  readonly requestId: string
  readonly context: ExecutedObservationContext
  readonly contextDigest: string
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
  readonly planCoordinator: ExecutionPlanCoordinator
  readonly clock?: MonotonicClock
}

interface ExecuteProbeRequestInput {
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly requestIndex: number
  readonly sampleIndex: number
  readonly sampleCount: number
  readonly context: ObservationContext
  readonly probeEndpoint: ProbeEndpoint
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
  readonly planCoordinator: ExecutionPlanCoordinator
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

function validateEmptyTaskResponse(input: EmptyTaskValidationInput): EmptyTaskValidation {
  const issues: string[] = []
  const expectedContentType = input.streaming ? 'text/event-stream' : 'application/json'
  const contentType = responseHeader(input.headers, 'content-type').toLowerCase()

  if (!contentType.includes(expectedContentType)) {
    issues.push('PROBE_CONTENT_TYPE_INVALID')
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
    if (observation.text.trim() !== 'ok') issues.push('PROBE_BODY_INVALID')
  } catch {
    issues.push('PROBE_BODY_INVALID')
  }

  return {
    errorCode: issues[0] ?? null,
    issues,
  }
}

function baseHeaders(target: ExecutionTarget, accept: string, apiKey = target.apiKey): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    'user-agent': 'mimicai-executor/0.2',
    ...buildProtocolHeaders(target.protocol, {
      apiKey,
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

export function executionRequestIdentity(target: ExecutionTarget, entries: readonly ReplayEntry[], requestIndex: number): { readonly path: string; readonly requestDigest: string } {
  const payload = payloadForTarget(target, entries, requestIndex)
  return {
    path: payload.path,
    requestDigest: semanticRequestDigest(payload.body),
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

interface PlanAssociationCheck {
  readonly valid: boolean
  readonly state: string | null
  readonly claimedTimeMilliseconds: number | null
  readonly completedTimeMilliseconds: number | null
  readonly failureCode: string | null
  readonly queryErrorMessage: string | null
}

function checkPlanAssociation(planId: string, planCoordinator: ExecutionPlanCoordinator): PlanAssociationCheck {
  try {
    const status = planCoordinator.planStatus(planId)
    return {
      valid: status !== null && status.claimedTimeMilliseconds !== null,
      state: status?.state ?? null,
      claimedTimeMilliseconds: status?.claimedTimeMilliseconds ?? null,
      completedTimeMilliseconds: status?.completedTimeMilliseconds ?? null,
      failureCode: status?.failureCode ?? null,
      queryErrorMessage: null,
    }
  } catch (error) {
    return {
      valid: false,
      state: null,
      claimedTimeMilliseconds: null,
      completedTimeMilliseconds: null,
      failureCode: null,
      queryErrorMessage: errorInfo(error, false).message,
    }
  }
}

function planAssociationIssue(planId: string, association: PlanAssociationCheck): MeasurementIssue {
  const message = association.queryErrorMessage !== null
    ? `查询内部执行计划状态失败：${association.queryErrorMessage}`
    : association.state === null
      ? `内部执行计划注册表不存在计划 ${planId}`
      : `模拟数据面未认领执行计划（当前状态：${association.state}）`
  return planIssue('PLAN_ASSOCIATION_INVALID', message)
}

function planAssociationDetails(association: PlanAssociationCheck): Record<string, unknown> {
  return {
    planRegistryState: association.state,
    planRegistryClaimedTimeMilliseconds: association.claimedTimeMilliseconds,
    planRegistryCompletedTimeMilliseconds: association.completedTimeMilliseconds,
    planRegistryFailureCode: association.failureCode,
    planRegistryQueryErrorMessage: association.queryErrorMessage,
  }
}

function emptyRequestResult(input: EmptyRequestResultInput): ExecutedRequest {
  return {
    requestId: input.requestId,
    context: input.context,
    contextDigest: input.contextDigest,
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
    probeEndpoint: null,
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
    planCoordinator,
  } = input
  const clock = input.clock ?? processClock
  const streamingAdapter = target.streaming ? getProtocolAdapter(target.protocol) : null
  const payload = payloadForTarget(target, entries, index)
  const serialized = serializeBody(payload.body)
  const plannedRequestBytes = Buffer.byteLength(serialized, 'utf8')
  const requestDigest = semanticRequestDigest(payload.body)
  const preparedContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: payload.path,
    streaming: target.streaming,
    requestDigest,
  })
  const preparedContextDigest = observationContextDigest(preparedContext)
  const planId = randomUUID()
  const source = payload.entry === null ? 'synthetic' : 'datasetRevision'
  const datasetName = payload.entry?.datasetName ?? target.datasetName
  const datasetRevisionId = payload.entry?.datasetRevisionId ?? target.datasetRevisionId
  const semanticHeaders = baseHeaders(
    target,
    target.streaming ? 'text/event-stream' : 'application/json',
  )

  let prepared: Awaited<ReturnType<ExecutionPlanCoordinator['prepare']>>
  try {
    prepared = await planCoordinator.prepare({
      planId,
      taskId: target.taskId,
      protocol: target.protocol,
      specificationDigest: executionSpecificationDigest(target),
      seed: `${executionId}:${requestKey}`,
      method: 'POST',
      path: payload.path,
      body: payload.body,
      requestDigest,
      headers: semanticHeaders,
      source,
      datasetName,
      datasetRevisionId,
      datasetEntryId: payload.entry?.id ?? null,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: plannedRequestBytes,
      issue: planIssue('PLAN_PREPARE_FAILED', '模拟计划申请失败，正式请求未发送'),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        observationContext: preparedContext,
        contextDigest: preparedContextDigest,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: plannedRequestBytes,
      issue: planIssue(
        'PLAN_PREPARE_FAILED',
        `模拟计划申请失败：${prepared.code}`,
      ),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        observationContext: preparedContext,
        contextDigest: preparedContextDigest,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: plannedRequestBytes,
      issue: planIssue('PLAN_INTEGRITY_INVALID', '模拟计划完整性校验失败，正式请求未发送'),
      errorCode: 'PLAN_INTEGRITY_INVALID',
      details: {
        executionId,
        planId,
        observationContext: preparedContext,
        contextDigest: preparedContextDigest,
        requestDigest,
        planPrepareErrorCode: 'PLAN_INTEGRITY_INVALID',
        datasetName: payload.entry?.datasetName ?? null,
        datasetEntryId: payload.entry?.id ?? null,
      },
    })
  }

  const controlled = applyMimicaiRequestControl({
    path: payload.path,
    body: payload.body,
    headers: semanticHeaders,
  }, {
    taskId: target.taskId,
    planId,
  })
  const actualBody = serializeBody(controlled.body)
  const requestBytes = Buffer.byteLength(actualBody, 'utf8')
  const actualContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: controlled.path,
    streaming: target.streaming,
    requestDigest,
  })
  const actualContextDigest = observationContextDigest(actualContext)
  const url = endpointRequestUrl(target.gatewayBaseUrl, controlled.path)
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
  let responseHeadersMilliseconds: number | null = null

  try {
    const response = await request(url, {
      method: 'POST',
      headers: controlled.headers,
      body: actualBody,
      headersTimeout: target.timeoutMilliseconds,
      bodyTimeout: target.timeoutMilliseconds,
      dispatcher,
      signal,
    })
    responseHeadersMilliseconds = elapsedMillisecondsOf(clock.now())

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
    const planAssociation = checkPlanAssociation(planId, planCoordinator)
    if (succeeded && !planAssociation.valid) {
      issues.push(planAssociationIssue(planId, planAssociation))
    }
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
      path: controlled.path,
      body: payload.body,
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
      associationValid: planAssociation.valid,
      immutablePlan: prepared.plan,
    }
    const plannedLatencyMilliseconds = plan.streaming
      ? plan.timing.latencyMilliseconds
      : plan.timing.totalDurationMilliseconds

    return {
      requestId: planId,
      context: actualContext,
      contextDigest: actualContextDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: controlled.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes,
      statusCode,
      succeeded,
      probeEndpoint: null,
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
        requestDigest,
        planProtocol: plan.protocol,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        ...planAssociationDetails(planAssociation),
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
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const totalDurationMilliseconds = elapsedMillisecondsOf(finished)
    // 网络失败时请求没有到达模拟上游，计划保持 prepared 属于预期结果。
    // 这里只记录诊断状态，不把内部计划状态升级为测量有效性问题。
    const planAssociation = checkPlanAssociation(planId, planCoordinator)
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
      associationValid: planAssociation.valid,
      immutablePlan: prepared.plan,
    }
    return {
      requestId: planId,
      context: actualContext,
      contextDigest: actualContextDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: controlled.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      succeeded: false,
      probeEndpoint: null,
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
        requestDigest,
        planProtocol: plan.protocol,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        ...planAssociationDetails(planAssociation),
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

export async function executeProbeRequest(input: ExecuteProbeRequestInput): Promise<ExecutedRequest> {
  const {
    target,
    executionId,
    requestIndex,
    sampleIndex,
    sampleCount,
    context,
    probeEndpoint,
    signal,
    dispatcher,
    planCoordinator,
  } = input
  const clock = input.clock ?? processClock
  const payload = buildEmptyTaskRequest(target.protocol, {
    model: target.model,
    streaming: target.streaming,
  })
  const requestDigest = semanticRequestDigest(payload.body)
  const baseUrl = probeEndpoint === 'gateway'
    ? target.gatewayBaseUrl
    : target.mimicaiBaseUrl
  const apiKey = probeEndpoint === 'gateway' ? target.apiKey : ''
  const semanticHeaders = {
    ...baseHeaders(
      target,
      target.streaming ? 'text/event-stream' : 'application/json',
      apiKey,
    ),
    'user-agent': 'mimicai-probe/0.3',
  }
  const planId = randomUUID()
  const preparedContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: payload.path,
    streaming: target.streaming,
    requestDigest,
  })
  const preparedContextDigest = observationContextDigest(preparedContext)
  let prepared: Awaited<ReturnType<ExecutionPlanCoordinator['prepare']>>
  try {
    prepared = await planCoordinator.prepare({
      planId,
      taskId: target.taskId,
      protocol: target.protocol,
      specificationDigest: digestJson({
        kind: 'emptyTask',
        executionId,
        probeEndpoint,
        protocol: target.protocol,
        model: target.model,
        streaming: target.streaming,
        path: payload.path,
      }),
      seed: `${executionId}:probe:${requestIndex}:${sampleIndex}:${probeEndpoint}`,
      method: 'POST',
      path: payload.path,
      body: payload.body,
      requestDigest,
      headers: semanticHeaders,
      source: 'emptyTask',
      datasetName: null,
      datasetRevisionId: null,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: Buffer.byteLength(serializeBody(payload.body), 'utf8'),
      issue: planIssue('PLAN_PREPARE_FAILED', '空任务探测计划申请失败，探测请求未发送'),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        probeEndpoint,
        planPrepareErrorCode: 'PLAN_PREPARE_EXCEPTION',
        planPrepareErrorMessage: errorInfo(error, signal.aborted).message,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: Buffer.byteLength(serializeBody(payload.body), 'utf8'),
      issue: planIssue(
        'PLAN_PREPARE_FAILED',
        `空任务探测计划申请失败：${prepared.code}`,
      ),
      errorCode: 'PLAN_PREPARE_FAILED',
      details: {
        executionId,
        planId,
        probeEndpoint,
        planPrepareErrorCode: prepared.code,
        planPrepareErrorMessage: prepared.message,
        planPrepareStatus: prepared.status,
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
      requestDigest,
      target,
      path: payload.path,
      startedTime: epoch,
      finishedTime: epoch,
      requestBytes: Buffer.byteLength(serializeBody(payload.body), 'utf8'),
      issue: planIssue('PLAN_INTEGRITY_INVALID', '空任务探测计划完整性校验失败，探测请求未发送'),
      errorCode: 'PLAN_INTEGRITY_INVALID',
      details: {
        executionId,
        planId,
        probeEndpoint,
        planPrepareErrorCode: 'PLAN_INTEGRITY_INVALID',
      },
    })
  }

  const controlled = applyMimicaiRequestControl({
    path: payload.path,
    body: payload.body,
    headers: semanticHeaders,
  }, {
    taskId: target.taskId,
    planId,
  })
  const serialized = serializeBody(controlled.body)
  const requestBytes = Buffer.byteLength(serialized, 'utf8')
  const url = endpointRequestUrl(baseUrl, controlled.path)
  const executedContext = createExecutedObservationContext({
    context,
    protocol: target.protocol,
    path: controlled.path,
    streaming: target.streaming,
    requestDigest,
  })
  const contextDigest = observationContextDigest(executedContext)
  const started = clock.now()
  const startedTime = epochMillisecondsToDate(started.epochMilliseconds)
  const requestId = planId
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
        message: '空任务探测的单调时钟出现逆序读数',
      })
    }
    return duration.durationMilliseconds
  }

  try {
    const response = await request(url, {
      method: 'POST',
      headers: controlled.headers,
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
    const mimicaiInstanceId = probeEndpoint === 'mimicai'
      ? responseHeader(response.headers, MIMICAI_INSTANCE_HEADER)
      : ''
    const mimicaiInstanceMatchesCurrent = probeEndpoint === 'mimicai' && mimicaiInstanceId !== ''
      ? mimicaiInstanceId === MIMICAI_INSTANCE_ID
      : null
    const validation = statusOk
      ? validateEmptyTaskResponse({
          protocol: target.protocol,
          streaming: target.streaming,
          headers: response.headers,
          text,
        })
      : { errorCode: null, issues: [] }
    const planAssociation = checkPlanAssociation(planId, planCoordinator)
    const associationIssue = statusOk && !planAssociation.valid
      ? planAssociationIssue(planId, planAssociation)
      : null
    if (mimicaiInstanceMatchesCurrent === false) {
      issues.push({
        code: 'MIMICAI_INSTANCE_CHANGED',
        severity: 'error',
        message: '直连探测命中了另一个 MimicAI 进程实例，无法证明当前测量进程健康',
      })
    }
    const clockFailure = issues.find((issue) => issue.severity === 'error')
    const succeeded = statusOk
      && validation.errorCode === null
      && clockFailure === undefined
      && mimicaiInstanceMatchesCurrent !== false
      && associationIssue === null
    const resultErrorCode = statusOk
      ? validation.errorCode ?? clockFailure?.code ?? associationIssue?.code ?? null
      : `HTTP_${response.statusCode}`
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
      associationValid: planAssociation.valid,
      immutablePlan: prepared.plan,
    }
    return {
      requestId,
      context: executedContext,
      contextDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: controlled.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes,
      statusCode: response.statusCode,
      succeeded,
      probeEndpoint,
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
      plan,
      issues: [
        ...issues,
        ...validation.issues.map((code) => ({
          code,
          severity: 'error' as const,
        })),
        ...(associationIssue === null ? [] : [associationIssue]),
      ],
      errorCode: resultErrorCode,
      details: {
        executionId,
        observationContext: executedContext,
        contextDigest,
        requestDigest,
        probeEndpoint,
        probeSampleIndex: sampleIndex,
        probeSampleCount: sampleCount,
        probeRequestIndex: requestIndex,
        planId,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        ...planAssociationDetails(planAssociation),
        plannedTimingMilliseconds: plan.timing,
        responseContentType: String(response.headers['content-type'] ?? ''),
        probeValidationIssues: validation.issues,
        probeResponsePreview: text.slice(0, 200),
        mimicaiInstanceId: mimicaiInstanceId || null,
        mimicaiInstanceMatchesCurrent,
        firstByteMilliseconds,
        lastChunkMilliseconds,
      },
    }
  } catch (error) {
    const failure = errorInfo(error, signal.aborted)
    const finished = clock.now()
    const finishedTime = epochMillisecondsToDate(finished.epochMilliseconds)
    const durationMilliseconds = elapsedMillisecondsOf(finished)
    const planAssociation = checkPlanAssociation(planId, planCoordinator)
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      protocol: prepared.protocol,
      source: prepared.source,
      streaming: prepared.streaming,
      timing: prepared.plan.timing,
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
      associationValid: planAssociation.valid,
      immutablePlan: prepared.plan,
    }
    return {
      requestId,
      context: executedContext,
      contextDigest,
      requestDigest,
      startedTime,
      finishedTime,
      method: 'POST',
      path: controlled.path,
      protocol: target.protocol,
      model: target.model,
      streaming: target.streaming,
      requestBytes,
      responseBytes: 0,
      statusCode: null,
      succeeded: false,
      probeEndpoint,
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
      plan,
      issues,
      errorCode: failure.code,
      details: {
        executionId,
        observationContext: executedContext,
        contextDigest,
        requestDigest,
        probeEndpoint,
        probeSampleIndex: sampleIndex,
        probeSampleCount: sampleCount,
        probeRequestIndex: requestIndex,
        planId,
        planSource: plan.source,
        planAssociationValid: plan.associationValid,
        ...planAssociationDetails(planAssociation),
        plannedTimingMilliseconds: plan.timing,
        errorName: failure.name,
        errorMessage: failure.message,
      },
    }
  }
}
