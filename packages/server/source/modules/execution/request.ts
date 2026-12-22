import {
  buildProtocolHeaders,
  buildTaskRequest,
  parseProtocolResponse,
} from '@root/protocols'
import { requestDigest as semanticRequestDigest } from '@shared/request-identity'
import { parseSseText } from '@shared/sse'
import type { ReplayEntry } from '@shared/types'

import type { ExecutionTarget } from './types'

export interface RequestFailure {
  readonly code: string
  readonly name: string
  readonly message: string
}

export interface EmptyTaskValidation {
  readonly errorCode: string | null
  readonly issues: readonly string[]
  readonly rawUsage: Record<string, unknown> | null
  readonly usage: ReturnType<typeof parseProtocolResponse>['usage']
}

export interface EmptyTaskValidationInput {
  readonly protocol: string
  readonly streaming: boolean
  readonly headers: Record<string, string | string[] | undefined>
  readonly text: string
}

export interface RequestIdentity {
  readonly path: string
  readonly requestDigest: string
}

export interface TargetPayload {
  readonly path: string
  readonly body: Record<string, unknown>
  readonly entry: ReplayEntry | null
}

export interface ResponseUsage {
  readonly usage: ReturnType<typeof parseProtocolResponse>['usage']
  readonly rawUsage: ReturnType<typeof parseProtocolResponse>['rawUsage']
  readonly fallbackText: string
}

export function errorInfo(error: unknown, aborted: boolean): RequestFailure {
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

export function serializeBody(body: unknown): string {
  return JSON.stringify(body)
}

export function responseHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name.toLowerCase()) continue
    return Array.isArray(value) ? value.join(', ') : value ?? ''
  }
  return ''
}

export function validateEmptyTaskResponse(input: EmptyTaskValidationInput): EmptyTaskValidation {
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
    return {
      errorCode: issues[0] ?? null,
      issues,
      rawUsage: observation.rawUsage,
      usage: observation.usage,
    }
  } catch {
    issues.push('PROBE_BODY_INVALID')
  }

  return {
    errorCode: issues[0] ?? null,
    issues,
    rawUsage: null,
    usage: null,
  }
}

export function baseHeaders(target: ExecutionTarget, accept: string, apiKey = target.apiKey): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    'user-agent': 'mimicai-executor/0.2',
    ...buildProtocolHeaders(target.requestProtocol, {
      apiKey,
      streaming: target.streaming,
    }),
  }
}

export function payloadForTarget(target: ExecutionTarget, entries: readonly ReplayEntry[], index: number): TargetPayload {
  const entry = entries.length === 0 ? null : entries[index % entries.length] ?? null
  const payload = buildTaskRequest(target.requestProtocol, {
    model: target.model,
    streaming: target.streaming,
    prompt: target.prompt,
    sourceBody: entry === null ? null : bodyRecord(entry.request.body),
    recordedPath: entry?.request.path ?? null,
  })
  return { ...payload, entry }
}

export function executionRequestIdentity(target: ExecutionTarget, entries: readonly ReplayEntry[], requestIndex: number): RequestIdentity {
  const payload = payloadForTarget(target, entries, requestIndex)
  return {
    path: payload.path,
    requestDigest: semanticRequestDigest(payload.body),
  }
}

export function usageOfResponse(protocol: string, streaming: boolean, text: string): ResponseUsage {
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
      rawUsage: observation.rawUsage,
      fallbackText: observation.text || text,
    }
  } catch {
    return { usage: null, rawUsage: null, fallbackText: text }
  }
}
