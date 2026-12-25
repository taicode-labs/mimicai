import type {
  ChartConfig,
  ChartLegendSeries,
} from '@taicode/common-web/ui'

import {
  gatewayDurationLossExplanation,
  gatewayDurationLossDirection,
  gatewayDurationLossLabel,
  gatewayEmptyLossDirection,
  gatewayEmptyLossExplanation,
  gatewayEmptyLossLabel,
  gatewayLatencyLossDirection,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  gatewayPayloadLossDirection,
  gatewayPayloadLossExplanation,
  gatewayPayloadLossLabel,
  generationSpeedLossDirection,
  generationSpeedLossExplanation,
  mimicaiBaselineExplanation,
  mimicaiSelfBenchmarkLabel,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
} from '@root/measurement'
import { translate } from '@root/locale'

export function latencyLossChartConfig(gatewayName: string): ChartConfig {
  return {
    gatewayLatencyMilliseconds: {
      label: gatewayLatencyLossLabel(gatewayName),
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayDurationMilliseconds: {
      label: gatewayDurationLossLabel(gatewayName),
      color: 'var(--chart-cat-5)',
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
      label: mimicaiSelfBenchmarkLabel(),
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
}

export const LATENCY_LOSS_SERIES = [
  { key: 'gatewayLatencyMilliseconds' },
  { key: 'gatewayDurationMilliseconds' },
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
    get label() { return translate("生成速度损失") },
    color: 'var(--chart-cat-1)',
    unit: '%',
    fractionDigits: 2,
  },
  throughputSpeedLossPercent: {
    get label() { return translate("吞吐速度损失") },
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

export function latencyMetricDescriptions(gatewayName: string): Record<string, string> {
  return {
    gatewayLatencyMilliseconds: gatewayLatencyLossExplanation(gatewayName),
    gatewayDurationMilliseconds: gatewayDurationLossExplanation(gatewayName),
    gatewayEmptyLatencyMilliseconds: gatewayEmptyLossExplanation(),
    gatewayPayloadLatencyMilliseconds: gatewayPayloadLossExplanation(),
    mimicaiServiceLatencyMilliseconds: mimicaiBaselineExplanation(),
  }
}

export function latencyMetricDirections(_gatewayName: string): Readonly<Record<string, {
  readonly positive: string
  readonly negative: string
}>> {
  void _gatewayName
  return {
    gatewayLatencyMilliseconds: gatewayLatencyLossDirection(),
    gatewayDurationMilliseconds: gatewayDurationLossDirection(),
    gatewayEmptyLatencyMilliseconds: gatewayEmptyLossDirection(),
    gatewayPayloadLatencyMilliseconds: gatewayPayloadLossDirection(),
  }
}

export const SPEED_LOSS_DESCRIPTIONS: Readonly<Record<string, string>> = {
  generationSpeedLossPercent: generationSpeedLossExplanation(),
  throughputSpeedLossPercent: throughputSpeedLossExplanation(),
}

export const SPEED_LOSS_DIRECTIONS: Readonly<Record<string, {
  readonly positive: string
  readonly negative: string
}>> = {
  generationSpeedLossPercent: generationSpeedLossDirection(),
  throughputSpeedLossPercent: throughputSpeedLossDirection(),
}
