export const GATEWAY_AVAILABILITY_OUTCOMES = [
  'available',
  'gateway_failed',
  'simulator_unavailable',
  'measurement_invalid',
  'not_sent',
  'interrupted',
  'inconclusive',
] as const

export type GatewayAvailabilityOutcome = (typeof GATEWAY_AVAILABILITY_OUTCOMES)[number]
export type StoredGatewayAvailabilityOutcome = GatewayAvailabilityOutcome | 'not_applicable'

export function storedGatewayAvailabilityOf(
  value: string,
): StoredGatewayAvailabilityOutcome {
  switch (value) {
    case 'Available':
      return 'available'
    case 'GatewayFailed':
      return 'gateway_failed'
    case 'SimulatorUnavailable':
      return 'simulator_unavailable'
    case 'MeasurementInvalid':
      return 'measurement_invalid'
    case 'NotSent':
      return 'not_sent'
    case 'Interrupted':
      return 'interrupted'
    case 'NotApplicable':
      return 'not_applicable'
    default:
      return 'inconclusive'
  }
}

export interface GatewayAvailabilityEvidence {
  readonly preWitnessHealthy: boolean | null
  readonly postWitnessHealthy: boolean | null
  readonly postWitnessErrorCode: string | null
  readonly postWitnessMimicaiInstanceMatchesCurrent: boolean | null
}

export interface GatewayAvailabilityFact {
  readonly targetGateway: boolean
  readonly succeeded: boolean
  readonly errorCode: string | null
  readonly planAssociationValid: boolean | null
  readonly preWitnessHealthy: boolean | null
  readonly postWitnessHealthy: boolean | null
}

export interface GatewayAvailabilityCounts {
  readonly total: number
  readonly evaluated: number
  readonly success: number
  readonly failed: number
  readonly excluded: number
  readonly successRate: number | null
  readonly excludedByOutcome: {
    readonly simulatorUnavailable: number
    readonly measurementInvalid: number
    readonly notSent: number
    readonly interrupted: number
    readonly inconclusive: number
  }
}

const NOT_SENT_ERROR_CODES = new Set([
  'PLAN_PREPARE_FAILED',
  'PLAN_INTEGRITY_INVALID',
])

const MEASUREMENT_INVALID_ERROR_CODES = new Set([
  'RESPONSE_PROTOCOL_MISMATCH',
  'RESPONSE_SAMPLE_PROTOCOL_INVALID',
])

export function gatewayAvailabilityOf(
  fact: GatewayAvailabilityFact,
): StoredGatewayAvailabilityOutcome {
  if (!fact.targetGateway) return 'not_applicable'
  if (fact.errorCode === 'ABORTED') return 'interrupted'
  if (fact.errorCode !== null && NOT_SENT_ERROR_CODES.has(fact.errorCode)) {
    return 'not_sent'
  }
  if (fact.errorCode !== null && MEASUREMENT_INVALID_ERROR_CODES.has(fact.errorCode)) {
    return 'measurement_invalid'
  }
  if (fact.succeeded && fact.planAssociationValid === false) {
    return 'measurement_invalid'
  }
  if (fact.succeeded) return 'available'
  if (fact.preWitnessHealthy === false || fact.postWitnessHealthy === false) {
    return 'simulator_unavailable'
  }
  if (fact.preWitnessHealthy === true && fact.postWitnessHealthy === true) {
    return 'gateway_failed'
  }
  return 'inconclusive'
}

export function summarizeGatewayAvailability(
  outcomes: readonly StoredGatewayAvailabilityOutcome[],
): GatewayAvailabilityCounts {
  let success = 0
  let failed = 0
  let simulatorUnavailable = 0
  let measurementInvalid = 0
  let notSent = 0
  let interrupted = 0
  let inconclusive = 0

  for (const outcome of outcomes) {
    switch (outcome) {
      case 'available':
        success += 1
        break
      case 'gateway_failed':
        failed += 1
        break
      case 'simulator_unavailable':
        simulatorUnavailable += 1
        break
      case 'measurement_invalid':
        measurementInvalid += 1
        break
      case 'not_sent':
        notSent += 1
        break
      case 'interrupted':
        interrupted += 1
        break
      case 'inconclusive':
      case 'not_applicable':
        inconclusive += 1
        break
    }
  }

  const evaluated = success + failed
  const excluded = simulatorUnavailable + measurementInvalid + notSent + interrupted + inconclusive
  return {
    total: outcomes.length,
    evaluated,
    success,
    failed,
    excluded,
    successRate: evaluated === 0 ? null : success / evaluated,
    excludedByOutcome: {
      simulatorUnavailable,
      measurementInvalid,
      notSent,
      interrupted,
      inconclusive,
    },
  }
}
