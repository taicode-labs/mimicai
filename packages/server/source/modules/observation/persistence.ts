import { randomUUID } from 'node:crypto'

import type {
  ExecutedRequest,
  ExecutionTrigger,
} from '@modules/execution'
import { experimentUnitKey } from '@modules/measurement'
import type {
  GatewayAvailability as PrismaGatewayAvailability,
  ObservationPhase as PrismaObservationPhase,
  ObservationSource as PrismaObservationSource,
  Prisma as PrismaTypes,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import {
  observationEvents,
  observationIssues,
  observationMetadata,
  observationPlanFacts,
  observationResponseHeadersMilliseconds,
} from './facts'

const MAX_OBSERVATION_BATCH_SIZE = 1_000

export interface PersistObservationInput {
  readonly source: PrismaObservationSource
  readonly phase: PrismaObservationPhase
  readonly trigger: ExecutionTrigger
  readonly sequence: number
  readonly result: ExecutedRequest
  readonly runId?: string
  readonly monitorId?: string
  readonly scheduledTime?: Date | null
  readonly offsetMilliseconds?: number | null
  readonly metadata?: Record<string, unknown>
  readonly comparisonGroup?: PersistComparisonGroupInput
}

export interface PersistComparisonGroupInput {
  readonly id: string
  readonly purpose: 'startup' | 'measurement'
  readonly sequence: number
  readonly batchId: string
  readonly startedTime: Date
  readonly scheduledTime?: Date | null
}

export interface PersistedObservation {
  readonly observationId: string
  readonly unitId: string | null
  readonly eventCount: number
}

export interface ObservationWriteRecord {
  readonly id: string
  readonly input: PersistObservationInput
}

export interface PersistedObservationBatch {
  readonly observations: readonly PersistedObservation[]
  readonly eventCount: number
  readonly unitCount: number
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

function observationCreateData(record: ObservationWriteRecord, unitId: string | null): PrismaTypes.ObservationCreateManyInput {
  const input = record.input
  ownerIdOf(input)
  const result = input.result
  const context = result.context
  const metadata = observationMetadata(result, input.metadata)
  return {
        id: record.id,
        requestId: result.requestId,
        scopeKey: observationScopeKey(input),
        source: input.source,
        phase: input.phase,
        runId: input.runId ?? null,
        unitId,
        monitorId: input.monitorId ?? null,
        comparisonGroupId: input.comparisonGroup?.id ?? null,
        sequence: input.sequence,
        scheduledTime: input.scheduledTime ?? null,
        batchId: context.batchId,
        stage: context.stage,
        trigger: input.trigger,
        concurrency: context.concurrency,
        connectionMode: context.connectionMode,
        protocol: result.protocol,
        model: result.model,
        method: result.method,
        path: result.path,
        streaming: result.streaming,
        requestDigest: result.requestDigest,
        contextDigest: result.contextDigest,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        succeeded: result.succeeded,
        gatewayAvailability: gatewayAvailabilityOfResult(input, result),
        probeEndpoint: result.probeEndpoint === 'gateway'
          ? 'TargetGateway'
          : result.probeEndpoint === 'mimicai'
            ? 'MimicaiService'
            : null,
        errorCode: result.errorCode,
        metadata: metadata as PrismaTypes.InputJsonValue | undefined,
  }
}

function gatewayAvailabilityOfResult(input: PersistObservationInput, result: ExecutedRequest): PrismaGatewayAvailability {
  switch (result.gatewayAvailability) {
    case 'available':
      return 'Available'
    case 'gateway_failed':
      return 'GatewayFailed'
    case 'simulator_unavailable':
      return 'SimulatorUnavailable'
    case 'measurement_invalid':
      return 'MeasurementInvalid'
    case 'not_sent':
      return 'NotSent'
    case 'interrupted':
      return 'Interrupted'
    case 'inconclusive':
      return 'Inconclusive'
    case 'not_applicable':
      return 'NotApplicable'
    case undefined:
      return input.phase === 'Probe' && result.probeEndpoint === 'mimicai'
        ? 'NotApplicable'
        : 'Inconclusive'
  }
}

export async function persistObservationBatch(db: Database, records: readonly ObservationWriteRecord[]): Promise<PersistedObservationBatch> {
  if (records.length === 0) {
    return { observations: [], eventCount: 0, unitCount: 0 }
  }
  if (records.length > MAX_OBSERVATION_BATCH_SIZE) {
    throw new RangeError(`观测批量写入不能超过 ${MAX_OBSERVATION_BATCH_SIZE} 条`)
  }

  for (const record of records) ownerIdOf(record.input)

  const result = await db.$transaction(async (tx) => {
    const monitorIds = [...new Set(records.flatMap((record) => (
      record.input.monitorId === undefined ? [] : [record.input.monitorId]
    )))]
    const runIds = [...new Set(records.flatMap((record) => (
      record.input.runId === undefined ? [] : [record.input.runId]
    )))]
    const [existingMonitors, existingRuns] = await Promise.all([
      monitorIds.length === 0
        ? []
        : tx.monitor.findMany({
            where: { id: { in: monitorIds } },
            select: { id: true },
          }),
      runIds.length === 0
        ? []
        : tx.experimentRun.findMany({
            where: { id: { in: runIds } },
            select: { id: true },
          }),
    ])
    const existingMonitorIds = new Set(existingMonitors.map((row) => row.id))
    const existingRunIds = new Set(existingRuns.map((row) => row.id))
    const persistableRecords = records.filter((record) => (
      record.input.monitorId === undefined
        ? existingRunIds.has(record.input.runId ?? '')
        : existingMonitorIds.has(record.input.monitorId)
    ))
    if (persistableRecords.length === 0) {
      return { observations: [], eventCount: 0, unitCount: 0 }
    }

    const comparisonGroups = new Map<string, PrismaTypes.ComparisonGroupCreateManyInput>()
    for (const record of persistableRecords) {
      const input = record.input
      if (input.comparisonGroup === undefined) continue
      ownerIdOf(input)
      const group = input.comparisonGroup
      comparisonGroups.set(group.id, {
        id: group.id,
        runId: input.runId ?? null,
        monitorId: input.monitorId ?? null,
        purpose: group.purpose === 'startup' ? 'Startup' : 'Measurement',
        batchId: group.batchId,
        sequence: group.sequence,
        startedTime: group.startedTime,
        scheduledTime: group.scheduledTime ?? null,
      })
    }
    if (comparisonGroups.size > 0) {
      await tx.comparisonGroup.createMany({
        data: [...comparisonGroups.values()],
        skipDuplicates: true,
      })
    }

    const unitIds = new Map<string, string>()
    for (const record of persistableRecords) {
      const input = record.input
      // 空任务探测通过 comparisonGroupId 参与测算，不占用正式实验单元。
      if (input.runId === undefined || input.phase === 'Probe') continue
      const context = input.result.context
      const key = `${input.runId}:${experimentUnitKey(context)}`
      if (unitIds.has(key)) continue
      const unit = await tx.experimentUnit.upsert({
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
          stage: context.stage,
          concurrency: context.concurrency,
          connectionMode: context.connectionMode,
          protocol: context.protocol,
          method: context.method,
          path: context.path,
          streaming: context.streaming,
          requestDigest: context.requestDigest,
        },
        select: { id: true },
      })
      unitIds.set(key, unit.id)
    }

    const observationData = persistableRecords.map((record) => {
      const input = record.input
      const unitId = input.runId === undefined || input.phase === 'Probe'
        ? null
        : unitIds.get(`${input.runId}:${experimentUnitKey(input.result.context)}`) ?? null
      return observationCreateData(record, unitId)
    })
    await tx.observation.createMany({
      data: observationData,
      skipDuplicates: true,
    })

    const scopeKeys = persistableRecords.map((record) => observationScopeKey(record.input))
    const requestIds = persistableRecords.map((record) => record.input.result.requestId)
    const stored = await tx.observation.findMany({
      where: {
        OR: [
          { scopeKey: { in: scopeKeys } },
          { requestId: { in: requestIds } },
        ],
      },
      select: {
        id: true,
        requestId: true,
        scopeKey: true,
        unitId: true,
      },
    })
    const byScope = new Map(stored.map((row) => [row.scopeKey, row]))
    const byRequest = new Map(stored.map((row) => [row.requestId, row]))

    const timingData: PrismaTypes.ObservationTimingCreateManyInput[] = []
    const usageData: PrismaTypes.ObservationUsageCreateManyInput[] = []
    const planData: PrismaTypes.ObservationPlanCreateManyInput[] = []
    const issueData: PrismaTypes.ObservationIssueCreateManyInput[] = []
    const eventData: PrismaTypes.ObservationEventCreateManyInput[] = []
    const observations: PersistedObservation[] = []
    for (const record of persistableRecords) {
      const scopeKey = observationScopeKey(record.input)
      const storedRow = byScope.get(scopeKey)
        ?? byRequest.get(record.input.result.requestId)
      const events = observationEvents(record.input.result)
      if (storedRow !== undefined) {
        const result = record.input.result
        timingData.push({
          observationId: storedRow.id,
          offsetMilliseconds: record.input.offsetMilliseconds ?? null,
          latencyMilliseconds: result.latencyMilliseconds,
          latencySource: result.latencySource,
          totalDurationMilliseconds: result.totalDurationMilliseconds,
          firstByteMilliseconds: result.firstByteMilliseconds,
          firstContentMilliseconds: result.firstContentMilliseconds,
          lastChunkMilliseconds: result.lastChunkMilliseconds,
          responseHeadersMilliseconds: observationResponseHeadersMilliseconds(result),
          generationDurationMilliseconds: result.generationDurationMilliseconds,
        })
        if (
          result.inputUnits !== null
          || result.outputUnits !== null
          || result.generationSpeed !== null
          || result.throughputSpeed !== null
        ) {
          usageData.push({
            observationId: storedRow.id,
            inputUnits: result.inputUnits,
            outputUnits: result.outputUnits,
            generationSpeed: result.generationSpeed,
            throughputSpeed: result.throughputSpeed,
          })
        }
        const plan = observationPlanFacts(result)
        if (plan !== null) {
          planData.push({
            observationId: storedRow.id,
            simulationPlanId: plan.planId,
            simulationPlanDigest: plan.planDigest,
            source: plan.planSource,
            requestProtocol: plan.requestProtocol,
            expectedResponseProtocol: plan.expectedResponseProtocol,
            responseProtocol: plan.responseProtocol,
            streaming: plan.planStreaming,
            associationValid: plan.planAssociationValid,
            latencyMilliseconds: plan.latencyMilliseconds,
            generationSpeed: plan.generationSpeed,
            generationDurationMilliseconds: plan.generationDurationMilliseconds,
            totalDurationMilliseconds: plan.totalDurationMilliseconds,
            inputUnits: plan.inputUnits,
            outputUnits: plan.outputUnits,
            expireTime: plan.expireTime,
          })
        }
        for (const [index, issue] of observationIssues(result).entries()) {
          issueData.push({
            observationId: storedRow.id,
            sequence: index,
            code: issue.code,
            severity: issue.severity === 'error' ? 'Error' : 'Warning',
            message: issue.message ?? null,
          })
        }
        for (const [index, event] of events.entries()) {
          eventData.push({
            observationId: storedRow.id,
            sequence: index,
            kind: event.kind,
            elapsedMilliseconds: event.elapsedMilliseconds,
            wallTime: event.wallTime,
            bytes: event.bytes,
            outputUnits: event.outputUnits,
          })
        }
      }
      observations.push({
        observationId: storedRow?.id ?? record.id,
        unitId: storedRow?.unitId ?? null,
        eventCount: storedRow === undefined ? 0 : events.length,
      })
    }

    await tx.observationTiming.createMany({
      data: timingData,
      skipDuplicates: true,
    })
    if (usageData.length > 0) {
      await tx.observationUsage.createMany({
        data: usageData,
        skipDuplicates: true,
      })
    }
    if (planData.length > 0) {
      await tx.observationPlan.createMany({
        data: planData,
        skipDuplicates: true,
      })
    }
    if (issueData.length > 0) {
      await tx.observationIssue.createMany({
        data: issueData,
        skipDuplicates: true,
      })
    }
    if (eventData.length > 0) {
      await tx.observationEvent.createMany({
        data: eventData,
        skipDuplicates: true,
      })
    }

    return {
      observations,
      eventCount: eventData.length,
      unitCount: unitIds.size,
    }
  })

  return result
}

export async function persistObservation(db: Database, input: PersistObservationInput): Promise<PersistedObservation> {
  const result = await persistObservationBatch(db, [{
    id: randomUUID(),
    input,
  }])
  const observation = result.observations[0]
  if (observation === undefined) {
    throw new Error('Observation batch did not return a persisted observation')
  }
  return observation
}
