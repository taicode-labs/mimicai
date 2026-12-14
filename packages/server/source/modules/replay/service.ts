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
    defaultTtftMs: number
    defaultTps: number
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
    const sessionId = queryValue(input.query, 'session') ?? requestSessionId({ method: input.method, path: input.path, body: input.body, headers: input.headers })

    const profileName = queryValue(input.query, 'profile') ?? header(input.headers, 'x-mimicai-profile')
    const profile = profileName === undefined ? null : await profiles.find(profileName)
    if (profileName !== undefined && profile === null) {
      return {
        ok: false,
        requestId,
        startedAt,
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: errorBody('TIMING_PROFILE_NOT_FOUND', `Timing profile「${profileName}」不存在`),
        code: 'TIMING_PROFILE_NOT_FOUND',
        message: `Timing profile「${profileName}」不存在`,
        model,
        streaming,
        clientIp: input.clientIp,
        userAgent: input.userAgent,
        cassetteName: cassetteName ?? null,
      }
    }

    const ttftOverride = positiveNumber(queryValue(input.query, 'ttft_ms') ?? header(input.headers, 'x-mimicai-ttft-ms'))
    const tpsOverride = positiveNumber(queryValue(input.query, 'tps') ?? header(input.headers, 'x-mimicai-tps'))
    const overrides = ttftOverride === undefined && tpsOverride === undefined
      ? undefined
      : {
          ...(ttftOverride === undefined ? {} : { ttftMs: ttftOverride }),
          ...(tpsOverride === undefined ? {} : { tps: tpsOverride }),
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
        ttftMs: profile.ttftMs,
        tps: profile.tps,
        ttftJitter: profile.ttftJitter,
        tpsJitter: profile.tpsJitter,
      },
      recorded: match.entry.timing,
      overrides,
      defaults: {
        ttftMs: runtime.defaultTtftMs,
        tps: runtime.defaultTps,
        ttftJitter: 0,
        tpsJitter: 0,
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
    metrics: { ttftMs: number | null; totalMs: number; httpStatus: number },
  ): void {
    const outputTokens = result.plan.timing.outputTokens
    const generationMs = metrics.ttftMs === null ? null : metrics.totalMs - metrics.ttftMs
    const actualTps = generationMs !== null && generationMs > 0 ? outputTokens / (generationMs / 1000) : null
    const now = new Date()
    observations.record({
      requestId: result.requestId,
      startTime: result.startedAt,
      endTime: now,
      method: 'POST',
      path: result.entry.request.path,
      model: result.model,
      streaming: result.streaming,
      cassetteId: result.entry.cassetteId,
      cassetteName: result.entry.cassetteName,
      entryId: result.entry.id,
      matchScore: result.match.score,
      matchMode: result.match.mode,
      status: 'success',
      httpStatus: metrics.httpStatus,
      ttftMs: metrics.ttftMs,
      totalMs: metrics.totalMs,
      outputTokens,
      tps: actualTps,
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
      path: '/v1/*',
      model: result.model,
      streaming: result.streaming,
      cassetteId: null,
      cassetteName: result.cassetteName,
      entryId: null,
      matchScore: null,
      matchMode: null,
      status: errorCode === 'NO_MATCHING_ENTRY' ? 'miss' : 'error',
      httpStatus,
      ttftMs: null,
      totalMs: now.getTime() - result.startedAt.getTime(),
      outputTokens: null,
      tps: null,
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
