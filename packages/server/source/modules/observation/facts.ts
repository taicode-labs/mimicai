import type { ExecutedRequest } from '@modules/execution'
import type { MeasurementIssue } from '@modules/measurement'
import { digestJson } from '@modules/simulation'
import type { Prisma } from '@prisma/generated/client'

export interface ObservationEventFact {
  readonly kind: string
  readonly atMs: number
  readonly wallTime: Date
  readonly bytes: number | null
  readonly outputUnits: number | null
}

export interface ObservationPlanFacts {
  readonly planId: string
  readonly planDigest: string
  readonly planProtocol: string
  readonly planSource: string
  readonly planStreaming: boolean
  readonly planAssociationValid: boolean
  readonly planTiming: Prisma.InputJsonValue
  readonly planExpiresAtMs: number
}

interface ObservationEventInput {
  readonly bytes?: number | null
  readonly outputUnits?: number | null
}

const DUPLICATED_DETAIL_KEYS = new Set([
  'observationContext',
  'contextDigest',
  'requestShapeDigest',
  'requestDigest',
  'plan',
  'planAssociationValid',
  'planProtocol',
  'planSource',
  'plannedLatencyMs',
  'plannedTimingMs',
  'responseHeadersMs',
  'firstByteMs',
  'firstContentMs',
  'lastChunkMs',
  'latencySource',
  'issues',
])

function finiteTiming(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function event(result: ExecutedRequest, kind: string, atMs: number | null, input: ObservationEventInput = {}): ObservationEventFact | null {
  if (atMs === null || !Number.isFinite(atMs) || atMs < 0) return null
  return {
    kind,
    atMs,
    wallTime: new Date(result.startedTime.getTime() + atMs),
    bytes: input.bytes ?? null,
    outputUnits: input.outputUnits ?? null,
  }
}

export function observationPlanFacts(result: ExecutedRequest): ObservationPlanFacts | null {
  if (result.plan === null) return null
  return {
    planId: result.plan.id,
    planDigest: digestJson(result.plan.immutablePlan),
    planProtocol: result.plan.protocol,
    planSource: result.plan.source,
    planStreaming: result.plan.streaming,
    planAssociationValid: result.plan.associationValid,
    planTiming: result.plan.timing as unknown as Prisma.InputJsonValue,
    planExpiresAtMs: result.plan.expiresAtMs,
  }
}

export function observationEvents(result: ExecutedRequest): ObservationEventFact[] {
  const responseHeadersMs = observationResponseHeadersMs(result)
  return [
    event(result, 'response_headers', responseHeadersMs),
    event(result, 'first_byte', result.firstByteMs),
    event(result, 'first_content', result.firstContentMs),
    event(result, 'last_chunk', result.lastChunkMs, { bytes: result.responseBytes }),
    event(result, 'response_complete', result.totalDurationMs, {
      bytes: result.responseBytes,
      outputUnits: result.outputUnits,
    }),
  ].filter((item): item is ObservationEventFact => item !== null)
}

export function observationResponseHeadersMs(result: ExecutedRequest): number | null {
  return finiteTiming(result.details.responseHeadersMs)
}

export function observationMetadata(result: ExecutedRequest, extra: Record<string, unknown> = {}): Prisma.InputJsonValue | undefined {
  const metadata: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(result.details)) {
    if (DUPLICATED_DETAIL_KEYS.has(key) || value === undefined) continue
    metadata[key] = value
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) metadata[key] = value
  }
  return Object.keys(metadata).length === 0
    ? undefined
    : metadata as Prisma.InputJsonValue
}

export function observationIssues(result: ExecutedRequest): Prisma.InputJsonValue {
  return result.issues.map((issue) => ({
    code: issue.code,
    severity: issue.severity,
    ...(issue.message === undefined ? {} : { message: issue.message }),
  })) as unknown as Prisma.InputJsonValue
}

export function metadataRecord(value: Prisma.JsonValue | null): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function issuesOf(value: Prisma.JsonValue): MeasurementIssue[] {
  if (!Array.isArray(value)) return []
  const issues: MeasurementIssue[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    if (
      typeof record.code !== 'string'
      || (record.severity !== 'warning' && record.severity !== 'error')
    ) {
      continue
    }
    issues.push({
      code: record.code,
      severity: record.severity,
      ...(typeof record.message === 'string' ? { message: record.message } : {}),
    })
  }
  return issues
}
