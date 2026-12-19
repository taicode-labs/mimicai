import { experimentSpecificationViewOf } from '@modules/experiment'
import {
  type AttributedObservation,
  storedGatewayAvailabilityOf,
} from '@modules/measurement'
import {
  observationAnalysisRow,
  observationApiDetails,
  type ObservationDetailsRow,
  probePurposeOf,
} from '@modules/observation'

import type { MetricRow, MonitorRow } from './model'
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
    experimentSpecification: experimentSpecificationViewOf(row.experimentSpecification),
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function toSampleView(row: ObservationDetailsRow, attribution: AttributedObservation | null): MonitorSampleView {
  if (row.monitorId === null) {
    throw new Error('Monitor observation is missing monitorId')
  }
  return {
    id: row.id,
    monitorId: row.monitorId,
    phase: monitorSamplePhaseOf(row.phase),
    stage: row.stage,
    trigger: row.trigger,
    sequence: row.sequence,
    scheduledTime: (row.scheduledTime ?? row.startedTime).toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    protocol: row.protocol as MonitorSampleView['protocol'],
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
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    errorCode: row.errorCode,
    attribution: row.phase === 'Probe' ? null : attribution,
    details: observationApiDetails(row),
  }
}

export function metricRowOf(row: ObservationDetailsRow): MetricRow {
  const analysis = observationAnalysisRow(row)
  return {
    id: row.id,
    phase: monitorSamplePhaseOf(row.phase),
    comparisonGroupId: analysis?.comparisonGroupId ?? row.comparisonGroupId,
    probeEndpoint: analysis?.probeEndpoint ?? (
      row.probeEndpoint === 'TargetGateway'
        ? 'gateway'
        : row.probeEndpoint === 'MimicaiService'
          ? 'mimicai'
          : null
    ),
    protocol: row.protocol,
    model: row.model,
    streaming: row.streaming,
    succeeded: row.succeeded,
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    errorCode: row.errorCode,
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
    context: analysis?.context ?? null,
    plan: analysis?.plan ?? null,
    issues: analysis?.issues ?? [],
    observation: row,
  }
}
