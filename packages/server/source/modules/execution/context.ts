import { measurementUnitDigest } from '@modules/measurement'

import type {
  ExecutedObservationContext,
  ObservationContext,
} from './types'

interface CreateExecutedObservationContextInput {
  readonly context: ObservationContext
  readonly protocol: string
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
}

export function createExecutedObservationContext(input: CreateExecutedObservationContextInput): ExecutedObservationContext {
  return {
    ...input.context,
    protocol: input.protocol,
    method: 'POST',
    path: input.path,
    streaming: input.streaming,
    requestDigest: input.requestDigest,
  }
}

export function observationContextDigest(
  context: ExecutedObservationContext,
): string {
  return measurementUnitDigest(context)
}
