import {
  type AttributedObservation,
  observationSpeeds,
} from '@modules/measurement'
import {
  gatewayAvailabilityOfObservation,
  observationApiDetails,
  type ObservationDetailsRow,
  observationGenerationDurationMilliseconds,
  observationLatencyMilliseconds,
  probePurposeOf,
} from '@modules/observation'
import { testSpecificationViewOf } from '@modules/specification'

import type { MonitorRow } from './model'
import type { MonitorSampleView, MonitorView } from './schema'
import type { MonitorSamplePhase } from './stats'

function monitorSamplePhaseOf(phase: ObservationDetailsRow['phase']): MonitorSamplePhase {
  if (phase === 'Probe') return 'probe'
  if (phase === 'Monitor') return 'monitor'
  throw new Error(`Monitor observation cannot have ${phase} phase`)
}

export function toView(row: MonitorRow): MonitorView {
  return {
    id: row.id,
    name: row.name,
    builtIn: row.builtIn,
    description: row.description,
    intervalMilliseconds: row.intervalMilliseconds,
    windowDays: row.windowDays,
    enabled: row.enabled,
    nextSampleTime: row.nextSampleTime?.toISOString() ?? null,
    lastSampleTime: row.lastSampleTime?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastErrorCode: row.lastErrorCode,
    testSpecification: testSpecificationViewOf(row.testSpecification),
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

function attributionStatusOf(phase: MonitorSampleView['phase'], succeeded: boolean, attribution: AttributedObservation | null): MonitorSampleView['attributionStatus'] {
  if (phase === 'probe') return 'not_applicable'
  if (!succeeded || attribution === null) return 'unavailable'
  if (!attribution.planAssociationValid || attribution.validity === 'invalid') {
    return 'invalid'
  }
  return attribution.validity
}

export function toSampleView(row: ObservationDetailsRow, attribution: AttributedObservation | null, sampleSequence: number | null): MonitorSampleView {
  if (row.monitorId === null) {
    throw new Error('Monitor observation is missing monitorId')
  }
  const timingFact = row.timing === null
    ? null
    : {
        streaming: row.streaming,
        latencySource: row.timing.latencySource,
        firstByteMilliseconds: row.timing.firstByteMilliseconds,
        firstContentMilliseconds: row.timing.firstContentMilliseconds,
        totalDurationMilliseconds: row.timing.totalDurationMilliseconds,
      }
  const speeds = observationSpeeds({
    protocol: row.protocol,
    succeeded: row.succeeded,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    generationDurationMilliseconds: timingFact === null
      ? null
      : observationGenerationDurationMilliseconds(timingFact),
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    plan: row.plan === null
      ? null
      : {
          source: row.plan.source,
          requestProtocol: row.plan.requestProtocol,
          expectedResponseProtocol: row.plan.expectedResponseProtocol,
          responseProtocol: row.plan.responseProtocol,
          associationValid: row.plan.associationValid,
          inputUnits: row.plan.inputUnits,
          outputUnits: row.plan.outputUnits,
        },
  })
  const responseSource = row.plan?.source
  const phase = monitorSamplePhaseOf(row.phase)
  const attributionStatus = attributionStatusOf(phase, row.succeeded, attribution)
  const attributed = attributionStatus === 'valid' || attributionStatus === 'degraded'
  const targetGateway = row.phase === 'Monitor' || row.probeEndpoint === 'TargetGateway'
  return {
    id: row.id,
    monitorId: row.monitorId,
    phase,
    stage: row.stage,
    trigger: row.trigger,
    sequence: row.sequence,
    sampleSequence,
    scheduledTime: (row.scheduledTime ?? row.startedTime).toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    requestProtocol: row.protocol as MonitorSampleView['requestProtocol'],
    responseSource: responseSource === 'generated'
      || responseSource === 'sample'
      || responseSource === 'emptyTask'
      ? responseSource
      : null,
    expectedResponseProtocol: row.plan?.expectedResponseProtocol ?? null,
    responseProtocol: row.plan?.responseProtocol ?? null,
    model: row.model,
    streaming: row.streaming,
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint === 'TargetGateway'
      ? 'gateway'
      : row.probeEndpoint === 'MimicaiService'
        ? 'mimicai'
        : null,
    probePurpose: probePurposeOf(row),
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    statusCode: row.statusCode,
    succeeded: row.succeeded,
    gatewayAvailability: gatewayAvailabilityOfObservation({
      targetGateway,
      succeeded: row.succeeded,
      errorCode: row.errorCode,
      planAssociationValid: row.plan?.associationValid ?? null,
      metadata: row.metadata,
    }),
    latencyMilliseconds: timingFact === null
      ? null
      : observationLatencyMilliseconds(timingFact),
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: speeds.generationSpeed,
    throughputSpeed: speeds.throughputSpeed,
    errorCode: row.errorCode,
    attributionStatus,
    mimicaiServiceLatencyMilliseconds: attributed
      ? attribution?.mimicaiServiceLatencyMilliseconds ?? null
      : null,
    gatewayEmptyLatencyMilliseconds: attributed
      ? attribution?.gatewayEmptyLatencyMilliseconds ?? null
      : null,
    gatewayPayloadLatencyMilliseconds: attributed
      ? attribution?.gatewayPayloadLatencyMilliseconds ?? null
      : null,
    gatewayLatencyMilliseconds: attributed
      ? attribution?.gatewayLatencyMilliseconds ?? null
      : null,
    gatewayDurationMilliseconds: attributed
      ? attribution?.gatewayDurationMilliseconds ?? null
      : null,
    generationSpeedLoss: attributed
      ? attribution?.generationSpeedLoss ?? null
      : null,
    throughputSpeedLoss: attributed
      ? attribution?.throughputSpeedLoss ?? null
      : null,
    attribution: row.phase === 'Probe' ? null : attribution,
    details: observationApiDetails(row),
  }
}
