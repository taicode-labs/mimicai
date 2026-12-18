import { randomUUID } from 'node:crypto'

import { requestDigest } from '@helpers/request-identity'
import { resolveTiming } from '@helpers/timing'
import type { SimulationTiming, TimingResolution, Usage } from '@helpers/types'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import { ExperimentSpecificationDefinitionSchema } from '@modules/experiment/schema'
import type {
  SimulationPlan,
  SimulationPlanRegistry,
  SimulationPlanStatus,
  SimulationPlanTiming,
  SimulationRequestBinding,
  SimulationSource,
} from '@modules/simulation'
import { createSimulationPlanRegistry } from '@modules/simulation'
import { runtimeConfig } from '@root/configs'
import {
  getProtocolAdapter,
  inferProtocolFromPath,
} from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { BUILTIN_UNKNOWN_MONITOR_ID } from '@root/stores/database/seeds/builtin-monitors'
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
  readonly expiresTimeMilliseconds: number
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
  readonly timing: SimulationTiming
}

interface CompletePlanInput {
  readonly planId: string
  readonly succeeded: boolean
  readonly failureCode?: string
}

interface DefaultReplayConfiguration {
  readonly specificationDigest: string
  readonly source: SimulationSource
  readonly datasetName: string | null
  readonly datasetRevisionId: string | null
  readonly timing: SimulationTiming
}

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
    PLAN_EXPIRED: '请求关联的模拟计划已过期',
    PLAN_ALREADY_USED: '请求关联的模拟计划已被使用',
    PLAN_BINDING_MISMATCH: '请求内容与模拟计划绑定的请求不一致',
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

