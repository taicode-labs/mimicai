import { randomUUID } from 'node:crypto'

import type { MatchResult } from '@helpers/matcher'
import { requestModel, requestSessionId, requestStream } from '@helpers/matcher'
import { resolveTiming } from '@helpers/timing'
import type { ReplayEntry, TimingResolution } from '@helpers/types'
import { extractResponseText } from '@helpers/usage'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import { runtimeConfig } from '@root/configs'
import { inferProtocolFromPath } from '@root/protocols'
import { defineService } from '@taicode/common-server'

import type { ObservationService } from './observation'
import { observationService } from './observation'
import type { ReplayPlan } from './plan'
import { buildReplayPlan } from './plan'

export type ReplayService = ReturnType<typeof createReplayService>

export interface ReplayBeginInput {
  method: string
  path: string
  body: unknown
  headers: Record<string, string | string[] | undefined>
  query: Record<string, string | undefined>
  clientIp: string | null
  userAgent: string | null
}

export interface ReplaySuccess {
  ok: true
  requestId: string
  startedAt: Date
  path: string
  protocol: string
  entry: ReplayEntry
  match: MatchResult
  plan: ReplayPlan
  streaming: boolean
  model: string | null
  clientIp: string | null
  userAgent: string | null
}

export interface ReplayFailure {
  ok: false
  requestId: string
  startedAt: Date
  path: string
  protocol: string | null
  status: number
  headers: Record<string, string>
  body: string
  code: string
  message: string
  model: string | null
  streaming: boolean
  clientIp: string | null
  userAgent: string | null
  cassetteName: string | null
}

export type ReplayBeginResult = ReplaySuccess | ReplayFailure

