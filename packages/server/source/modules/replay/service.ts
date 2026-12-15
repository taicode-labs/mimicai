import { randomUUID } from 'node:crypto'

import type { MatchResult } from '@helpers/matcher'
import { resolveTiming } from '@helpers/timing'
import type { ReplayEntry } from '@helpers/types'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import { runtimeConfig } from '@root/configs'
import {
  getProtocolAdapter,
  inferProtocolFromPath,
  isSyntheticRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_GENERATION_SPEED_JITTER_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_LATENCY_JITTER_HEADER,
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
    const cassetteName = queryValue(input.query, 'cassette') ?? header(input.headers, 'x-mimicai-cassette')
    const entryId = queryValue(input.query, 'entry') ?? header(input.headers, 'x-mimicai-entry')
    const synthetic = isSyntheticRequest(input.headers) && cassetteName === undefined
    const protocolHint = queryValue(input.query, 'protocol')
      ?? header(input.headers, 'x-mimicai-protocol')
      ?? inferProtocolFromPath(input.path)?.id
      ?? null
    if (protocolHint === null) {
      const message = '无法从请求路径推断协议，且请求未指定已注册协议'
      return {
        ok: false,
        requestId,
        path: input.path,
        protocol: null,
        status: 400,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: errorBody('PROTOCOL_REQUIRED', message),
        code: 'PROTOCOL_REQUIRED',
        message,
        model: null,
        streaming: false,
      }
    }
    const adapter = getProtocolAdapter(protocolHint)
    if (adapter === null) {
      const message = `协议「${protocolHint}」尚未在代码中注册 ProtocolAdapter`
      return {
        ok: false,
        requestId,
        path: input.path,
        protocol: protocolHint,
        status: 400,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: errorBody('UNSUPPORTED_PROTOCOL', message),
        code: 'UNSUPPORTED_PROTOCOL',
        message,
        model: null,
        streaming: false,
      }
    }
    const observation = adapter.inspectRequest({
      path: input.path,
      body: input.body,
      headers: input.headers,
    })
    const model = observation.model
    const streaming = observation.streaming
    const sessionId = queryValue(input.query, 'session') ?? observation.sessionId ?? undefined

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

    const latencyOverride = nonNegativeNumber(
      queryValue(input.query, 'latency_ms') ?? header(input.headers, MIMICAI_LATENCY_HEADER),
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
    const overrides = latencyOverride === undefined
      && generationSpeedOverride === undefined
      && latencyJitterOverride === undefined
      && generationSpeedJitterOverride === undefined
      ? undefined
      : {
          ...(latencyOverride === undefined ? {} : { latencyMs: latencyOverride }),
          ...(generationSpeedOverride === undefined ? {} : { generationSpeed: generationSpeedOverride }),
          ...(latencyJitterOverride === undefined ? {} : { latencyJitter: latencyJitterOverride }),
          ...(generationSpeedJitterOverride === undefined
            ? {}
            : { generationSpeedJitter: generationSpeedJitterOverride }),
        }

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
        fallbackText: replyObservation.text,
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
      fallbackText: adapter.parseResponse({
        streaming: match.entry.response.stream !== undefined,
        ...(match.entry.response.body === undefined ? {} : { body: match.entry.response.body }),
        ...(match.entry.response.stream === undefined ? {} : { stream: match.entry.response.stream }),
      }).text,
      seed: match.entry.id,
    })

    let plan: ReplayPlan
    try {
      plan = buildReplayPlan({
        source: { kind: 'cassette', entry: match.entry },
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
