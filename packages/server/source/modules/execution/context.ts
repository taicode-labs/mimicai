import { digestJson } from '@modules/simulation'

import type {
  ExecutedObservationContext,
  ObservationContext,
} from './types'

interface CreateExecutedObservationContextInput {
  readonly context: ObservationContext
  readonly protocol: string
  readonly path: string
  readonly streaming: boolean
  readonly requestShapeDigest: string
  readonly requestDigest: string
}

export function createExecutedObservationContext(input: CreateExecutedObservationContextInput): ExecutedObservationContext {
  return {
    ...input.context,
    protocol: input.protocol,
    method: 'POST',
    path: input.path,
    streaming: input.streaming,
    requestShapeDigest: input.requestShapeDigest,
    requestDigest: input.requestDigest,
  }
}

export function observationContextDigest(
  context: ExecutedObservationContext,
): string {
  return digestJson({
    phase: context.phase,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestShapeDigest: context.requestShapeDigest,
  })
}
