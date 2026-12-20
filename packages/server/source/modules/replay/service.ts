import { randomUUID } from 'node:crypto'

import type { DatasetRevisionService, ResponseSample } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type {
  SimulationPlan,
  SimulationPlanRegistry,
  SimulationPlanStatus,
  SimulationPlanTiming,
  SimulationSource,
} from '@modules/simulation'
import { createSimulationPlanRegistry } from '@modules/simulation'
import {
  extractMimicaiRequestControl,
  getProtocolAdapter,
  hasPartialMimicaiRequestControl,
  inferProtocolFromPath,
  requireProtocolAdapter,
  stripMimicaiRequestControl,
  validateProtocolResponse,
} from '@root/protocols'
import { digestJson } from '@shared/canonical-json'
import { resolveTiming } from '@shared/timing'
import type { SimulationTiming, TimingResolution } from '@shared/types'
import { defineService } from '@taicode/common-server'

import type { ReplayPlan, ReplayPlanPayload, ReplaySampleResponse } from './plan'
import { buildReplayPlan } from './plan'

export type ReplayService = ReturnType<typeof createReplayService>

export interface ReplayBeginInput {
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string | string[] | undefined>
}

export interface ReplayPrepareInput {
  readonly planId: string
  readonly taskId: string | null
  readonly requestProtocol: string
  readonly specificationDigest: string
  readonly seed: string
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string | string[] | undefined>
  readonly responseSource: SimulationSource
  readonly responseSampleId?: string | null
  readonly requestDatasetEntryId?: string | null
  readonly timingPresetId?: string | null
  readonly timing: SimulationTiming
  readonly timeToLiveMilliseconds?: number
}

export interface ReplayPrepareSuccess {
  readonly succeeded: true
  readonly plan: SimulationPlan<ReplayPlanPayload>
  readonly planId: string
  readonly requestProtocol: string
  readonly responseSource: SimulationSource
  readonly expectedResponseProtocol: string | null
  readonly timing: SimulationPlanTiming
  readonly expireTime: string
}

export interface ReplayPrepareFailure {
  readonly succeeded: false
  readonly status: number
  readonly code: string
  readonly message: string
}

export type ReplayPrepareResult = ReplayPrepareSuccess | ReplayPrepareFailure

export interface ReplaySuccess {
  readonly succeeded: true
  readonly requestId: string
  readonly path: string
  readonly protocol: string
  readonly requestProtocol: string
  readonly source: SimulationSource
  readonly plan: ReplayPlan
  readonly streaming: boolean
  readonly model: string | null
  readonly simulationPlanId: string
  readonly calibrated: true
}

export interface ReplayFailure {
  readonly succeeded: false
  readonly requestId: string
  readonly path: string
  readonly protocol: string | null
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: string
  readonly code: string
  readonly message: string
  readonly model: string | null
  readonly streaming: boolean
}

export type ReplayBeginResult = ReplaySuccess | ReplayFailure

interface ReplayFailureInput {
  readonly requestId: string
  readonly path: string
  readonly protocol: string | null
  readonly status: number
  readonly code: string
  readonly message: string
  readonly model: string | null
  readonly streaming: boolean
}

interface PlanClaimFailureDetails {
  readonly requestId: string
  readonly protocol: string
  readonly model: string | null
  readonly streaming: boolean
  readonly code: string
}

interface CompletePlanInput {
  readonly planId: string
  readonly succeeded: boolean
  readonly failureCode?: string
}

const PROTOCOL_DEFAULT_RESPONSE_TIMING: SimulationTiming = {
  latencyMilliseconds: 0,
  generationSpeed: 10_000,
  latencyJitter: 0,
  generationSpeedJitter: 0,
}

const PROTOCOL_DEFAULT_RESPONSE_SPECIFICATION_DIGEST = digestJson({
  kind: 'protocolDefaultResponse',
  timing: PROTOCOL_DEFAULT_RESPONSE_TIMING,
})

function errorBody(code: string, message: string): string {
  return JSON.stringify({
    error: {
      message,
      type: 'mimicai_error',
      code,
    },
  })
}

function failure(input: ReplayFailureInput): ReplayFailure {
  return {
    succeeded: false,
    requestId: input.requestId,
    path: input.path,
    protocol: input.protocol,
    status: input.status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
    },
    body: errorBody(input.code, input.message),
    code: input.code,
    message: input.message,
    model: input.model,
    streaming: input.streaming,
  }
}