function header(headers: ReplayBeginInput['headers'], name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

function queryValue(query: ReplayBeginInput['query'], name: string): string | undefined {
  const value = query[name]
  return value === undefined || value.trim() === '' ? undefined : value.trim()
}

function positiveNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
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

export function createReplayService(
  runtime: {
    defaultLatencyMs: number
    defaultGenerationSpeed: number
    onMiss: 'error' | 'nearest'
    matchThreshold: number
  },
  cassettes: CassetteService,
  profiles: ProfileService,
  observations: ObservationService,
) {
  const cursors = new Map<string, number>()

  async function begin(input: ReplayBeginInput): Promise<ReplayBeginResult> {
    const requestId = randomUUID()
    const startedAt = new Date()
    const model = requestModel(input.body)
    const streaming = requestStream(input.body, input.headers)
    const cassetteName = queryValue(input.query, 'cassette') ?? header(input.headers, 'x-mimicai-cassette')
    const entryId = queryValue(input.query, 'entry') ?? header(input.headers, 'x-mimicai-entry')
    const protocolHint = queryValue(input.query, 'protocol')
      ?? header(input.headers, 'x-mimicai-protocol')
      ?? inferProtocolFromPath(input.path)?.id
      ?? null
    const sessionId = queryValue(input.query, 'session') ?? requestSessionId({ method: input.method, path: input.path, body: input.body, headers: input.headers })

    const profileName = queryValue(input.query, 'profile') ?? header(input.headers, 'x-mimicai-profile')
    const profile = profileName === undefined ? null : await profiles.find(profileName)
    if (profileName !== undefined && profile === null) {
      return {
        ok: false,
        requestId,
        startedAt,
        path: input.path,
        protocol: protocolHint,
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: errorBody('TIMING_PROFILE_NOT_FOUND', `时延预设「${profileName}」不存在`),
        code: 'TIMING_PROFILE_NOT_FOUND',
        message: `时延预设「${profileName}」不存在`,
        model,
        streaming,
        clientIp: input.clientIp,
        userAgent: input.userAgent,
        cassetteName: cassetteName ?? null,
      }
    }

    const latencyOverride = positiveNumber(
      queryValue(input.query, 'latency_ms') ?? header(input.headers, 'x-mimicai-latency-ms'),
    )
    const generationSpeedOverride = positiveNumber(
      queryValue(input.query, 'generation_speed') ?? header(input.headers, 'x-mimicai-generation-speed'),
    )
    const overrides = latencyOverride === undefined && generationSpeedOverride === undefined
      ? undefined
      : {
          ...(latencyOverride === undefined ? {} : { latencyMs: latencyOverride }),
          ...(generationSpeedOverride === undefined ? {} : { generationSpeed: generationSpeedOverride }),
        }

    const sessionKey = `${cassetteName ?? '*'}:${sessionId ?? ''}`
    const cursor = cursors.get(sessionKey)
    const match = cassettes.match(
      { method: input.method, path: input.path, body: input.body, headers: input.headers },
      {
        threshold: runtime.matchThreshold,
        onMiss: runtime.onMiss,
        ...(cassetteName === undefined ? {} : { cassetteName }),
        ...(entryId === undefined ? {} : { entryId }),
        ...(protocolHint === null ? {} : { protocol: protocolHint }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(cursor === undefined ? {} : { sessionCursor: cursor }),
      },
    )

    if (match === null) {
      const message = '没有匹配到可回放的录制条目'
      return {
        ok: false,
        requestId,
        startedAt,
        path: input.path,
        protocol: protocolHint,
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-mimicai-request-id': requestId },
        body: errorBody('NO_MATCHING_ENTRY', message),
        code: 'NO_MATCHING_ENTRY',
        message,
        model,
        streaming,
        clientIp: input.clientIp,
        userAgent: input.userAgent,
        cassetteName: cassetteName ?? null,
      }
    }

    if (sessionId !== undefined) cursors.set(sessionKey, match.entry.sequence)

    const timing = resolveTiming({
      profile: profile === null ? null : {
        name: profile.name,
        latencyMs: profile.latencyMs,
        generationSpeed: profile.generationSpeed,
        latencyJitter: profile.latencyJitter,
        generationSpeedJitter: profile.generationSpeedJitter,
      },
      recorded: match.entry.timing,
      overrides,
      defaults: {
        latencyMs: runtime.defaultLatencyMs,
        generationSpeed: runtime.defaultGenerationSpeed,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
      usage: match.entry.usage,
      fallbackText: extractResponseText(match.entry.response.body),
      seed: match.entry.id,
    })

    let plan: ReplayPlan
    try {
      plan = buildReplayPlan({
        entry: match.entry,
        requestPath: input.path,
        requestBody: input.body,
        requestId,
        stream: streaming,
        timing,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        requestId,
        startedAt,
        path: input.path,
        protocol: protocolHint,
        status: 409,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-mimicai-request-id': requestId },
        body: errorBody('STREAM_RECORDING_ONLY', message),
        code: 'STREAM_RECORDING_ONLY',
        message,
        model,
        streaming,
        clientIp: input.clientIp,
        userAgent: input.userAgent,
        cassetteName: cassetteName ?? null,
      }
    }

    return {
      ok: true,
      requestId,
      startedAt,
      path: input.path,
      protocol: match.entry.protocol,
      entry: match.entry,
      match,
      plan,
      streaming,
      model,
      clientIp: input.clientIp,
      userAgent: input.userAgent,
    }
  }

  function complete(
    result: ReplaySuccess,
    metrics: { latencyMs: number | null; totalMs: number; httpStatus: number },
  ): void {
    const outputTokens = result.plan.timing.outputTokens
    const generationMs = metrics.latencyMs === null ? null : metrics.totalMs - metrics.latencyMs
    const generationSpeed = generationMs !== null && generationMs > 0
      ? outputTokens / (generationMs / 1000)
      : null
    const throughputSpeed = metrics.totalMs > 0
      ? outputTokens / (metrics.totalMs / 1000)
      : null
    const now = new Date()
    observations.record({
      requestId: result.requestId,
      startTime: result.startedAt,
      endTime: now,
      method: 'POST',
      path: result.path,
      model: result.model,
      protocol: result.protocol,
      streaming: result.streaming,
      cassetteId: result.entry.cassetteId,
      cassetteName: result.entry.cassetteName,
      entryId: result.entry.id,
      matchScore: result.match.score,
      matchMode: result.match.mode,
      status: 'success',
      httpStatus: metrics.httpStatus,
      latencyMs: metrics.latencyMs,
      totalMs: metrics.totalMs,
      outputTokens,
      generationSpeed,
      throughputSpeed,
      clientIp: result.clientIp,
      userAgent: result.userAgent,
      errorCode: null,
    })
  }

  function fail(result: ReplayFailure, httpStatus = result.status, errorCode = result.code): void {
    const now = new Date()
    observations.record({
      requestId: result.requestId,
      startTime: result.startedAt,
      endTime: now,
      method: 'POST',
      path: result.path,
      model: result.model,
      protocol: result.protocol,
      streaming: result.streaming,
      cassetteId: null,
      cassetteName: result.cassetteName,
      entryId: null,
      matchScore: null,
      matchMode: null,
      status: errorCode === 'NO_MATCHING_ENTRY' ? 'miss' : 'error',
      httpStatus,
      latencyMs: null,
      totalMs: now.getTime() - result.startedAt.getTime(),
      outputTokens: null,
      generationSpeed: null,
      throughputSpeed: null,
      clientIp: result.clientIp,
      userAgent: result.userAgent,
      errorCode,
    })
  }

  function timingEstimate(plan: ReplayPlan): TimingResolution {
    return plan.timing
  }

  return {
    begin,
    complete,
    fail,
    timingEstimate,
    async dispose() {},
  }
}

export const replayService = defineService({
  name: 'replay',
  uses: [runtimeConfig, cassetteService, profileService, observationService] as const,
  create: (ctx) => createReplayService(
    ctx.configs.runtime,
    ctx.services.cassette,
    ctx.services.profile,
    ctx.services.observation,
  ),
})
