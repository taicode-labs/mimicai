import { randomUUID } from 'node:crypto'

import type { MatchResult } from '@helpers/matcher'
import { requestModel, requestSessionId, requestStream } from '@helpers/matcher'
import { resolveTiming } from '@helpers/timing'
import type { ReplayEntry } from '@helpers/types'
import { extractResponseText } from '@helpers/usage'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import { runtimeConfig } from '@root/configs'
import {
  buildSyntheticResponse,
  inferProtocolFromPath,
  isSyntheticRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_PROFILE_HEADER,
} from '@root/protocols'
import { defineService } from '@taicode/common-server'

import type { ReplayPlan } from './plan'
import { buildReplayPlan } from './plan'

export type ReplayService = ReturnType<typeof createReplayService>

export interface ReplayBeginInput {
  method: string
  path: string
  body: unknown
  headers: Record<string, string | string[] | undefined>
  query: Record<string, string | undefined>
}

export interface ReplaySuccess {
  ok: true
  requestId: string
  path: string
  protocol: string
  source: 'cassette' | 'synthetic'
  entry: ReplayEntry | null
  match: MatchResult | null
  plan: ReplayPlan
  streaming: boolean
  model: string | null
}

export interface ReplayFailure {
  ok: false
  requestId: string
  path: string
  protocol: string | null
  status: number
  headers: Record<string, string>
  body: string
  code: string
  message: string
  model: string | null
  streaming: boolean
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
) {
  const cursors = new Map<string, number>()

  async function begin(input: ReplayBeginInput): Promise<ReplayBeginResult> {
    const requestId = randomUUID()
    const model = requestModel(input.body)
    const streaming = requestStream(input.body, input.headers)
    const cassetteName = queryValue(input.query, 'cassette') ?? header(input.headers, 'x-mimicai-cassette')
    const entryId = queryValue(input.query, 'entry') ?? header(input.headers, 'x-mimicai-entry')
    const synthetic = isSyntheticRequest(input.headers) && cassetteName === undefined
    const protocolHint = queryValue(input.query, 'protocol')
      ?? header(input.headers, 'x-mimicai-protocol')
      ?? inferProtocolFromPath(input.path)?.id
      ?? null
    const sessionId = queryValue(input.query, 'session') ?? requestSessionId({ method: input.method, path: input.path, body: input.body, headers: input.headers })

    const profileName = queryValue(input.query, 'profile') ?? header(input.headers, MIMICAI_PROFILE_HEADER)
    const profile = profileName === undefined ? null : await profiles.find(profileName)
    if (profileName !== undefined && profile === null) {
      return {
        ok: false,
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: errorBody('TIMING_PROFILE_NOT_FOUND', `时延预设「${profileName}」不存在`),
        code: 'TIMING_PROFILE_NOT_FOUND',
        message: `时延预设「${profileName}」不存在`,
        model,
        streaming,
      }
    }

    const latencyOverride = positiveNumber(
      queryValue(input.query, 'latency_ms') ?? header(input.headers, MIMICAI_LATENCY_HEADER),
    )
    const generationSpeedOverride = positiveNumber(
      queryValue(input.query, 'generation_speed') ?? header(input.headers, MIMICAI_GENERATION_SPEED_HEADER),
    )
    const overrides = latencyOverride === undefined && generationSpeedOverride === undefined
      ? undefined
      : {
          ...(latencyOverride === undefined ? {} : { latencyMs: latencyOverride }),
          ...(generationSpeedOverride === undefined ? {} : { generationSpeed: generationSpeedOverride }),
        }

    if (synthetic) {
      if (protocolHint === null) {
        const message = '无法从请求路径推断协议，不能合成通用 Prompt 回放'
        return {
          ok: false,
          requestId,
          path: input.path,
          protocol: null,
          status: 400,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-mimicai-request-id': requestId,
          },
          body: errorBody('PROTOCOL_REQUIRED', message),
          code: 'PROTOCOL_REQUIRED',
          message,
          model,
          streaming,
        }
      }
      const reply = buildSyntheticResponse(protocolHint, {
        path: input.path,
        body: input.body,
        headers: input.headers,
      })
      if (reply === null) {
        const message = `协议「${protocolHint}」未注册通用回放适配器`
        return {
          ok: false,
          requestId,
          path: input.path,
          protocol: protocolHint,
          status: 400,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-mimicai-request-id': requestId,
          },
          body: errorBody('UNSUPPORTED_PROTOCOL', message),
          code: 'UNSUPPORTED_PROTOCOL',
          message,
          model,
          streaming,
        }
      }
      const timing = resolveTiming({
        profile: profile === null ? null : {
          name: profile.name,
          latencyMs: profile.latencyMs,
          generationSpeed: profile.generationSpeed,
          latencyJitter: profile.latencyJitter,
          generationSpeedJitter: profile.generationSpeedJitter,
        },
        overrides,
        defaults: {
          latencyMs: runtime.defaultLatencyMs,
          generationSpeed: runtime.defaultGenerationSpeed,
          latencyJitter: 0,
          generationSpeedJitter: 0,
        },
        usage: reply.usage,
        fallbackText: extractResponseText(reply.body),
        seed: `synthetic:${protocolHint}`,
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
        requestPath: input.path,
        requestBody: input.body,
        requestId,
        stream: streaming,
        timing,
      })
      return {
        ok: true,
        requestId,
        path: input.path,
        protocol: protocolHint,
        source: 'synthetic',
        entry: null,
        match: null,
        plan,
        streaming,
        model,
      }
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
        path: input.path,
        protocol: protocolHint,
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-mimicai-request-id': requestId },
        body: errorBody('NO_MATCHING_ENTRY', message),
        code: 'NO_MATCHING_ENTRY',
        message,
        model,
        streaming,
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
        source: { kind: 'cassette', entry: match.entry },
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
        path: input.path,
        protocol: protocolHint,
        status: 409,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-mimicai-request-id': requestId },
        body: errorBody('STREAM_RECORDING_ONLY', message),
        code: 'STREAM_RECORDING_ONLY',
        message,
        model,
        streaming,
      }
    }

    return {
      ok: true,
      requestId,
      path: input.path,
      protocol: match.entry.protocol,
      source: 'cassette',
      entry: match.entry,
      match,
      plan,
      streaming,
      model,
    }
  }

  return {
    begin,
    async dispose() {},
  }
}

export const replayService = defineService({
  name: 'replay',
  uses: [runtimeConfig, cassetteService, profileService] as const,
  create: (ctx) => createReplayService(
    ctx.configs.runtime,
    ctx.services.cassette,
    ctx.services.profile,
  ),
})