function planClaimFailure(input: ReplayBeginInput, details: PlanClaimFailureDetails): ReplayFailure {
  const status = details.code === 'PLAN_NOT_FOUND'
    ? 404
    : details.code === 'PLAN_EXPIRED'
      ? 410
      : 409
  const messages: Record<string, string> = {
    PLAN_NOT_FOUND: '请求关联的模拟计划不存在',
    PLAN_TASK_MISMATCH: '请求头中的任务 ID 与模拟计划不一致',
    RESPONSE_PROTOCOL_MISMATCH: '指定响应样本的协议与实际请求协议不一致',
    PLAN_EXPIRED: '请求关联的模拟计划已过期',
    PLAN_ALREADY_USED: '请求关联的模拟计划已被使用',
    PLAN_INTEGRITY_INVALID: '模拟计划完整性校验失败',
    PLAN_INVALIDATED: '模拟计划已失效',
  }
  return failure({
    requestId: details.requestId,
    path: input.path,
    protocol: details.protocol,
    status,
    code: details.code,
    message: messages[details.code] ?? '模拟计划不可执行',
    model: details.model,
    streaming: details.streaming,
  })
}

function simulationTiming(timing: TimingResolution, inputUnits: number | null): SimulationPlanTiming {
  return {
    latencyMilliseconds: timing.latencyMilliseconds,
    generationSpeed: timing.generationSpeed,
    generationDurationMilliseconds: timing.generationDurationMilliseconds,
    totalDurationMilliseconds: timing.totalDurationMilliseconds,
    inputUnits,
    outputUnits: timing.outputUnits,
  }
}

function timingResolutionOf(
  plan: SimulationPlan<ReplayPlanPayload>,
): TimingResolution {
  return {
    latencyMilliseconds: plan.timing.latencyMilliseconds,
    generationSpeed: plan.timing.generationSpeed,
    generationDurationMilliseconds: plan.timing.generationDurationMilliseconds,
    totalDurationMilliseconds: plan.timing.totalDurationMilliseconds,
    latencyJitter: 0,
    generationSpeedJitter: 0,
    source: plan.responseSource,
    outputUnits: plan.timing.outputUnits,
  }
}

function samplePayload(sample: ResponseSample): ReplaySampleResponse {
  return {
    responseSampleId: sample.id,
    protocol: sample.protocol,
    status: sample.response.status,
    ...(sample.response.headers === undefined ? {} : { headers: { ...sample.response.headers } }),
    ...(sample.response.body === undefined ? {} : { body: structuredClone(sample.response.body) }),
    ...(sample.response.stream === undefined
      ? {}
      : { stream: structuredClone(sample.response.stream) }),
    usage: sample.usage === null ? null : { ...sample.usage },
  }
}

function sampleValidationInput(sample: ResponseSample) {
  return sample.response.stream !== undefined
    ? { streaming: true as const, stream: sample.response.stream }
    : {
        streaming: false as const,
        ...(sample.response.body === undefined ? {} : { body: sample.response.body }),
      }
}

