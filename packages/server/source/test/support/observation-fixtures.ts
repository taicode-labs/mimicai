import {
  type ExecutedObservationContext,
  observationContextDigest,
} from '@modules/execution'
import type {
  ExperimentUnitContext,
  ObservationPlanFact,
} from '@modules/measurement'
import { experimentUnitKey } from '@modules/measurement'
import { digestJson } from '@modules/simulation'
import type { Prisma } from '@prisma/generated/client'

interface ObservationFixtureInput {
  readonly requestId: string
  readonly scopeKey: string
  readonly source: 'Experiment' | 'Monitor'
  readonly phase: 'Baseline' | 'Warmup' | 'Formal' | 'Monitor'
  readonly runId?: string | null
  readonly unitId?: string | null
  readonly monitorId?: string | null
  readonly sequence: number
  readonly scheduledTime?: Date | null
  readonly offsetMs?: number | null
  readonly context: ExecutedObservationContext
  readonly model?: string
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly requestBytes?: number
  readonly responseBytes?: number
  readonly statusCode?: number | null
  readonly ok: boolean
  readonly latencyMs?: number | null
  readonly latencySource?: string | null
  readonly totalDurationMs: number
  readonly generationDurationMs?: number | null
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly plan?: ObservationPlanFact | null
  readonly errorCode?: string | null
  readonly metadata?: Prisma.InputJsonValue
}

export function experimentUnitFixture(runId: string, context: ExperimentUnitContext): Prisma.ExperimentUnitUncheckedCreateInput {
  return {
    runId,
    key: experimentUnitKey(context),
    phase: context.phase === 'warmup' ? 'Warmup' : 'Formal',
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestShapeDigest: context.requestShapeDigest,
  }
}

export function observationFixture(input: ObservationFixtureInput): Prisma.ObservationCreateManyInput {
  const plan = input.plan ?? null
  const context = input.context
  return {
    requestId: input.requestId,
    scopeKey: input.scopeKey,
    source: input.source,
    phase: input.phase,
    runId: input.runId ?? null,
    unitId: input.unitId ?? null,
    monitorId: input.monitorId ?? null,
    sequence: input.sequence,
    scheduledTime: input.scheduledTime ?? null,
    offsetMs: input.offsetMs ?? null,
    batchId: context.batchId,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    model: input.model ?? 'mimicai-demo',
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestShapeDigest: context.requestShapeDigest,
    requestDigest: context.requestDigest,
    contextDigest: observationContextDigest(context),
    ...(plan === null
      ? {}
      : {
          planId: `plan:${input.requestId}`,
          planDigest: digestJson(plan),
          planProtocol: plan.protocol,
          planSource: 'cassette',
          planStreaming: plan.streaming,
          planAssociationValid: plan.associationValid,
          planTiming: plan.timing as unknown as Prisma.InputJsonValue,
          planExpiresAtMs: 0,
        }),
    startedTime: input.startedTime,
    finishedTime: input.finishedTime,
    requestBytes: input.requestBytes ?? 0,
    responseBytes: input.responseBytes ?? 0,
    statusCode: input.statusCode ?? (input.ok ? 200 : 500),
    ok: input.ok,
    latencyMs: input.latencyMs ?? null,
    latencySource: input.latencySource ?? (input.ok ? 'first_content' : 'not_observed'),
    totalDurationMs: input.totalDurationMs,
    generationDurationMs: input.generationDurationMs ?? null,
    inputUnits: input.inputUnits ?? null,
    outputUnits: input.outputUnits ?? null,
    generationSpeed: input.generationSpeed ?? null,
    throughputSpeed: input.throughputSpeed ?? null,
    issues: [],
    errorCode: input.errorCode ?? null,
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  }
}
