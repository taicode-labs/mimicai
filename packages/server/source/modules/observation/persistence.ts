import type {
  ExecutedRequest,
} from '@modules/execution'
import { experimentUnitKey } from '@modules/measurement'
import type {
  ObservationPhase as PrismaObservationPhase,
  ObservationSource as PrismaObservationSource,
  Prisma,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import {
  observationEvents,
  observationIssues,
  observationMetadata,
  observationPlanFacts,
  observationResponseHeadersMs,
} from './facts'

export interface PersistObservationInput {
  readonly source: PrismaObservationSource
  readonly phase: PrismaObservationPhase
  readonly sequence: number
  readonly result: ExecutedRequest
  readonly runId?: string
  readonly monitorId?: string
  readonly scheduledTime?: Date | null
  readonly offsetMs?: number | null
  readonly metadata?: Record<string, unknown>
}

export interface PersistedObservation {
  readonly observationId: string
  readonly unitId: string | null
  readonly eventCount: number
}

function ownerIdOf(input: PersistObservationInput): string {
  if (input.runId !== undefined && input.monitorId === undefined) return `run:${input.runId}`
  if (input.monitorId !== undefined && input.runId === undefined) return `monitor:${input.monitorId}`
  throw new Error('Observation must belong to exactly one run or monitor')
}

export function observationScopeKey(input: Pick<
  PersistObservationInput,
  'phase' | 'sequence' | 'runId' | 'monitorId'
>): string {
  const owner = input.runId !== undefined
    ? `run:${input.runId}`
    : `monitor:${input.monitorId ?? 'missing'}`
  return `${owner}:${input.phase}:${input.sequence}`
}

export async function persistObservation(db: Database, input: PersistObservationInput): Promise<PersistedObservation> {
  ownerIdOf(input)
  const result = input.result
  const context = result.context
  const plan = observationPlanFacts(result)
  const events = observationEvents(result)
  const metadata = observationMetadata(result, input.metadata)

  return db.$transaction(async (tx) => {
    const unit = input.runId === undefined
      ? null
      : await tx.experimentUnit.upsert({
          where: {
            experimentUnitRunKey: {
              runId: input.runId,
              key: experimentUnitKey(context),
            },
          },
          update: {},
          create: {
            runId: input.runId,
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
          },
        })

    const observation = await tx.observation.create({
      data: {
        requestId: result.requestId,
        scopeKey: observationScopeKey(input),
        source: input.source,
        phase: input.phase,
        runId: input.runId ?? null,
        unitId: unit?.id ?? null,
        monitorId: input.monitorId ?? null,
        sequence: input.sequence,
        scheduledTime: input.scheduledTime ?? null,
        offsetMs: input.offsetMs ?? null,
        batchId: context.batchId,
        stage: context.stage,
        concurrency: context.concurrency,
        connectionMode: context.connectionMode,
        protocol: result.protocol,
        model: result.model,
        method: result.method,
        path: result.path,
        streaming: result.streaming,
        requestShapeDigest: result.requestShapeDigest,
        requestDigest: result.requestDigest,
        contextDigest: result.contextDigest,
        planId: plan?.planId,
        planDigest: plan?.planDigest,
        planProtocol: plan?.planProtocol,
        planSource: plan?.planSource,
        planStreaming: plan?.planStreaming,
        planAssociationValid: plan?.planAssociationValid,
        planTiming: plan?.planTiming,
        planExpiresAtMs: plan?.planExpiresAtMs,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: result.latencyMs,
        latencySource: result.latencySource,
        totalDurationMs: result.totalDurationMs,
        firstByteMs: result.firstByteMs,
        firstContentMs: result.firstContentMs,
        lastChunkMs: result.lastChunkMs,
        responseHeadersMs: observationResponseHeadersMs(result),
        generationDurationMs: result.generationDurationMs,
        inputUnits: result.inputUnits,
        outputUnits: result.outputUnits,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        issues: observationIssues(result),
        errorCode: result.errorCode,
        metadata: metadata as Prisma.InputJsonValue | undefined,
      },
    })

    if (events.length > 0) {
      await tx.observationEvent.createMany({
        data: events.map((event, index) => ({
          observationId: observation.id,
          sequence: index,
          kind: event.kind,
          atMs: event.atMs,
          wallTime: event.wallTime,
          bytes: event.bytes,
          outputUnits: event.outputUnits,
        })),
      })
    }

    return {
      observationId: observation.id,
      unitId: unit?.id ?? null,
      eventCount: events.length,
    }
  })
}
