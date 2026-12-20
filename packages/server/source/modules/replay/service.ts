import { randomUUID } from 'node:crypto'

import type { DatasetRevisionService } from '@modules/dataset-revision/service'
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
  stripMimicaiRequestControl,
} from '@root/protocols'
import { digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { resolveTiming } from '@shared/timing'
import type { SimulationTiming, TimingResolution, Usage } from '@shared/types'
import { defineService } from '@taicode/common-server'

import type { ReplayPlan, ReplayPlanPayload } from './plan'
import {
  buildReplayPlan,
  toReplayPlanPayload,
} from './plan'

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
  readonly protocol: string
  readonly specificationDigest: string
  readonly seed: string
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly requestDigest: string
  readonly headers: Record<string, string | string[] | undefined>
  readonly source: SimulationSource
  readonly datasetName: string | null
  readonly datasetRevisionId: string | null
  readonly datasetEntryId?: string | null
  readonly timingPresetId?: string | null
  readonly timing: SimulationTiming
  readonly timeToLiveMilliseconds?: number
}

export interface ReplayPrepareSuccess {
  readonly succeeded: true
  readonly plan: SimulationPlan<ReplayPlanPayload>
  readonly planId: string
  readonly protocol: string
  readonly source: SimulationSource
  readonly streaming: boolean
  readonly model: string | null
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

interface ResolvedReplaySuccess {
  readonly succeeded: true
  readonly requestId: string
  readonly path: string
  readonly protocol: string
  readonly source: SimulationSource
  readonly plan: ReplayPlan
  readonly timing: TimingResolution
  readonly usage: Usage | null
  readonly streaming: boolean
  readonly model: string | null
  readonly datasetEntryId: string | null
}

type ResolvedReplay = ResolvedReplaySuccess | ReplayFailure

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

interface ReplayServiceRuntime {
  onMiss: 'error' | 'nearest'
  matchThreshold: number
}

interface ResolveReplayOptions {
  readonly requestId: string
  readonly seed: string
  readonly protocol: string
  readonly source: SimulationSource
  readonly datasetName: string | null
  readonly datasetRevisionId: string | null
  readonly datasetEntryId?: string | null
  readonly timing: SimulationTiming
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

const DEFAULT_REPLAY_OPTIONS: ReplayServiceRuntime = {
  onMiss: 'error',
  matchThreshold: 0.35,
}

const PROTOCOL_DEFAULT_RESPONSE_SPECIFICATION_DIGEST = digestJson({
  kind: 'protocolDefaultResponse',
  schemaVersion: 1,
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
    PLAN_PROTOCOL_MISMATCH: '请求路径对应的协议与模拟计划不一致',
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

function simulationTiming(resolved: ResolvedReplaySuccess): SimulationPlanTiming {
  return {
    latencyMilliseconds: resolved.timing.latencyMilliseconds,
    generationSpeed: resolved.timing.generationSpeed,
    generationDurationMilliseconds: resolved.timing.generationDurationMilliseconds,
    totalDurationMilliseconds: resolved.timing.totalDurationMilliseconds,
    inputUnits: resolved.usage?.inputUnits ?? null,
    outputUnits: resolved.timing.outputUnits,
  }
}

interface ClaimedPlanContext {
  readonly protocol: string
  readonly streaming: boolean
  readonly model: string | null
}

function claimedPlanResponse(input: ReplayBeginInput, plan: SimulationPlan<ReplayPlanPayload>, context: ClaimedPlanContext): ReplaySuccess {
  const payload = plan.payload
  return {
    succeeded: true,
    requestId: plan.id,
    path: input.path,
    protocol: context.protocol,
    source: payload.source,
    plan: payload,
    streaming: context.streaming,
    model: context.model ?? payload.model,
    simulationPlanId: plan.id,
    calibrated: true,
  }
}

export function createReplayService(runtime: ReplayServiceRuntime, datasets: DatasetRevisionService) {
  const planRegistry: SimulationPlanRegistry = createSimulationPlanRegistry()

  async function resolveReplay(input: ReplayBeginInput, options: ResolveReplayOptions): Promise<ResolvedReplay> {
    const adapter = getProtocolAdapter(options.protocol)
    if (adapter === null) {
      return failure({
        requestId: options.requestId,
        path: input.path,
        protocol: options.protocol,
        status: 400,
        code: 'UNSUPPORTED_PROTOCOL',
        message: `协议「${options.protocol}」尚未在代码中注册 ProtocolAdapter`,
        model: null,
        streaming: false,
      })
    }

    const rawRequest = {
      path: input.path,
      body: input.body,
      headers: input.headers,
    }
    const request = stripMimicaiRequestControl(rawRequest)
    const observation = adapter.inspectRequest(request)
    const model = observation.model
    const streaming = observation.streaming

    if (options.source === 'emptyTask') {
      const response = adapter.buildEmptyTaskResponse(request)
      const timing: TimingResolution = {
        latencyMilliseconds: 0,
        generationSpeed: 1,
        latencyJitter: 0,
        generationSpeedJitter: 0,
        source: 'emptyTask',
        outputUnits: 0,
        generationDurationMilliseconds: 0,
        totalDurationMilliseconds: 0,
      }
      return {
        succeeded: true,
        requestId: options.requestId,
        path: input.path,
        protocol: options.protocol,
        source: 'emptyTask',
        plan: buildReplayPlan({
          source: {
            kind: 'emptyTask',
            protocol: options.protocol,
            streaming,
            response,
          },
          stream: streaming,
          timing,
        }),
        timing,
        usage: null,
        streaming,
        model,
        datasetEntryId: null,
      }
    }

    if (options.source === 'synthetic') {
      const reply = adapter.buildDefaultResponse(request)
      const replyObservation = adapter.parseResponse({
        streaming: reply.stream !== undefined,
        ...(reply.body === undefined ? {} : { body: reply.body }),
        ...(reply.stream === undefined ? {} : { stream: reply.stream }),
      })
      const timing = resolveTiming({
        defaults: options.timing,
        overrides: options.timing,
        usage: reply.usage,
        fallbackText: replyObservation.text,
        seed: options.seed,
      })
      return {
        succeeded: true,
        requestId: options.requestId,
        path: input.path,
        protocol: options.protocol,
        source: 'synthetic',
        plan: buildReplayPlan({
          source: {
            kind: 'synthetic',
            protocol: options.protocol,
            status: reply.status,
            ...(reply.body === undefined ? {} : { body: reply.body }),
            ...(reply.stream === undefined ? {} : { stream: reply.stream }),
            usage: reply.usage,
          },
          stream: streaming,
          timing,
        }),
        timing,
        usage: reply.usage,
        streaming,
        model,
        datasetEntryId: null,
      }
    }

    const match = datasets.match(
      {
        method: input.method,
        path: request.path,
        body: request.body,
        headers: request.headers,
      },
      {
        threshold: runtime.matchThreshold,
        onMiss: runtime.onMiss,
        ...(options.datasetName === null ? {} : { datasetName: options.datasetName }),
        ...(options.datasetRevisionId === null ? {} : { datasetRevisionId: options.datasetRevisionId }),
        ...(options.datasetEntryId === undefined || options.datasetEntryId === null
          ? {}
          : { entryId: options.datasetEntryId }),
        protocol: options.protocol,
        ...(observation.sessionId === null ? {} : { sessionId: observation.sessionId }),
      },
    )

    if (match === null) {
      return failure({
        requestId: options.requestId,
        path: input.path,
        protocol: options.protocol,
        status: 404,
        code: 'NO_MATCHING_ENTRY',
        message: '没有匹配到可回放的录制条目',
        model,
        streaming,
      })
    }
    const timing = resolveTiming({
      recorded: match.entry.timing,
      defaults: options.timing,
      overrides: options.timing,
      usage: match.entry.usage,
      fallbackText: adapter.parseResponse({
        streaming: match.entry.response.stream !== undefined,
        ...(match.entry.response.body === undefined ? {} : { body: match.entry.response.body }),
        ...(match.entry.response.stream === undefined ? {} : { stream: match.entry.response.stream }),
      }).text,
      seed: options.seed,
    })

    let plan: ReplayPlan
    try {
      plan = buildReplayPlan({
        source: { kind: 'datasetRevision', entry: match.entry },
        stream: streaming,
        timing,
      })
    } catch (error) {
      return failure({
        requestId: options.requestId,
        path: input.path,
        protocol: options.protocol,
        status: 409,
        code: 'STREAM_RECORDING_ONLY',
        message: error instanceof Error ? error.message : String(error),
        model,
        streaming,
      })
    }

    return {
      succeeded: true,
      requestId: options.requestId,
      path: input.path,
      protocol: match.entry.protocol,
      source: 'datasetRevision',
      plan,
      timing,
      usage: match.entry.usage,
      streaming,
      model,
      datasetEntryId: match.entry.id,
    }
  }

  async function prepare(input: ReplayPrepareInput): Promise<ReplayPrepareResult> {
    const planId = input.planId.trim()
    if (planId === '') throw new RangeError('模拟计划 ID 不能为空')

    const resolved = await resolveReplay(input, {
      requestId: planId,
      seed: input.seed,
      protocol: input.protocol,
      source: input.source,
      datasetName: input.datasetName,
      datasetRevisionId: input.datasetRevisionId,
      datasetEntryId: input.datasetEntryId ?? null,
      timing: input.timing,
    })
    if (!resolved.succeeded) {
      return {
        succeeded: false,
        status: resolved.status,
        code: resolved.code,
        message: resolved.message,
      }
    }

    const payload = toReplayPlanPayload({
      plan: resolved.plan,
      protocol: resolved.protocol,
      streaming: resolved.streaming,
      model: resolved.model,
      usage: resolved.usage,
      timing: resolved.timing,
    })
    const timing = simulationTiming(resolved)
    const prepared = planRegistry.prepare<ReplayPlanPayload>({
      id: planId,
      taskId: input.taskId,
      protocol: resolved.protocol,
      datasetEntryId: resolved.datasetEntryId,
      timingPresetId: input.timingPresetId ?? null,
      specificationDigest: input.specificationDigest,
      timing,
      payload,
      seed: input.seed,
      ...(input.timeToLiveMilliseconds === undefined ? {} : { timeToLiveMilliseconds: input.timeToLiveMilliseconds }),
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
      protocol: resolved.protocol,
      source: resolved.source,
      streaming: resolved.streaming,
      model: resolved.model,
      timing,
      expireTime: prepared.plan.expireTime,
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
        protocol: protocol.id,
        specificationDigest: PROTOCOL_DEFAULT_RESPONSE_SPECIFICATION_DIGEST,
        seed: `protocol-default-response:${planId}`,
        method: input.method,
        path: input.path,
        body: input.body,
        requestDigest: requestDigest(input.body),
        headers: input.headers,
        source: 'synthetic',
        datasetName: null,
        datasetRevisionId: null,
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
      const claimed = planRegistry.claim<ReplayPlanPayload>(planId, protocol.id, null)
      if (!claimed.succeeded) {
        return planClaimFailure(input, {
          requestId: planId,
          protocol: protocol.id,
          model: observation.model,
          streaming: observation.streaming,
          code: claimed.code,
        })
      }
      return claimedPlanResponse(input, claimed.plan, {
        protocol: protocol.id,
        streaming: observation.streaming,
        model: observation.model,
      })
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
    const claimed = planRegistry.claim<ReplayPlanPayload>(
      control.planId,
      protocol.id,
      control.taskId,
    )
    if (!claimed.succeeded) {
      return planClaimFailure(input, {
        requestId: control.planId,
        protocol: protocol.id,
        model: observation.model,
        streaming: observation.streaming,
        code: claimed.code,
      })
    }
    return claimedPlanResponse(input, claimed.plan, {
      protocol: protocol.id,
      streaming: observation.streaming,
      model: observation.model,
    })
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
  create: (ctx) => createReplayService(
    DEFAULT_REPLAY_OPTIONS,
    ctx.services.datasetRevision,
  ),
})
