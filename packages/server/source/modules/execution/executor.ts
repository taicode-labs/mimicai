import { randomUUID } from 'node:crypto'

import {
  createSystemMonotonicClock,
  elapsedMonotonic,
  epochMillisecondsToDate,
  type MeasurementIssue,
  type MonotonicClock,
  observationSpeeds,
} from '@modules/measurement'
import {
  MIMICAI_INSTANCE_HEADER,
  MIMICAI_INSTANCE_ID,
} from '@modules/replay/instance'
import { verifySimulationPlan } from '@modules/simulation'
import {
  buildEmptyTaskRequest,
  getProtocolAdapter,
  inspectProtocolRequest,
  requireProtocolAdapter,
} from '@root/protocols'
import { digestJson } from '@shared/canonical-json'
import { requestDigest as semanticRequestDigest } from '@shared/request-identity'
import { drainCompleteSseEvents, parseSseText } from '@shared/sse'
import type { ReplayEntry } from '@shared/types'
import { estimateUnits } from '@shared/usage'
import type { Dispatcher } from 'undici'

import { endpointRequestUrl } from './configuration'
import {
  createExecutedObservationContext,
  observationContextDigest,
} from './context'
import {
  checkPlanAssociation,
  executionSpecificationDigest,
  planAssociationDetails,
  planAssociationIssue,
  planIssue,
} from './plan'
import {
  baseHeaders,
  errorInfo,
  payloadForTarget,
  responseHeader,
  serializeBody,
  usageOfResponse,
  validateEmptyTaskResponse,
} from './request'
import { freshConnectionRequest } from './transport'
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
    protocol: input.target.requestProtocol,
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
    rawUsage: null,
    inputUnits: null,
    outputUnits: null,
    inputUnitsSource: 'unavailable',
    outputUnitsSource: 'unavailable',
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
  const streamingAdapter = target.streaming ? getProtocolAdapter(target.requestProtocol) : null
  const payload = payloadForTarget(target, entries, index)
  const serialized = serializeBody(payload.body)
  const plannedRequestBytes = Buffer.byteLength(serialized, 'utf8')
  const requestDigest = semanticRequestDigest(payload.body)
  const preparedContext = createExecutedObservationContext({
    context,
    protocol: target.requestProtocol,
    path: payload.path,
    streaming: target.streaming,
    requestDigest,
  })
  const preparedContextDigest = observationContextDigest(preparedContext)
  const planId = randomUUID()
  const semanticHeaders = baseHeaders(
    target,
    target.streaming ? 'text/event-stream' : 'application/json',
  )

  let prepared: Awaited<ReturnType<ExecutionPlanCoordinator['prepare']>>
  try {
    prepared = await planCoordinator.prepare({
      planId,
      taskId: target.taskId,
      requestProtocol: target.requestProtocol,
      specificationDigest: executionSpecificationDigest(target),
      seed: `${executionId}:${requestKey}`,
      path: payload.path,
      body: payload.body,
      headers: semanticHeaders,
      responseSource: target.responseSource,
      responseSampleId: target.responseSampleId,
      requestDatasetEntryId: payload.entry?.id ?? null,
      timingPresetId: target.timingPresetId,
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
        requestDatasetName: payload.entry?.datasetName ?? null,
        requestDatasetEntryId: payload.entry?.id ?? null,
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
        requestDatasetName: payload.entry?.datasetName ?? null,
        requestDatasetEntryId: payload.entry?.id ?? null,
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
        requestDatasetName: payload.entry?.datasetName ?? null,
        requestDatasetEntryId: payload.entry?.id ?? null,
      },
    })
  }

  const controlled = requireProtocolAdapter(target.requestProtocol).applyRequestControl({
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
    protocol: target.requestProtocol,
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
    const response = await freshConnectionRequest(url, {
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

    const { usage, rawUsage, fallbackText } = succeeded
      ? usageOfResponse(target.requestProtocol, target.streaming, text)
      : { usage: null, rawUsage: null, fallbackText: '' }
    const requestText = inspectProtocolRequest(target.requestProtocol, {
      path: controlled.path,
      body: payload.body,
    }).text
    const reportedInputUnits = usage?.inputUnits !== undefined && usage.inputUnits > 0
    const reportedOutputUnits = usage?.outputUnits !== undefined && usage.outputUnits > 0
    const inputUnits = succeeded
      ? reportedInputUnits
        ? usage?.inputUnits ?? null
        : estimateUnits(requestText)
      : null
    const outputUnits = succeeded
      ? reportedOutputUnits
        ? usage?.outputUnits ?? null
        : estimateUnits(fallbackText)
      : null
    const inputUnitsSource = !succeeded
      ? 'unavailable'
      : reportedInputUnits
        ? 'reported'
        : 'estimated'
    const outputUnitsSource = !succeeded
      ? 'unavailable'
      : reportedOutputUnits
        ? 'reported'
        : 'estimated'
    let generationDurationMilliseconds: number | null = null
    if (target.streaming) {
      const duration = totalDurationMilliseconds - latencyMilliseconds
      if (duration < 0) {
        issues.push({
          code: 'DURATION_INCONSISTENT',
          severity: 'error',
          message: '响应总时长小于已观测延迟',
        })
      } else {
        generationDurationMilliseconds = duration
      }
    }
    const { generationSpeed, throughputSpeed } = observationSpeeds({
      protocol: target.requestProtocol,
      succeeded,
      totalDurationMilliseconds,
      generationDurationMilliseconds,
      inputUnits,
      outputUnits,
      plan: {
        source: prepared.responseSource,
        requestProtocol: prepared.requestProtocol,
        expectedResponseProtocol: prepared.expectedResponseProtocol,
        responseProtocol: planAssociation.observedProtocol,
        associationValid: planAssociation.valid,
        inputUnits: prepared.plan.timing.inputUnits,
        outputUnits: prepared.plan.timing.outputUnits,
      },
    })
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      requestProtocol: prepared.requestProtocol,
      source: prepared.responseSource,
      expectedResponseProtocol: prepared.expectedResponseProtocol,
      responseProtocol: planAssociation.observedProtocol,
      streaming: target.streaming,
      timing: prepared.plan.timing,
      expireTime: prepared.plan.expireTime,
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
      protocol: target.requestProtocol,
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
      rawUsage,
      inputUnits,
      outputUnits,
      inputUnitsSource,
      outputUnitsSource,
      generationDurationMilliseconds,
      generationSpeed,
      throughputSpeed,
      plan,
      issues,
      errorCode: succeeded
        ? null
        : planAssociation.failureCode ?? `HTTP_${statusCode}`,
      details: {
        executionId,
        planId: plan.id,
        observationContext: actualContext,
        contextDigest: actualContextDigest,
        requestDigest,
        planRequestProtocol: plan.requestProtocol,
        planSource: plan.source,
        planExpectedResponseProtocol: plan.expectedResponseProtocol,
        planResponseProtocol: plan.responseProtocol,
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
        requestDatasetName: payload.entry?.datasetName ?? null,
        requestDatasetEntryId: payload.entry?.id ?? null,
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
      requestProtocol: prepared.requestProtocol,
      source: prepared.responseSource,
      expectedResponseProtocol: prepared.expectedResponseProtocol,
      responseProtocol: planAssociation.observedProtocol,
      streaming: target.streaming,
      timing: prepared.plan.timing,
      expireTime: prepared.plan.expireTime,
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
      protocol: target.requestProtocol,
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
      rawUsage: null,
      inputUnits: null,
      outputUnits: null,
      inputUnitsSource: 'unavailable',
      outputUnitsSource: 'unavailable',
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
        planRequestProtocol: plan.requestProtocol,
        planSource: plan.source,
        planExpectedResponseProtocol: plan.expectedResponseProtocol,
        planResponseProtocol: plan.responseProtocol,
        planAssociationValid: plan.associationValid,
        ...planAssociationDetails(planAssociation),
        plannedLatencyMilliseconds: plan.streaming
          ? plan.timing.latencyMilliseconds
          : plan.timing.totalDurationMilliseconds,
        plannedTimingMilliseconds: plan.timing,
        responseHeadersMilliseconds,
        requestDatasetName: payload.entry?.datasetName ?? null,
        requestDatasetEntryId: payload.entry?.id ?? null,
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
  const payload = buildEmptyTaskRequest(target.requestProtocol, {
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
    protocol: target.requestProtocol,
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
      requestProtocol: target.requestProtocol,
      specificationDigest: digestJson({
        kind: 'emptyTask',
        executionId,
        probeEndpoint,
        protocol: target.requestProtocol,
        model: target.model,
        streaming: target.streaming,
        path: payload.path,
      }),
      seed: `${executionId}:probe:${requestIndex}:${sampleIndex}:${probeEndpoint}`,
      path: payload.path,
      body: payload.body,
      headers: semanticHeaders,
      responseSource: 'emptyTask',
      responseSampleId: null,
      timingPresetId: target.timingPresetId,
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

  const controlled = requireProtocolAdapter(target.requestProtocol).applyRequestControl({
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
    protocol: target.requestProtocol,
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
    const response = await freshConnectionRequest(url, {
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
          protocol: target.requestProtocol,
          streaming: target.streaming,
          headers: response.headers,
          text,
        })
      : { errorCode: null, issues: [], rawUsage: null, usage: null }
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
    const reportedInputUnits = validation.usage?.inputUnits !== undefined
      && validation.usage.inputUnits > 0
    const reportedOutputUnits = validation.usage?.outputUnits !== undefined
      && validation.usage.outputUnits > 0
    const inputUnits = reportedInputUnits ? validation.usage?.inputUnits ?? null : null
    const outputUnits = reportedOutputUnits ? validation.usage?.outputUnits ?? null : null
    const plan: ExecutedSimulationPlan = {
      id: prepared.planId,
      requestProtocol: prepared.requestProtocol,
      source: prepared.responseSource,
      expectedResponseProtocol: prepared.expectedResponseProtocol,
      responseProtocol: planAssociation.observedProtocol,
      streaming: target.streaming,
      timing: prepared.plan.timing,
      expireTime: prepared.plan.expireTime,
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
      protocol: target.requestProtocol,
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
      rawUsage: validation.rawUsage,
      inputUnits,
      outputUnits,
      inputUnitsSource: reportedInputUnits ? 'reported' : 'unavailable',
      outputUnitsSource: reportedOutputUnits ? 'reported' : 'unavailable',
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
      requestProtocol: prepared.requestProtocol,
      source: prepared.responseSource,
      expectedResponseProtocol: prepared.expectedResponseProtocol,
      responseProtocol: planAssociation.observedProtocol,
      streaming: target.streaming,
      timing: prepared.plan.timing,
      expireTime: prepared.plan.expireTime,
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
      protocol: target.requestProtocol,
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
      rawUsage: null,
      inputUnits: null,
      outputUnits: null,
      inputUnitsSource: 'unavailable',
      outputUnitsSource: 'unavailable',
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
