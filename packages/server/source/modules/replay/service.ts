import { randomUUID } from 'node:crypto'

import { requestDigest } from '@helpers/request-identity'
import { resolveTiming } from '@helpers/timing'
import type { SimulationTiming, TimingResolution, Usage } from '@helpers/types'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type {
  SimulationPlan,
  SimulationPlanRegistry,
  SimulationPlanStatus,
  SimulationPlanTiming,
  SimulationRequestBinding,
} from '@modules/simulation'
import { createSimulationPlanRegistry } from '@modules/simulation'
import type { TimingPresetService } from '@modules/timing-preset/service'
import { timingPresetService } from '@modules/timing-preset/service'
import { runtimeConfig } from '@root/configs'
import {
  extractProtocolPlanId,
  getProtocolAdapter,
  inferProtocolFromPath,
  isSyntheticRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_GENERATION_SPEED_JITTER_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_LATENCY_JITTER_HEADER,
  MIMICAI_TIMING_PRESET_HEADER,
} from '@root/protocols'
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
  readonly query: Record<string, string | undefined>
}

export interface ReplayPrepareInput extends ReplayBeginInput {
  readonly planId: string
  readonly specificationDigest: string
  readonly seed: string
  readonly requestDigest: string
  readonly timing: SimulationTiming
  readonly timeToLiveMilliseconds?: number
}