function requestBinding(input: Pick<ReplayBeginInput, 'method' | 'path'>, protocol: string, streaming: boolean, digest: string): SimulationRequestBinding {
  return {
    protocol,
    method: input.method.toUpperCase(),
    path: input.path,
    streaming,
    requestDigest: digest,
  }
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

function claimedPlanResponse(input: ReplayBeginInput, plan: SimulationPlan<ReplayPlanPayload>): ReplaySuccess {
  const payload = plan.payload
  return {
    succeeded: true,
    requestId: plan.id,
    path: input.path,
    protocol: payload.protocol,
    source: payload.source,
    plan: payload,
    streaming: payload.streaming,
    model: payload.model,
    simulationPlanId: plan.id,
    calibrated: true,
  }
}

export function createReplayService(runtime: ReplayServiceRuntime, datasets: DatasetRevisionService, db: Database) {
  const cursors = new Map<string, number>()
  const planRegistry: SimulationPlanRegistry = createSimulationPlanRegistry()

  async function defaultReplayConfiguration(): Promise<DefaultReplayConfiguration | null> {
    const row = await db.monitor.findUnique({
      where: { id: BUILTIN_UNKNOWN_MONITOR_ID },
      include: {
        experimentSpecification: {
          include: {
            datasetRevision: {
              include: { dataset: true },
            },
          },
        },
      },
    })
    if (row === null) return null
    const specification = row.experimentSpecification
    const definition = ExperimentSpecificationDefinitionSchema.parse({
      gatewayEndpointId: specification.gatewayEndpointId,
      datasetRevisionId: specification.datasetRevisionId,
      requestConfiguration: specification.requestConfiguration,
      executionConfiguration: specification.executionConfiguration,
      measurementConfiguration: specification.measurementConfiguration,
    })
    return {
      specificationDigest: specification.digest,
      source: definition.datasetRevisionId === null ? 'synthetic' : 'datasetRevision',
      datasetName: specification.datasetRevision?.dataset.name ?? null,
      datasetRevisionId: definition.datasetRevisionId,
      timing: {
        latencyMilliseconds: definition.measurementConfiguration.expectedLatencyMilliseconds,
        generationSpeed: definition.measurementConfiguration.expectedGenerationSpeed,
        latencyJitter: definition.measurementConfiguration.expectedLatencyJitter,
        generationSpeedJitter: definition.measurementConfiguration.expectedGenerationSpeedJitter,
      },
    }
  }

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
    const stripped = adapter.planReference.strip(rawRequest)
    const request = {
      path: stripped.path,
      body: stripped.body,
      headers: stripped.headers ?? input.headers,
    }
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
      }
    }

    if (options.source === 'synthetic') {
      const reply = adapter.buildSyntheticResponse(request)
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
      }
    }

    const sessionId = observation.sessionId
    const sessionKey = `${options.datasetRevisionId ?? options.datasetName ?? '*'}:${sessionId ?? ''}`
    const cursor = cursors.get(sessionKey)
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
        protocol: options.protocol,
        ...(sessionId === null ? {} : { sessionId }),
        ...(cursor === undefined ? {} : { sessionCursor: cursor }),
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
    if (sessionId !== null) cursors.set(sessionKey, match.entry.sequence)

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
      specificationDigest: input.specificationDigest,
      binding: requestBinding(
        input,
        resolved.protocol,
        resolved.streaming,
        input.requestDigest,
      ),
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
      expiresTimeMilliseconds: prepared.plan.expiresTimeMilliseconds,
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
    const reference = adapter.planReference.extract(rawRequest)
    if (reference === null) {
      const fallback = await defaultReplayConfiguration()
      if (fallback === null) {
        return failure({
          requestId: randomUUID(),
          path: input.path,
          protocol: protocol.id,
          status: 503,
          code: 'DEFAULT_REPLAY_UNAVAILABLE',
          message: '内置“未知网关”监控尚未初始化，无法处理未绑定任务的请求',
          model: adapter.inspectRequest(rawRequest).model,
          streaming: adapter.inspectRequest(rawRequest).streaming,
        })
      }
      const planId = randomUUID()
      const prepared = await prepare({
        planId,
        protocol: protocol.id,
        specificationDigest: fallback.specificationDigest,
        seed: `unknown-gateway:${planId}`,
        method: input.method,
        path: input.path,
        body: input.body,
        requestDigest: requestDigest(input.body),
        headers: input.headers,
        source: fallback.source,
        datasetName: fallback.datasetName,
        datasetRevisionId: fallback.datasetRevisionId,
        timing: fallback.timing,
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
      const claimed = planRegistry.claim<ReplayPlanPayload>(
        planId,
        requestBinding(
          input,
          protocol.id,
          observation.streaming,
          requestDigest(input.body),
        ),
      )
      if (!claimed.succeeded) {
        return planClaimFailure(input, {
          requestId: planId,
          protocol: protocol.id,
          model: observation.model,
          streaming: observation.streaming,
          code: claimed.code,
        })
      }
      return claimedPlanResponse(input, claimed.plan)
    }

    const request = adapter.planReference.strip(rawRequest)
    const observation = adapter.inspectRequest(request)
    const claimed = planRegistry.claim<ReplayPlanPayload>(
      reference.planId,
      requestBinding(
        input,
        protocol.id,
        observation.streaming,
        requestDigest(request.body),
      ),
    )
    if (!claimed.succeeded) {
      return planClaimFailure(input, {
        requestId: reference.planId,
        protocol: protocol.id,
        model: observation.model,
        streaming: observation.streaming,
        code: claimed.code,
      })
    }
    return claimedPlanResponse(input, claimed.plan)
  }

  function completePlan(input: CompletePlanInput): boolean {
    return planRegistry.complete({
      id: input.planId,
      succeeded: input.succeeded,
      completedTimeMilliseconds: Date.now(),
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
  uses: [runtimeConfig, datasetRevisionService, databaseStore] as const,
  create: (ctx) => createReplayService(
    ctx.configs.runtime,
    ctx.services.datasetRevision,
    ctx.stores.database,
  ),
})
