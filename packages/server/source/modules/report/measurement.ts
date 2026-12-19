import { getBuiltinProtocol } from '@root/protocols'

const fallbackMeasurement = {
  usageUnit: 'unit',
  usageLabel: '计量',
  latencyLabel: '响应延迟',
  streamingLatencyLabel: '首内容延迟',
}

export function measurementOf(protocolId: string) {
  return getBuiltinProtocol(protocolId)?.measurement ?? fallbackMeasurement
}