export function createReplayService(datasets: DatasetRevisionService) {
  const planRegistry: SimulationPlanRegistry = createSimulationPlanRegistry()

  async function prepare(input: ReplayPrepareInput): Promise<ReplayPrepareResult> {
    const planId = input.planId.trim()
    if (planId === '') throw new RangeError('模拟计划 ID 不能为空')

    const adapter = getProtocolAdapter(input.requestProtocol)
    if (adapter === null) {
      return {
        succeeded: false,
        status: 400,
        code: 'UNSUPPORTED_PROTOCOL',
        message: `协议「${input.requestProtocol}」尚未在代码中注册 ProtocolAdapter`,
      }
    }

    const request = stripMimicaiRequestControl({
      path: input.path,
      body: input.body,
      headers: input.headers,
    })
    let timing: TimingResolution
    let payload: ReplayPlanPayload
    let expectedResponseProtocol: string | null = null
    let responseSampleId: string | null = null
    let inputUnits: number | null = null

    if (input.responseSource === 'emptyTask') {
      payload = { kind: 'emptyTask' }
      timing = {
        ...PROTOCOL_DEFAULT_RESPONSE_TIMING,
        source: 'emptyTask',
        outputUnits: 0,
        generationDurationMilliseconds: 0,
        totalDurationMilliseconds: 0,
      }
    } else if (input.responseSource === 'generated') {
      const generated = adapter.buildDefaultResponse(request)
      const generatedObservation = adapter.parseResponse({
        streaming: generated.stream !== undefined,
        ...(generated.body === undefined ? {} : { body: generated.body }),
        ...(generated.stream === undefined ? {} : { stream: generated.stream }),
      })
      timing = resolveTiming({
        defaults: input.timing,
        overrides: input.timing,
        usage: generated.usage,
        fallbackText: generatedObservation.text,
        seed: input.seed,
      })
      inputUnits = generated.usage.inputUnits ?? null
      payload = { kind: 'generated' }
    } else {
      responseSampleId = input.responseSampleId?.trim() ?? ''
      if (responseSampleId === '') {
        return {
          succeeded: false,
          status: 400,
          code: 'INVALID_REQUEST_CONTROL',
          message: '指定响应样本时必须在计划中绑定响应样本 ID',
        }
      }
      const sample = datasets.getResponseSample(responseSampleId)
      if (sample === null) {
        return {
          succeeded: false,
          status: 404,
          code: 'DATASET_RESPONSE_SAMPLE_NOT_FOUND',
          message: '计划绑定的响应样本不存在',
        }
      }
      try {
        validateProtocolResponse(sample.protocol, sampleValidationInput(sample))
      } catch (cause) {
        return {
          succeeded: false,
          status: 400,
          code: 'RESPONSE_SAMPLE_PROTOCOL_INVALID',
          message: cause instanceof Error ? cause.message : '响应样本与声明协议不匹配',
        }
      }
      const parsedSample = adapterForSample(sample.protocol).parseResponse(
        sampleValidationInput(sample),
      )
      const sampleUsage = sample.usage ?? parsedSample.usage
      timing = resolveTiming({
        defaults: input.timing,
        overrides: input.timing,
        usage: sampleUsage,
        fallbackText: parsedSample.text,
        seed: input.seed,
      })
      inputUnits = sampleUsage?.inputUnits ?? null
      expectedResponseProtocol = sample.protocol
      payload = {
        kind: 'sample',
        sample: samplePayload(sample),
      }
    }

    const planTiming = simulationTiming(timing, inputUnits)

    const prepared = planRegistry.prepare<ReplayPlanPayload>({
      id: planId,
      taskId: input.taskId,
      requestProtocol: input.requestProtocol,
      responseSource: input.responseSource,
      expectedResponseProtocol,
      requestDatasetEntryId: input.requestDatasetEntryId ?? null,
      responseSampleId,
      timingPresetId: input.timingPresetId ?? null,
      specificationDigest: input.specificationDigest,
      timing: planTiming,
      payload,
      seed: input.seed,
      ...(input.timeToLiveMilliseconds === undefined
        ? {}
        : { timeToLiveMilliseconds: input.timeToLiveMilliseconds }),
    })
    if (!prepared.succeeded) {
      return {
        succeeded: false,
        status: 409,
        code: prepared.code,
        message: '模拟计划 ID 已存在',
      }
    }

    return {
      succeeded: true,
      plan: prepared.plan,
      planId,
      requestProtocol: input.requestProtocol,
      responseSource: input.responseSource,
      expectedResponseProtocol,
      timing: prepared.plan.timing,
      expireTime: prepared.plan.expireTime,
    }
  }

  function adapterForSample(protocol: string) {
    return requireProtocolAdapter(protocol)
  }

  function responseForClaimedPlan(input: ReplayBeginInput, plan: SimulationPlan<ReplayPlanPayload>, observedProtocol: string, model: string | null, streaming: boolean): ReplaySuccess {
    const adapter = requireProtocolAdapter(observedProtocol)
    const request = stripMimicaiRequestControl({
      path: input.path,
      body: input.body,
      headers: input.headers,
    })
    const timing = timingResolutionOf(plan)
    let replayPlan: ReplayPlan

    if (plan.payload.kind === 'emptyTask') {
      replayPlan = buildReplayPlan({
        source: {
          kind: 'emptyTask',
          protocol: observedProtocol,
          streaming,
          response: adapter.buildEmptyTaskResponse(request),
        },
        stream: streaming,
        timing,
      })
    } else if (plan.payload.kind === 'sample') {
      replayPlan = buildReplayPlan({
        source: {
          kind: 'sample',
          sample: plan.payload.sample,
        },
        stream: streaming,
        timing,
      })
    } else {
      const reply = adapter.buildDefaultResponse(request)
      replayPlan = buildReplayPlan({
        source: {
          kind: 'generated',
          protocol: observedProtocol,
          status: reply.status,
          ...(reply.body === undefined ? {} : { body: reply.body }),
          ...(reply.stream === undefined ? {} : { stream: reply.stream }),
          usage: reply.usage,
        },
        stream: streaming,
        timing,
      })
    }

    return {
      succeeded: true,
      requestId: plan.id,
      path: input.path,
      protocol: observedProtocol,
      requestProtocol: plan.requestProtocol,
      source: plan.responseSource,
      plan: replayPlan,
      streaming,
      model,
      simulationPlanId: plan.id,
      calibrated: true,
    }
  }

  async function begin(input: ReplayBeginInput): Promise<ReplayBeginResult> {
    const protocol = inferProtocolFromPath(input.path)
    if (protocol === null) {
      return failure({
        requestId: randomUUID(),
        path: input.path,
        protocol: null,
        status: 404,
        code: 'UNSUPPORTED_PROTOCOL',
        message: `没有为路径「${input.path}」注册协议适配器`,
        model: null,
        streaming: false,
      })
    }
    const adapter = getProtocolAdapter(protocol.id)
    if (adapter === null) {
      return failure({
        requestId: randomUUID(),
        path: input.path,
        protocol: protocol.id,
        status: 400,
        code: 'UNSUPPORTED_PROTOCOL',
        message: `协议「${protocol.id}」尚未在代码中注册 ProtocolAdapter`,
        model: null,
        streaming: false,
      })
    }

    const rawRequest = {
      path: input.path,
      body: input.body,
      headers: input.headers,
    }
    const control = extractMimicaiRequestControl(rawRequest)
    if (control === null) {
      if (hasPartialMimicaiRequestControl(rawRequest)) {
        return failure({
          requestId: randomUUID(),
          path: input.path,
          protocol: protocol.id,
          status: 400,
          code: 'INVALID_REQUEST_CONTROL',
          message: '受控请求必须同时携带 mimicai-task-id 与 mimicai-plan-id 请求头',
          model: adapter.inspectRequest(rawRequest).model,
          streaming: adapter.inspectRequest(rawRequest).streaming,
        })
      }
      const planId = randomUUID()
      const prepared = await prepare({
        planId,
        taskId: null,
        requestProtocol: protocol.id,
        specificationDigest: PROTOCOL_DEFAULT_RESPONSE_SPECIFICATION_DIGEST,
        seed: `protocol-default-response:${planId}`,
        path: input.path,
        body: input.body,
        headers: input.headers,
        responseSource: 'generated',
        responseSampleId: null,
        timing: PROTOCOL_DEFAULT_RESPONSE_TIMING,
      })
      if (!prepared.succeeded) {
        return failure({
          requestId: planId,
          path: input.path,
          protocol: protocol.id,
          status: prepared.status,
          code: prepared.code,
          message: prepared.message,
          model: adapter.inspectRequest(rawRequest).model,
          streaming: adapter.inspectRequest(rawRequest).streaming,
        })
      }
      const observation = adapter.inspectRequest(rawRequest)
      const claimed = planRegistry.claim<ReplayPlanPayload>(planId, {
        taskId: null,
        observedProtocol: protocol.id,
      })
      if (!claimed.succeeded) {
        return planClaimFailure(input, {
          requestId: planId,
          protocol: protocol.id,
          model: observation.model,
          streaming: observation.streaming,
          code: claimed.code,
        })
      }
      return responseForClaimedPlan(
        input,
        claimed.plan,
        protocol.id,
        observation.model,
        observation.streaming,
      )
    }

    const observation = adapter.inspectRequest(rawRequest)
    if (!observation.streaming) {
      return failure({
        requestId: control.planId,
        path: input.path,
        protocol: protocol.id,
        status: 400,
        code: 'UNSUPPORTED_RESPONSE_MODE',
        message: '当前版本仅支持流式模拟响应，不能执行非流式模拟计划',
        model: observation.model,
        streaming: false,
      })
    }
    const claimed = planRegistry.claim<ReplayPlanPayload>(control.planId, {
      taskId: control.taskId,
      observedProtocol: protocol.id,
    })
    if (!claimed.succeeded) {
      return planClaimFailure(input, {
        requestId: control.planId,
        protocol: protocol.id,
        model: observation.model,
        streaming: observation.streaming,
        code: claimed.code,
      })
    }
    try {
      return responseForClaimedPlan(
        input,
        claimed.plan,
        protocol.id,
        observation.model,
        observation.streaming,
      )
    } catch (cause) {
      planRegistry.complete({
        id: control.planId,
        succeeded: false,
        failureCode: 'PLAN_EXECUTION_FAILED',
      })
      return failure({
        requestId: control.planId,
        path: input.path,
        protocol: protocol.id,
        status: 500,
        code: 'PLAN_EXECUTION_FAILED',
        message: cause instanceof Error ? cause.message : '模拟计划执行失败',
        model: observation.model,
        streaming: observation.streaming,
      })
    }
  }

  function completePlan(input: CompletePlanInput): boolean {
    return planRegistry.complete({
      id: input.planId,
      succeeded: input.succeeded,
      completedTime: new Date().toISOString(),
      ...(input.failureCode === undefined ? {} : { failureCode: input.failureCode }),
    })
  }

  function planStatus(planId: string): SimulationPlanStatus | null {
    return planRegistry.status(planId)
  }

  return {
    prepare,
    begin,
    completePlan,
    planStatus,
    async dispose() {
      planRegistry.prune(Date.now())
    },
  }
}

export const replayService = defineService({
  name: 'replay',
  uses: [datasetRevisionService] as const,
  create: (ctx) => createReplayService(ctx.services.datasetRevision),
})
