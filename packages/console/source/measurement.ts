import type { DatasetProtocol } from '@root/services/mimicai'

export interface MeasurementLabels {
  readonly usageUnit: string
  readonly usageLabel: string
  readonly speedUnit: string
  readonly inputLabel: string
  readonly outputLabel: string
  readonly totalLabel: string
  readonly latencyLabel: string
}

export const NEUTRAL_SPEED_UNIT = '协议单位/s'

const FALLBACK_MEASUREMENT: MeasurementLabels = {
  usageUnit: 'unit',
  usageLabel: '计量',
  speedUnit: NEUTRAL_SPEED_UNIT,
  inputLabel: '输入计量',
  outputLabel: '输出计量',
  totalLabel: '总计量',
  latencyLabel: '响应延迟',
}

/**
 * 数据库只保存中立的计量数值，具体单位与延迟语义由协议适配器描述。
 * 协议尚未加载时回退到中性标签，避免把 Token 等供应商术语写进通用 UI。
 */
export function measurementLabels(protocol: Pick<DatasetProtocol, 'measurement'> | null | undefined, streaming: boolean): MeasurementLabels {
  if (protocol === null || protocol === undefined) return FALLBACK_MEASUREMENT
  const { usageUnit, usageLabel, latencyLabel, streamingLatencyLabel } = protocol.measurement
  return {
    usageUnit,
    usageLabel,
    speedUnit: `${usageLabel}/s`,
    inputLabel: `输入 ${usageLabel}`,
    outputLabel: `输出 ${usageLabel}`,
    totalLabel: `总 ${usageLabel}`,
    latencyLabel: streaming ? streamingLatencyLabel : latencyLabel,
  }
}
