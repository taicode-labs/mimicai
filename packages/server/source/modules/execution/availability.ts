import type {
  GatewayAvailabilityEvidence,
  StoredGatewayAvailabilityOutcome,
} from '@modules/measurement'
import { gatewayAvailabilityOf } from '@modules/measurement'

import type { ExecutedRequest } from './types'

export function withGatewayAvailability(result: ExecutedRequest, gatewayAvailability: StoredGatewayAvailabilityOutcome, evidence: GatewayAvailabilityEvidence): ExecutedRequest {
  return {
    ...result,
    gatewayAvailability,
    details: {
      ...result.details,
      gatewayAvailabilityEvidence: evidence,
    },
  }
}

export function availabilityEvidenceOf(preWitness: Pick<ExecutedRequest, 'probeEndpoint' | 'succeeded'> | null, postWitness: Pick<ExecutedRequest, 'probeEndpoint' | 'succeeded' | 'errorCode' | 'details'> | null): GatewayAvailabilityEvidence {
  return {
    preWitnessHealthy: preWitness === null
      ? null
      : preWitness.probeEndpoint === 'mimicai' && preWitness.succeeded,
    postWitnessHealthy: postWitness === null
      ? null
      : postWitness.probeEndpoint === 'mimicai' && postWitness.succeeded,
    postWitnessErrorCode: postWitness?.errorCode ?? null,
    postWitnessMimicaiInstanceMatchesCurrent: postWitness === null
      ? null
      : typeof postWitness.details.mimicaiInstanceMatchesCurrent === 'boolean'
        ? postWitness.details.mimicaiInstanceMatchesCurrent
        : null,
  }
}

export function annotatedGatewayAvailability(result: ExecutedRequest, evidence: GatewayAvailabilityEvidence): {
  readonly result: ExecutedRequest
  readonly gatewayAvailability: StoredGatewayAvailabilityOutcome
} {
  const gatewayAvailability = gatewayAvailabilityOf({
    targetGateway: result.probeEndpoint !== 'mimicai',
    succeeded: result.succeeded,
    errorCode: result.errorCode,
    planAssociationValid: result.plan?.associationValid ?? null,
    preWitnessHealthy: evidence.preWitnessHealthy,
    postWitnessHealthy: evidence.postWitnessHealthy,
  })
  return {
    result: withGatewayAvailability(result, gatewayAvailability, evidence),
    gatewayAvailability,
  }
}

export function annotateTargetResults(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, postWitness: ExecutedRequest | null): ExecutedRequest[] {
  const evidence = availabilityEvidenceOf(mimicaiProbe, postWitness)
  return targetResults.map((result) => (
    annotatedGatewayAvailability(result, evidence).result
  ))
}
