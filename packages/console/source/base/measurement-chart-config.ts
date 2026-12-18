import type {
  ChartConfig,
  ChartLegendSeries,
} from '@taicode/common-web/ui'

import {
  gatewayEmptyLossLabel,
  gatewayLossLabel,
  gatewayPayloadLossLabel,
} from '@root/measurement'

export function latencyLossChartConfig(gatewayName: string): ChartConfig {
  return {
    gatewayLatencyMilliseconds: {
      label: gatewayLossLabel(gatewayName),
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayEmptyLatencyMilliseconds: {
      label: gatewayEmptyLossLabel(gatewayName),
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayPayloadLatencyMilliseconds: {
      label: gatewayPayloadLossLabel(gatewayName),
      color: 'var(--chart-cat-3)',
      unit: 'ms',
      fractionDigits: 1,
    },
    mimicaiServiceLatencyMilliseconds: {
      label: 'MimicAI 探测服务损失',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
}

export const LATENCY_LOSS_SERIES = [
  { key: 'gatewayLatencyMilliseconds' },
  { key: 'gatewayEmptyLatencyMilliseconds' },
  { key: 'gatewayPayloadLatencyMilliseconds' },
  { key: 'mimicaiServiceLatencyMilliseconds' },
] as const satisfies readonly ChartLegendSeries[]

export const LATENCY_LOSS_DEFAULT_HIDDEN_KEYS = [
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'mimicaiServiceLatencyMilliseconds',
] as const

export const SPEED_LOSS_CHART_CONFIG = {
  generationSpeedLossPercent: {
    label: '生成速度损失',
    color: 'var(--chart-cat-1)',
    unit: '%',
    fractionDigits: 2,
  },
  throughputSpeedLossPercent: {
    label: '吞吐速度损失',
    color: 'var(--chart-cat-5)',
    unit: '%',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

export const SPEED_LOSS_SERIES = [
  { key: 'generationSpeedLossPercent' },
  { key: 'throughputSpeedLossPercent' },
] as const satisfies readonly ChartLegendSeries[]

export const SPEED_LOSS_DEFAULT_HIDDEN_KEYS = [] as const

export function monitorLatencyLossChartConfig(gatewayName: string): ChartConfig {
  return {
    gatewayLatencyP50Milliseconds: {
      label: `${gatewayLossLabel(gatewayName)} P50`,
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayLatencyP95Milliseconds: {
      label: `${gatewayLossLabel(gatewayName)} P95`,
      color: 'var(--chart-cat-6)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayEmptyLatencyMilliseconds: {
      label: `${gatewayEmptyLossLabel(gatewayName)} P50`,
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayPayloadLatencyMilliseconds: {
      label: `${gatewayPayloadLossLabel(gatewayName)} P50`,
      color: 'var(--chart-cat-3)',
      unit: 'ms',
      fractionDigits: 1,
    },
    mimicaiServiceLatencyMilliseconds: {
      label: 'MimicAI 探测服务损失 P50',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
}

export const MONITOR_LATENCY_LOSS_SERIES = [
  { key: 'gatewayLatencyP50Milliseconds' },
  { key: 'gatewayLatencyP95Milliseconds' },
  { key: 'gatewayEmptyLatencyMilliseconds' },
  { key: 'gatewayPayloadLatencyMilliseconds' },
  { key: 'mimicaiServiceLatencyMilliseconds' },
] as const satisfies readonly ChartLegendSeries[]

export const MONITOR_LATENCY_LOSS_DEFAULT_HIDDEN_KEYS = [
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'mimicaiServiceLatencyMilliseconds',
] as const

export const MONITOR_SPEED_LOSS_CHART_CONFIG = {
  generationSpeedLossP50Percent: {
    label: '生成速度损失 P50',
    color: 'var(--chart-cat-1)',
    unit: '%',
    fractionDigits: 2,
  },
  generationSpeedLossP95Percent: {
    label: '生成速度损失 P95',
    color: 'var(--chart-cat-6)',
    unit: '%',
    fractionDigits: 2,
  },
  throughputSpeedLossP50Percent: {
    label: '吞吐速度损失 P50',
    color: 'var(--chart-cat-5)',
    unit: '%',
    fractionDigits: 2,
  },
  throughputSpeedLossP95Percent: {
    label: '吞吐速度损失 P95',
    color: 'var(--chart-cat-4)',
    unit: '%',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

export const MONITOR_SPEED_LOSS_SERIES = [
  { key: 'generationSpeedLossP50Percent' },
  { key: 'generationSpeedLossP95Percent' },
  { key: 'throughputSpeedLossP50Percent' },
  { key: 'throughputSpeedLossP95Percent' },
] as const satisfies readonly ChartLegendSeries[]

export const MONITOR_SPEED_LOSS_DEFAULT_HIDDEN_KEYS = [] as const
