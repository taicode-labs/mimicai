import type { ObservationAttributionUnit } from '@modules/measurement'

import type { TestExecutionRequestView } from './schema'

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function csvAttributionValue(row: TestExecutionRequestView, key: string): unknown {
  const attribution = row.attribution
  switch (key) {
    case 'attributionUnitKey':
      return attribution?.unitKey
    case 'plannedLatencyMilliseconds':
      return attribution?.plannedLatencyMilliseconds
    case 'plannedGenerationSpeed':
      return attribution?.plannedGenerationSpeed
    case 'plannedThroughputSpeed':
      return attribution?.plannedThroughputSpeed
    case 'mimicaiServiceLatencyMilliseconds':
      return attribution?.mimicaiServiceLatencyMilliseconds
    case 'gatewayEmptyLatencyMilliseconds':
      return attribution?.gatewayEmptyLatencyMilliseconds
    case 'gatewayPayloadLatencyMilliseconds':
      return attribution?.gatewayPayloadLatencyMilliseconds
    case 'gatewayLatencyMilliseconds':
      return attribution?.gatewayLatencyMilliseconds
    case 'gatewayDurationMilliseconds':
      return attribution?.gatewayDurationMilliseconds
    case 'generationSpeedLoss':
      return attribution?.generationSpeedLoss
    case 'throughputSpeedLoss':
      return attribution?.throughputSpeedLoss
    case 'planAssociationValid':
      return attribution?.planAssociationValid
    case 'attributionValidity':
      return attribution?.validity
    case 'attributionValidityReasons':
      return attribution?.validityReasons.map((reason) => reason.code).join(';')
    case 'methodologyVersion':
      return attribution?.methodologyVersion
    default:
      return undefined
  }
}

function csvInstrumentHealthValue(health: ObservationAttributionUnit['instrumentHealth'] | undefined, key: string): unknown {
  if (health === undefined) return undefined
  switch (key) {
    case 'instrumentHealthValidity':
      return health.sampleCount === 0 ? 'unobserved' : health.validity
    case 'instrumentHealthSampleCount':
      return health.sampleCount
    case 'instrumentEventLoopP95Milliseconds':
      return health.metrics.eventLoopDelayMilliseconds
    case 'instrumentTimerDriftMilliseconds':
      return health.metrics.timerDriftMilliseconds
    case 'instrumentQueueDepth':
      return health.metrics.queueDepth
    case 'instrumentQueueCapacity':
      return health.metrics.queueCapacity
    case 'instrumentQueueOverflowCount':
      return health.metrics.queueOverflowCount
    case 'instrumentBufferOverflowCount':
      return health.metrics.instrumentBufferOverflowCount
    case 'instrumentBufferDroppedCount':
      return health.metrics.instrumentBufferDroppedCount
    case 'instrumentWriteLatencyMilliseconds':
      return health.metrics.writeLatencyMilliseconds
    case 'instrumentCpuPercent':
      return health.metrics.cpuPercent
    case 'instrumentMemoryUsedRatio':
      return health.metrics.memoryUsedRatio
    case 'instrumentHealthPolicyVersion':
      return health.policyVersion
    case 'instrumentHealthReasons':
      return health.issues
        .filter((issue) => issue.code.startsWith('INSTRUMENT_') || issue.code.startsWith('OBSERVATION_'))
        .map((issue) => issue.code)
        .join(';')
    default:
      return undefined
  }
}

export function createCsv(rows: readonly TestExecutionRequestView[], usageUnit: string, healthByUnit: ReadonlyMap<string, ObservationAttributionUnit['instrumentHealth']>): string {
  const headers = [
    'phase',
    'stage',
    'sequence',
    'offsetMilliseconds',
    'startedTime',
    'finishedTime',
    'method',
    'path',
    'requestProtocol',
    'responseSource',
    'expectedResponseProtocol',
    'responseProtocol',
    'model',
    'streaming',
    'concurrency',
    'requestBytes',
    'responseBytes',
    'statusCode',
    'succeeded',
    'gatewayAvailability',
    'latencyMilliseconds',
    'totalDurationMilliseconds',
    'inputUnits',
    'outputUnits',
    'generationSpeed',
    'throughputSpeed',
    'comparisonGroupId',
    'probeEndpoint',
    'probePurpose',
    'attributionUnitKey',
    'plannedLatencyMilliseconds',
    'plannedGenerationSpeed',
    'plannedThroughputSpeed',
    'mimicaiServiceLatencyMilliseconds',
    'gatewayEmptyLatencyMilliseconds',
    'gatewayPayloadLatencyMilliseconds',
    'gatewayLatencyMilliseconds',
    'gatewayDurationMilliseconds',
    'generationSpeedLoss',
    'throughputSpeedLoss',
    'planAssociationValid',
    'attributionValidity',
    'attributionValidityReasons',
    'methodologyVersion',
    'instrumentHealthValidity',
    'instrumentHealthSampleCount',
    'instrumentEventLoopP95Milliseconds',
    'instrumentTimerDriftMilliseconds',
    'instrumentQueueDepth',
    'instrumentQueueCapacity',
    'instrumentQueueOverflowCount',
    'instrumentBufferOverflowCount',
    'instrumentBufferDroppedCount',
    'instrumentWriteLatencyMilliseconds',
    'instrumentCpuPercent',
    'instrumentMemoryUsedRatio',
    'instrumentHealthPolicyVersion',
    'instrumentHealthReasons',
    'errorCode',
    'details',
    'usageUnit',
  ] as const
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => {
      if (key === 'usageUnit') return csvCell(usageUnit)
      const health = row.attribution === null
        ? undefined
        : healthByUnit.get(row.attribution.unitKey)
      const healthValue = csvInstrumentHealthValue(health, key)
      if (healthValue !== undefined) return csvCell(healthValue)
      const attributionValue = csvAttributionValue(row, key)
      return csvCell(
        attributionValue === undefined
          ? (row as unknown as Record<string, unknown>)[key]
          : attributionValue,
      )
    }).join(',')),
  ]
  return `${lines.join('\n')}\n`
}