export interface ReplayPrepareSuccess {
  readonly succeeded: true
  readonly plan: SimulationPlan<ReplayPlanPayload>
  readonly planId: string
  readonly protocol: string
  readonly source: 'datasetRevision' | 'synthetic'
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
  readonly source: 'datasetRevision' | 'synthetic'
  readonly plan: ReplayPlan
  readonly streaming: boolean
  readonly model: string | null
  readonly simulationPlanId: string | null
  readonly calibrated: boolean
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
  readonly source: 'datasetRevision' | 'synthetic'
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

interface WithPlanHeadersInput {
  readonly planId: string | null
  readonly calibrated: boolean
}

interface ReplayServiceRuntime {
  defaultLatencyMilliseconds: number
  defaultGenerationSpeed: number
  onMiss: 'error' | 'nearest'
  matchThreshold: number
}

interface ResolveReplayOptions {
  readonly requestId: string
  readonly seed: string | null
  readonly timingOverrides?: SimulationTiming
}

interface CompletePlanInput {
  readonly planId: string
  readonly succeeded: boolean
  readonly failureCode?: string
}

function header(headers: ReplayBeginInput['headers'], name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

function queryValue(query: ReplayBeginInput['query'], name: string): string | undefined {
  const value = query[name]
  return value === undefined || value.trim() === '' ? undefined : value.trim()
}

function nonNegativeNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = nonNegativeNumber(value)
  return parsed === undefined || parsed === 0 ? undefined : parsed
}

function fractionNumber(value: string | undefined): number | undefined {
  const parsed = nonNegativeNumber(value)
  return parsed === undefined ? undefined : Math.min(1, parsed)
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
      'x-mimicai-request-id': input.requestId,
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

function requestBinding(input: ReplayBeginInput, protocol: string, streaming: boolean, digest: string): SimulationRequestBinding {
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

function withPlanHeaders(plan: ReplayPlan, input: WithPlanHeadersInput): ReplayPlan {
  return {
    ...plan,
    headers: {
      ...plan.headers,
      'x-mimicai-planned': input.calibrated ? '1' : '0',
      ...(input.planId === null ? {} : { 'x-mimicai-plan-id': input.planId }),
    },
  }
}

function claimedPlanResponse(input: ReplayBeginInput, plan: SimulationPlan<ReplayPlanPayload>): ReplaySuccess {
  const payload = plan.payload
  return {
    succeeded: true,
    requestId: payload.headers['x-mimicai-request-id'] ?? plan.id,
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

export function createReplayService(runtime: ReplayServiceRuntime, datasets: DatasetRevisionService, timingPresets: TimingPresetService) {
  const cursors = new Map<string, number>()
  const planRegistry: SimulationPlanRegistry = createSimulationPlanRegistry()

  async function resolveReplay(input: ReplayBeginInput, options: ResolveReplayOptions): Promise<ResolvedReplay> {
    const { requestId, seed, timingOverrides } = options
    const datasetName = queryValue(input.query, 'dataset_name')
      ?? header(input.headers, 'x-mimicai-dataset')
    const datasetRevisionId = queryValue(input.query, 'dataset_revision_id')
      ?? header(input.headers, 'x-mimicai-dataset-revision-id')
    const entryId = queryValue(input.query, 'entry_id')
      ?? header(input.headers, 'x-mimicai-entry-id')
    const synthetic = isSyntheticRequest(input.headers)
      && datasetName === undefined
      && datasetRevisionId === undefined
    const protocolHint = queryValue(input.query, 'protocol')
      ?? header(input.headers, 'x-mimicai-protocol')
      ?? inferProtocolFromPath(input.path)?.id
      ?? null
    if (protocolHint === null) {
      return failure({
        requestId,
        path: input.path,
        protocol: null,
        status: 400,
        code: 'PROTOCOL_REQUIRED',
        message: '无法从请求路径推断协议，且请求未指定已注册协议',
        model: null,
        streaming: false,
      })
    }
    const adapter = getProtocolAdapter(protocolHint)
    if (adapter === null) {
      return failure({
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 400,
        code: 'UNSUPPORTED_PROTOCOL',
        message: `协议「${protocolHint}」尚未在代码中注册 ProtocolAdapter`,
        model: null,
        streaming: false,
      })
    }
    const observation = adapter.inspectRequest({
      path: input.path,
      body: input.body,
      headers: input.headers,
    })
    const model = observation.model
    const streaming = observation.streaming
    const sessionId = queryValue(input.query, 'session_id') ?? observation.sessionId ?? undefined

    const timingPresetName = queryValue(input.query, 'timing_preset')
      ?? header(input.headers, MIMICAI_TIMING_PRESET_HEADER)
    const timingPreset = timingPresetName === undefined
      ? null
      : await timingPresets.find(timingPresetName)
    if (timingPresetName !== undefined && timingPreset === null) {
      return failure({
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 404,
        code: 'TIMING_PRESET_NOT_FOUND',
        message: `时延预设「${timingPresetName}」不存在`,
        model,
        streaming,
      })
    }

    const latencyOverride = nonNegativeNumber(
      queryValue(input.query, 'latency_milliseconds') ?? header(input.headers, MIMICAI_LATENCY_HEADER),
    )
    const generationSpeedOverride = positiveNumber(
      queryValue(input.query, 'generation_speed') ?? header(input.headers, MIMICAI_GENERATION_SPEED_HEADER),
    )
    const latencyJitterOverride = fractionNumber(
      queryValue(input.query, 'latency_jitter') ?? header(input.headers, MIMICAI_LATENCY_JITTER_HEADER),
    )
    const generationSpeedJitterOverride = fractionNumber(
      queryValue(input.query, 'generation_speed_jitter')
      ?? header(input.headers, MIMICAI_GENERATION_SPEED_JITTER_HEADER),
    )
    const requestOverrides = latencyOverride === undefined
      && generationSpeedOverride === undefined
      && latencyJitterOverride === undefined
      && generationSpeedJitterOverride === undefined
      ? undefined
      : {
          ...(latencyOverride === undefined ? {} : { latencyMilliseconds: latencyOverride }),
          ...(generationSpeedOverride === undefined ? {} : { generationSpeed: generationSpeedOverride }),
          ...(latencyJitterOverride === undefined ? {} : { latencyJitter: latencyJitterOverride }),
          ...(generationSpeedJitterOverride === undefined
            ? {}
            : { generationSpeedJitter: generationSpeedJitterOverride }),
        }
    const overrides = timingOverrides ?? requestOverrides

    if (synthetic) {
      const reply = adapter.buildSyntheticResponse({
        path: input.path,
        body: input.body,
        headers: input.headers,
      })
      const replyObservation = adapter.parseResponse({
        streaming: reply.stream !== undefined,
        ...(reply.body === undefined ? {} : { body: reply.body }),
        ...(reply.stream === undefined ? {} : { stream: reply.stream }),
      })
      const timing = resolveTiming({
        timingPreset: timingPreset === null ? null : {
          name: timingPreset.name,
          latencyMilliseconds: timingPreset.latencyMilliseconds,
          generationSpeed: timingPreset.generationSpeed,
          latencyJitter: timingPreset.latencyJitter,
          generationSpeedJitter: timingPreset.generationSpeedJitter,
        },
        overrides,
        defaults: {
          latencyMilliseconds: runtime.defaultLatencyMilliseconds,
          generationSpeed: runtime.defaultGenerationSpeed,
          latencyJitter: 0,
          generationSpeedJitter: 0,
        },
        usage: reply.usage,
        fallbackText: replyObservation.text,
        seed: seed ?? `synthetic:${protocolHint}`,
      })
      const plan = buildReplayPlan({
        source: {
          kind: 'synthetic',
          protocol: protocolHint,
          status: reply.status,
          ...(reply.body === undefined ? {} : { body: reply.body }),
          ...(reply.stream === undefined ? {} : { stream: reply.stream }),
          usage: reply.usage,
        },
        requestId,
        stream: streaming,
        timing,
      })
      return {
        succeeded: true,
        requestId,
        path: input.path,
        protocol: protocolHint,
        source: 'synthetic',
        plan,
        timing,
        usage: reply.usage,
        streaming,
        model,
      }
    }

    const sessionKey = `${datasetRevisionId ?? datasetName ?? '*'}:${sessionId ?? ''}`
    const cursor = cursors.get(sessionKey)
    const match = datasets.match(
      { method: input.method, path: input.path, body: input.body, headers: input.headers },
      {
        threshold: runtime.matchThreshold,
        onMiss: runtime.onMiss,
        ...(datasetName === undefined ? {} : { datasetName }),
        ...(datasetRevisionId === undefined ? {} : { datasetRevisionId }),
        ...(entryId === undefined ? {} : { entryId }),
        ...(protocolHint === null ? {} : { protocol: protocolHint }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(cursor === undefined ? {} : { sessionCursor: cursor }),
      },
    )

    if (match === null) {
      return failure({
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 404,
        code: 'NO_MATCHING_ENTRY',
        message: '没有匹配到可回放的录制条目',
        model,
        streaming,
      })
    }

    if (sessionId !== undefined) cursors.set(sessionKey, match.entry.sequence)

    const timing = resolveTiming({
      timingPreset: timingPreset === null ? null : {
        name: timingPreset.name,
        latencyMilliseconds: timingPreset.latencyMilliseconds,
        generationSpeed: timingPreset.generationSpeed,
        latencyJitter: timingPreset.latencyJitter,
        generationSpeedJitter: timingPreset.generationSpeedJitter,
      },
      recorded: match.entry.timing,
      overrides,
      defaults: {
        latencyMilliseconds: runtime.defaultLatencyMilliseconds,
        generationSpeed: runtime.defaultGenerationSpeed,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
      usage: match.entry.usage,
      fallbackText: adapter.parseResponse({
        streaming: match.entry.response.stream !== undefined,
        ...(match.entry.response.body === undefined ? {} : { body: match.entry.response.body }),
        ...(match.entry.response.stream === undefined ? {} : { stream: match.entry.response.stream }),
      }).text,
      seed: seed ?? match.entry.id,
    })

    let plan: ReplayPlan
    try {
      plan = buildReplayPlan({
        source: { kind: 'datasetRevision', entry: match.entry },
        requestId,
        stream: streaming,
        timing,
      })
    } catch (error) {
      return failure({
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 409,
        code: 'STREAM_RECORDING_ONLY',
        message: error instanceof Error ? error.message : String(error),
        model,
        streaming,
      })
    }

    return {
      succeeded: true,
      requestId,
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
      timingOverrides: input.timing,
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
      plan: withPlanHeaders(resolved.plan, { planId, calibrated: true }),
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
      binding: requestBinding(input, resolved.protocol, resolved.streaming, input.requestDigest),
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
    const protocolHint = inferProtocolFromPath(input.path)?.id
      ?? queryValue(input.query, 'protocol')
      ?? header(input.headers, 'x-mimicai-protocol')
      ?? null
    const adapter = protocolHint === null ? null : getProtocolAdapter(protocolHint)
    if (protocolHint !== null && adapter !== null) {
      const planId = extractProtocolPlanId(protocolHint, {
        path: input.path,
        body: input.body,
        headers: input.headers,
      })
      if (planId !== null) {
        const observation = adapter.inspectRequest({
          path: input.path,
          body: input.body,
          headers: input.headers,
        })
        const claimed = planRegistry.claim<ReplayPlanPayload>(
          planId,
          requestBinding(
            input,
            protocolHint,
            observation.streaming,
            requestDigest(input.body),
          ),
        )
        if (!claimed.succeeded) {
          return planClaimFailure(input, {
            requestId: planId,
            protocol: protocolHint,
            model: observation.model,
            streaming: observation.streaming,
            code: claimed.code,
          })
        }
        return claimedPlanResponse(input, claimed.plan)
      }
    }

    const requestId = randomUUID()
    const resolved = await resolveReplay(input, {
      requestId,
      seed: null,
    })
    if (!resolved.succeeded) return resolved
    return {
      succeeded: true,
      requestId: resolved.requestId,
      path: resolved.path,
      protocol: resolved.protocol,
      source: resolved.source,
      plan: withPlanHeaders(resolved.plan, { planId: null, calibrated: false }),
      streaming: resolved.streaming,
      model: resolved.model,
      simulationPlanId: null,
      calibrated: false,
    }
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
  uses: [runtimeConfig, datasetRevisionService, timingPresetService] as const,
  create: (ctx) => createReplayService(
    ctx.configs.runtime,
    ctx.services.datasetRevision,
    ctx.services.timingPreset,
  ),
})
