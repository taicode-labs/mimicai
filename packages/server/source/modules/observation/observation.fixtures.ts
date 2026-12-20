import {
  type ExecutedObservationContext,
  type ExecutionTrigger,
  observationContextDigest,
} from '@modules/execution'
import type {
  ExperimentUnitContext,
  MeasurementIssue,
  ObservationPlanFact,
  StoredGatewayAvailabilityOutcome,
} from '@modules/measurement'
import { experimentUnitKey } from '@modules/measurement'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'

export interface ObservationFixtureInput {
  readonly requestId: string
  readonly scopeKey: string
  readonly source: 'Experiment' | 'Monitor'
  readonly phase: 'Probe' | 'Formal' | 'Monitor'
  readonly trigger: ExecutionTrigger
  readonly runId?: string | null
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
  readonly gatewayAvailability?: StoredGatewayAvailabilityOutcome
  readonly latencyMilliseconds?: number | null
  readonly latencySource?: string | null
  readonly totalDurationMilliseconds: number
  readonly generationDurationMilliseconds?: number | null
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly plan?: ObservationPlanFact | null
  readonly issues?: readonly MeasurementIssue[]
  readonly errorCode?: string | null
  readonly metadata?: Prisma.InputJsonValue
}

export function experimentUnitFixture(runId: string, context: ExperimentUnitContext): Prisma.ExperimentUnitUncheckedCreateInput {
  return {
    runId,
    key: experimentUnitKey(context),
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

export function observationFixture(input: ObservationFixtureInput): Prisma.ObservationCreateInput {
  const plan = input.plan ?? null
  const context = input.context
  const targetGateway = input.phase === 'Formal'
    || input.phase === 'Monitor'
    || (input.phase === 'Probe' && input.probeEndpoint === 'TargetGateway')
  const gatewayAvailability = input.gatewayAvailability ?? (
    !targetGateway
      ? 'not_applicable'
      : input.succeeded
        ? 'available'
        : 'gateway_failed'
  )
  const inputUnits = input.inputUnits ?? null
  const outputUnits = input.outputUnits ?? null
  const generationSpeed = input.generationSpeed ?? null
  const throughputSpeed = input.throughputSpeed ?? null
  const issues = input.issues ?? []
  return {
    requestId: input.requestId,
    scopeKey: input.scopeKey,
    source: input.source,
    phase: input.phase,
    trigger: input.trigger,
    ...(input.runId == null ? {} : { run: { connect: { id: input.runId } } }),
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
            generationDurationMilliseconds: plan.timing.generationDurationMilliseconds,
            totalDurationMilliseconds: plan.timing.totalDurationMilliseconds,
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
    gatewayAvailability: gatewayAvailability === 'available'
      ? 'Available'
      : gatewayAvailability === 'gateway_failed'
        ? 'GatewayFailed'
        : gatewayAvailability === 'simulator_unavailable'
          ? 'SimulatorUnavailable'
          : gatewayAvailability === 'measurement_invalid'
            ? 'MeasurementInvalid'
            : gatewayAvailability === 'not_sent'
              ? 'NotSent'
              : gatewayAvailability === 'interrupted'
                ? 'Interrupted'
                : gatewayAvailability === 'not_applicable'
                  ? 'NotApplicable'
                  : 'Inconclusive',
    probeEndpoint: input.probeEndpoint ?? null,
    timing: {
      create: {
        offsetMilliseconds: input.offsetMilliseconds ?? null,
        latencyMilliseconds: input.latencyMilliseconds ?? null,
        latencySource: input.latencySource ?? (input.succeeded ? 'first_content' : 'not_observed'),
        totalDurationMilliseconds: input.totalDurationMilliseconds,
        generationDurationMilliseconds: input.generationDurationMilliseconds ?? null,
      },
    },
    usage: inputUnits === null
      && outputUnits === null
      && generationSpeed === null
      && throughputSpeed === null
      ? undefined
      : {
          create: {
            inputUnits,
            outputUnits,
            generationSpeed,
            throughputSpeed,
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
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  }
}

export async function createObservationFixtures(db: Database, inputs: readonly Prisma.ObservationCreateInput[]): Promise<void> {
  for (const input of inputs) {
    await db.observation.create({ data: input })
  }
}
