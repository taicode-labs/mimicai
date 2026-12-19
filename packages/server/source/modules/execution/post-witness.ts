import type { MonotonicClock } from '@modules/measurement'
import type { ReplayEntry } from '@shared/types'
import type { Dispatcher } from 'undici'

import { executeProbeRequest } from './executor'
import type {
  ExecutedRequest,
  ExecutionPlanCoordinator,
  ExecutionTarget,
  ObservationContext,
} from './types'

export interface CapturePostWitnessInput {
  readonly target: ExecutionTarget
  readonly entries: readonly ReplayEntry[]
  readonly executionId: string
  readonly requestIndex: number
  readonly postSampleIndex: number
  readonly context: ObservationContext
  readonly targetResults: readonly ExecutedRequest[]
  readonly mimicaiProbe: ExecutedRequest
  readonly signal: AbortSignal
  readonly dispatcher: Dispatcher
  readonly planCoordinator: ExecutionPlanCoordinator
  readonly clock?: MonotonicClock
}

export async function capturePostWitness(input: CapturePostWitnessInput): Promise<ExecutedRequest | null> {
  if (
    input.signal.aborted
    || input.mimicaiProbe.probeEndpoint !== 'mimicai'
    || !input.mimicaiProbe.succeeded
  ) {
    return null
  }
  const needsWitness = input.targetResults.some((result) => (
    !result.succeeded
    && result.errorCode !== 'ABORTED'
    && result.errorCode !== 'PLAN_PREPARE_FAILED'
    && result.errorCode !== 'PLAN_INTEGRITY_INVALID'
  ))
  if (!needsWitness) return null
  try {
    return await executeProbeRequest({
      target: input.target,
      entries: input.entries,
      executionId: input.executionId,
      requestIndex: input.requestIndex,
      sampleIndex: input.postSampleIndex,
      sampleCount: 1,
      context: input.context,
      probeEndpoint: 'mimicai',
      signal: input.signal,
      dispatcher: input.dispatcher,
      planCoordinator: input.planCoordinator,
      ...(input.clock === undefined ? {} : { clock: input.clock }),
    })
  } catch {
    return null
  }
}
