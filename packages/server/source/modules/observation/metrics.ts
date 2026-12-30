import {
  gatewayAvailabilityOf,
  type GatewayAvailabilityOutcome,
} from '@modules/measurement'
import { Prisma } from '@prisma/generated/client'

export interface ObservationTimingFact {
  readonly streaming: boolean
  readonly latencySource: string | null
  readonly firstByteMilliseconds: number | null
  readonly firstContentMilliseconds: number | null
  readonly totalDurationMilliseconds: number | null
}

export interface ObservationPlanTimingFact {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface ObservationPlanTiming {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number | null
  readonly totalDurationMilliseconds: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface ObservationGatewayAvailabilityFact {
  readonly targetGateway: boolean
  readonly succeeded: boolean
  readonly errorCode: string | null
  readonly planAssociationValid: boolean | null
  readonly metadata: unknown
}

function finiteNonNegative(value: number | null | undefined): number | null {
  return value !== null
    && value !== undefined
    && Number.isFinite(value)
    && value >= 0
    ? value
    : null
}

export function observationLatencyMilliseconds(
  fact: ObservationTimingFact,
): number | null {
  if (!fact.streaming || fact.latencySource === 'response_complete') {
    return finiteNonNegative(fact.totalDurationMilliseconds)
  }
  if (fact.latencySource === 'first_content') {
    return finiteNonNegative(fact.firstContentMilliseconds)
  }
  if (fact.latencySource === 'first_chunk') {
    return finiteNonNegative(fact.firstByteMilliseconds)
  }
  return null
}

export function observationGenerationDurationMilliseconds(
  fact: ObservationTimingFact,
): number | null {
  if (!fact.streaming) return null
  const latency = observationLatencyMilliseconds(fact)
  const total = finiteNonNegative(fact.totalDurationMilliseconds)
  return latency === null || total === null || total < latency
    ? null
    : total - latency
}

export function observationPlanTiming(
  fact: ObservationPlanTimingFact,
): ObservationPlanTiming {
  const latency = finiteNonNegative(fact.latencyMilliseconds)
  const generationSpeed = fact.generationSpeed
  if (
    latency === null
    || !Number.isFinite(generationSpeed)
    || generationSpeed <= 0
    || !Number.isFinite(fact.outputUnits)
    || fact.outputUnits < 0
  ) {
    return {
      latencyMilliseconds: latency ?? 0,
      generationSpeed,
      generationDurationMilliseconds: null,
      totalDurationMilliseconds: null,
      inputUnits: fact.inputUnits,
      outputUnits: fact.outputUnits,
    }
  }
  const generationDurationMilliseconds = fact.outputUnits / generationSpeed * 1000
  return {
    latencyMilliseconds: latency,
    generationSpeed,
    generationDurationMilliseconds,
    totalDurationMilliseconds: latency + generationDurationMilliseconds,
    inputUnits: fact.inputUnits,
    outputUnits: fact.outputUnits,
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function booleanValue(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

export function gatewayAvailabilityOfObservation(
  fact: ObservationGatewayAvailabilityFact,
): GatewayAvailabilityOutcome {
  const metadata = record(fact.metadata) ?? {}
  const evidence = record(metadata.gatewayAvailabilityEvidence) ?? {}
  return gatewayAvailabilityOf({
    targetGateway: fact.targetGateway,
    succeeded: fact.succeeded,
    errorCode: fact.errorCode,
    planAssociationValid: fact.planAssociationValid,
    preWitnessHealthy: booleanValue(evidence.preWitnessHealthy),
    postWitnessHealthy: booleanValue(evidence.postWitnessHealthy),
  })
}

/**
 * SQL form of the read-side availability classification.
 *
 * Aliases are fixed so callers compose one expression against the same raw
 * Observation and optional ObservationPlan columns.
 */
export function observationGatewayAvailabilitySql(): Prisma.Sql {
  return Prisma.sql`
    CASE
      WHEN NOT (
        observation.phase IN ('Formal', 'Monitor')
        OR observation."probeEndpoint" = 'TargetGateway'
      ) THEN 'NotApplicable'
      WHEN observation."errorCode" = 'ABORTED' THEN 'Interrupted'
      WHEN observation."errorCode" IN ('PLAN_PREPARE_FAILED', 'PLAN_INTEGRITY_INVALID')
        THEN 'NotSent'
      WHEN observation."errorCode" IN ('RESPONSE_PROTOCOL_MISMATCH', 'RESPONSE_SAMPLE_PROTOCOL_INVALID')
        THEN 'MeasurementInvalid'
      WHEN observation.succeeded AND plan."associationValid" IS FALSE
        THEN 'MeasurementInvalid'
      WHEN observation.succeeded THEN 'Available'
      WHEN observation.metadata->'gatewayAvailabilityEvidence'->>'preWitnessHealthy' = 'false'
        OR observation.metadata->'gatewayAvailabilityEvidence'->>'postWitnessHealthy' = 'false'
        THEN 'SimulatorUnavailable'
      WHEN observation.metadata->'gatewayAvailabilityEvidence'->>'preWitnessHealthy' = 'true'
        AND observation.metadata->'gatewayAvailabilityEvidence'->>'postWitnessHealthy' = 'true'
        THEN 'GatewayFailed'
      ELSE 'Inconclusive'
    END
  `
}

export function observationLatencySql(): Prisma.Sql {
  return Prisma.sql`
    CASE
      WHEN NOT observation.streaming THEN timing."totalDurationMilliseconds"
      WHEN timing."latencySource" = 'first_content' THEN timing."firstContentMilliseconds"
      WHEN timing."latencySource" = 'first_chunk' THEN timing."firstByteMilliseconds"
      WHEN timing."latencySource" = 'response_complete' THEN timing."totalDurationMilliseconds"
      ELSE NULL
    END
  `
}

export function observationGenerationDurationSql(): Prisma.Sql {
  return Prisma.sql`
    CASE
      WHEN NOT observation.streaming THEN NULL
      WHEN timing."totalDurationMilliseconds" IS NULL THEN NULL
      WHEN ${observationLatencySql()} IS NULL THEN NULL
      WHEN timing."totalDurationMilliseconds" < 0 THEN NULL
      WHEN ${observationLatencySql()} < 0 THEN NULL
      WHEN timing."totalDurationMilliseconds" < ${observationLatencySql()} THEN NULL
      ELSE timing."totalDurationMilliseconds" - ${observationLatencySql()}
    END
  `
}

export function observationPlanTotalDurationSql(): Prisma.Sql {
  return Prisma.sql`
    CASE
      WHEN plan.id IS NOT NULL
        AND plan."generationSpeed" > 0
        AND plan."outputUnits" >= 0
        THEN plan."latencyMilliseconds"
          + plan."outputUnits" * 1000.0 / plan."generationSpeed"
      ELSE NULL
    END
  `
}
