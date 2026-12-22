import {
  type ExecutedObservationContext,
  type ExecutionTrigger,
  observationContextDigest,
  type UsageUnitSource,
} from '@modules/execution'
import type {
  MeasurementIssue,
  MeasurementUnitContext,
  ObservationPlanFact,
} from '@modules/measurement'
import { measurementUnitKey } from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'

export interface ObservationFixtureInput {
  readonly requestId: string
  readonly scopeKey: string
  readonly source: 'Test' | 'Monitor'
  readonly phase: 'Probe' | 'Formal' | 'Monitor'
  readonly trigger: ExecutionTrigger
  readonly executionId?: string | null
  readonly unitId?: string | null
  readonly monitorId?: string | null
  readonly comparisonGroupId?: string | null
  readonly probeEndpoint?: 'TargetGateway' | 'MimicaiService' | null
  readonly sequence: number
  readonly scheduledTime?: Date | null
  readonly offsetMilliseconds?: number | null
  readonly context: ExecutedObservationContext
  readonly model?: string
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly requestBytes?: number
  readonly responseBytes?: number
  readonly statusCode?: number | null
  readonly succeeded: boolean
  readonly latencyMilliseconds?: number | null
  readonly latencySource?: string | null
  readonly totalDurationMilliseconds: number
  readonly firstByteMilliseconds?: number | null
  readonly firstContentMilliseconds?: number | null
  readonly lastChunkMilliseconds?: number | null
  readonly responseHeadersMilliseconds?: number | null
  readonly rawUsage?: Prisma.InputJsonValue | null
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly inputUnitsSource?: UsageUnitSource
  readonly outputUnitsSource?: UsageUnitSource
  readonly plan?: ObservationPlanFact | null
  readonly issues?: readonly MeasurementIssue[]
  readonly errorCode?: string | null
  readonly metadata?: Prisma.InputJsonValue
}

export function measurementUnitFixture(executionId: string, context: MeasurementUnitContext): Prisma.MeasurementUnitUncheckedCreateInput {
  return {
    executionId,
    key: measurementUnitKey(context),
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestDigest: context.requestDigest,
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function fixtureMetadata(input: ObservationFixtureInput, targetGateway: boolean): Prisma.InputJsonValue | undefined {
  if (!targetGateway || input.succeeded) return input.metadata
  const metadata = recordValue(input.metadata)
  if (metadata?.gatewayAvailabilityEvidence !== undefined) return input.metadata
  return {
    ...(metadata ?? {}),
    gatewayAvailabilityEvidence: {
      preWitnessHealthy: true,
      postWitnessHealthy: true,
    },
  }
}

export function observationFixture(input: ObservationFixtureInput): Prisma.ObservationCreateInput {
  const plan = input.plan ?? null
  const context = input.context
  const targetGateway = input.phase === 'Formal'
    || input.phase === 'Monitor'
    || (input.phase === 'Probe' && input.probeEndpoint === 'TargetGateway')
  const latencySource = input.latencySource
    ?? (input.succeeded ? 'first_content' : 'not_observed')
  const firstByteMilliseconds = input.firstByteMilliseconds
    ?? (latencySource === 'first_chunk' ? input.latencyMilliseconds ?? null : null)
  const firstContentMilliseconds = input.firstContentMilliseconds
    ?? (latencySource === 'first_content' ? input.latencyMilliseconds ?? null : null)
  const inputUnits = input.inputUnits ?? null
  const outputUnits = input.outputUnits ?? null
  const inputUnitsSource = input.inputUnitsSource
    ?? (inputUnits === null ? 'unavailable' : 'reported')
  const outputUnitsSource = input.outputUnitsSource
    ?? (outputUnits === null ? 'unavailable' : 'reported')
  const hasUsage = (input.rawUsage !== undefined && input.rawUsage !== null)
    || inputUnits !== null
    || outputUnits !== null
  const issues = input.issues ?? []
  const metadata = fixtureMetadata(input, targetGateway)
  return {
    requestId: input.requestId,
    scopeKey: input.scopeKey,
    source: input.source,
    phase: input.phase,
    trigger: input.trigger,
    ...(input.executionId == null ? {} : { execution: { connect: { id: input.executionId } } }),
    ...(input.unitId == null ? {} : { unit: { connect: { id: input.unitId } } }),
    ...(input.monitorId == null ? {} : { monitor: { connect: { id: input.monitorId } } }),
    ...(input.comparisonGroupId == null
      ? {}
      : { comparisonGroup: { connect: { id: input.comparisonGroupId } } }),
    sequence: input.sequence,
    scheduledTime: input.scheduledTime ?? null,
    batchId: context.batchId,
    stage: context.stage,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    protocol: context.protocol,
    model: input.model ?? 'mimicai-demo',
    method: context.method,
    path: context.path,
    streaming: context.streaming,
    requestDigest: context.requestDigest,
    contextDigest: observationContextDigest(context),
    plan: plan === null
      ? undefined
      : {
          create: {
            simulationPlanId: `plan:${input.requestId}`,
            simulationPlanDigest: digestJson(plan),
            source: plan.source,
            requestProtocol: plan.requestProtocol,
            expectedResponseProtocol: plan.expectedResponseProtocol,
            responseProtocol: plan.responseProtocol,
            streaming: plan.streaming,
            associationValid: plan.associationValid,
            latencyMilliseconds: plan.timing.latencyMilliseconds,
            generationSpeed: plan.timing.generationSpeed,
            inputUnits: plan.timing.inputUnits,
            outputUnits: plan.timing.outputUnits,
            expireTime: new Date(0),
          },
        },
    startedTime: input.startedTime,
    finishedTime: input.finishedTime,
    requestBytes: input.requestBytes ?? 0,
    responseBytes: input.responseBytes ?? 0,
    statusCode: input.statusCode ?? (input.succeeded ? 200 : 500),
    succeeded: input.succeeded,
    probeEndpoint: input.probeEndpoint ?? null,
    timing: {
      create: {
        offsetMilliseconds: input.offsetMilliseconds ?? null,
        latencySource,
        totalDurationMilliseconds: input.totalDurationMilliseconds,
        firstByteMilliseconds,
        firstContentMilliseconds,
        lastChunkMilliseconds: input.lastChunkMilliseconds ?? null,
        responseHeadersMilliseconds: input.responseHeadersMilliseconds ?? null,
      },
    },
    usage: !hasUsage
      ? undefined
      : {
          create: {
            ...(input.rawUsage === undefined || input.rawUsage === null
              ? {}
              : { rawUsage: input.rawUsage }),
            inputUnits,
            outputUnits,
            inputUnitsSource: inputUnitsSource === 'reported'
              ? 'Reported'
              : inputUnitsSource === 'estimated'
                ? 'Estimated'
                : 'Unavailable',
            outputUnitsSource: outputUnitsSource === 'reported'
              ? 'Reported'
              : outputUnitsSource === 'estimated'
                ? 'Estimated'
                : 'Unavailable',
          },
        },
    issues: issues.length === 0
      ? undefined
      : {
          create: issues.map((issue, sequence) => ({
            sequence,
            code: issue.code,
            severity: issue.severity === 'error' ? 'Error' : 'Warning',
            message: issue.message ?? null,
          })),
        },
    errorCode: input.errorCode ?? null,
    ...(metadata === undefined ? {} : { metadata }),
  }
}

export async function createObservationFixtures(db: Database, inputs: readonly Prisma.ObservationCreateInput[]): Promise<void> {
  for (const input of inputs) {
    await db.observation.create({ data: input })
  }
}
