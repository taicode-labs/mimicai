import type { MonitorSampleSummary } from './schema'

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const MONITOR_SAMPLE_CSV_HEADERS = [
  'id',
  'monitorId',
  'phase',
  'stage',
  'trigger',
  'sequence',
  'sampleSequence',
  'scheduledTime',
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
  'comparisonGroupId',
  'probeEndpoint',
  'probePurpose',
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
  'errorCode',
  'attributionStatus',
  'mimicaiServiceLatencyMilliseconds',
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'gatewayLatencyMilliseconds',
  'gatewayDurationMilliseconds',
  'generationSpeedLoss',
  'throughputSpeedLoss',
  'usageUnit',
] as const

export function createMonitorCsv(rows: readonly MonitorSampleSummary[], usageUnit: string): string {
  const lines = [
    MONITOR_SAMPLE_CSV_HEADERS.join(','),
    ...rows.map((row) => MONITOR_SAMPLE_CSV_HEADERS.map((key) => (
      key === 'usageUnit' ? csvCell(usageUnit) : csvCell(row[key])
    )).join(',')),
  ]
  return `${lines.join('\n')}\n`
}
