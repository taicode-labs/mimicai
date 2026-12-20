import type { ExecutedRequest } from '@modules/execution'
import type { MeasurementIssue } from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import { digestJson } from '@shared/canonical-json'

export interface ObservationEventFact {
  readonly kind: string
  readonly elapsedMilliseconds: number
  readonly wallTime: Date
  readonly bytes: number | null
  readonly outputUnits: number | null
}

export interface ObservationPlanFacts {
  readonly planId: string
  readonly planDigest: string
  readonly requestProtocol: string
  readonly expectedResponseProtocol: string | null
  readonly responseProtocol: string | null
  readonly planSource: string
  readonly planStreaming: boolean
  readonly planAssociationValid: boolean
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number
  readonly expireTime: Date
}

interface ObservationEventInput {
  readonly bytes?: number | null
  readonly outputUnits?: number | null
}

const DUPLICATED_DETAIL_KEYS = new Set([
  'observationContext',
  'contextDigest',
  'requestDigest',
  'plan',
  'planAssociationValid',
  'planProtocol',
  'planSource',
  'plannedLatencyMilliseconds',
  'plannedTimingMilliseconds',
  'responseHeadersMilliseconds',
  'firstByteMilliseconds',
  'firstContentMilliseconds',
  'lastChunkMilliseconds',
  'latencySource',
  'issues',
])

function finiteTiming(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function event(result: ExecutedRequest, kind: string, elapsedMilliseconds: number | null, input: ObservationEventInput = {}): ObservationEventFact | null {
  if (elapsedMilliseconds === null || !Number.isFinite(elapsedMilliseconds) || elapsedMilliseconds < 0) return null
  return {
    kind,
    elapsedMilliseconds,
    wallTime: new Date(result.startedTime.getTime() + elapsedMilliseconds),
    bytes: input.bytes ?? null,
    outputUnits: input.outputUnits ?? null,
  }
}

export function observationPlanFacts(result: ExecutedRequest): ObservationPlanFacts | null {
  if (result.plan === null) return null
  const timing = result.plan.timing
  return {
    planId: result.plan.id,
    planDigest: digestJson(result.plan.immutablePlan),
    requestProtocol: result.plan.requestProtocol,
    expectedResponseProtocol: result.plan.expectedResponseProtocol,
    responseProtocol: result.plan.responseProtocol,
    planSource: result.plan.source,
    planStreaming: result.plan.streaming,
    planAssociationValid: result.plan.associationValid,
    latencyMilliseconds: timing.latencyMilliseconds,
    generationSpeed: timing.generationSpeed,
    generationDurationMilliseconds: timing.generationDurationMilliseconds,
    totalDurationMilliseconds: timing.totalDurationMilliseconds,
    inputUnits: timing.inputUnits,
    outputUnits: timing.outputUnits,
    expireTime: new Date(result.plan.expireTime),
  }
}

export function observationEvents(result: ExecutedRequest): ObservationEventFact[] {
  const responseHeadersMilliseconds = observationResponseHeadersMilliseconds(result)
  return [
    event(result, 'response_headers', responseHeadersMilliseconds),
    event(result, 'first_byte', result.firstByteMilliseconds),
    event(result, 'first_content', result.firstContentMilliseconds),
    event(result, 'last_chunk', result.lastChunkMilliseconds, { bytes: result.responseBytes }),
    event(result, 'response_complete', result.totalDurationMilliseconds, {
      bytes: result.responseBytes,
      outputUnits: result.outputUnits,
    }),
  ].filter((item): item is ObservationEventFact => item !== null)
}

export function observationResponseHeadersMilliseconds(result: ExecutedRequest): number | null {
  return finiteTiming(result.details.responseHeadersMilliseconds)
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

export function observationIssues(result: ExecutedRequest): readonly MeasurementIssue[] {
  return result.issues
}

export function metadataRecord(value: Prisma.JsonValue | null): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

interface ObservationIssueSource {
  readonly code: string
  readonly severity: 'Warning' | 'Error'
  readonly message: string | null
}

export function issuesOf(rows: readonly ObservationIssueSource[]): MeasurementIssue[] {
  return rows.map((row) => ({
    code: row.code,
    severity: row.severity === 'Error' ? 'error' : 'warning',
    ...(row.message === null ? {} : { message: row.message }),
  }))
}
