import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'

import {
  availabilityLevelOf,
  availabilityRateOf,
  type AvailabilityLevel,
} from '@root/base/monitor-availability'
import { trustedPrimaryUnit } from '@root/measurement'
import { monitorState } from '@root/monitor-status'

import type {
  MonitorView,
} from '@root/services/mimicai'
import { getActiveLocale, translate } from '@root/locale'

export const OVERVIEW_WINDOW_DAYS = 7

export interface OverviewTrendBucket {
  readonly startTime: string
  readonly sampleCount: number
  readonly availabilityTotal: number
  readonly availabilitySuccess: number
  readonly availabilityRate: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

export interface OverviewMonitorTrend {
  readonly buckets: readonly OverviewTrendBucket[]
  readonly sampleCount: number
  readonly availabilityTotal: number
  readonly availabilitySuccess: number
  readonly availabilityRate: number | null
  readonly latencyAverageMilliseconds: number | null
  readonly durationAverageMilliseconds: number | null
  readonly generationSpeedLossAverage: number | null
  readonly throughputSpeedLossAverage: number | null
}

export { availabilityLevelOf, availabilityRateOf, type AvailabilityLevel }

function ratioPercent(value: number | null): number | null {
  return value === null || !Number.isFinite(value) ? null : value * 100
}

export function trendFromMonitor(monitor: MonitorView): OverviewMonitorTrend {
  const unit = trustedPrimaryUnit(monitor.conclusion)
  return {
    buckets: monitor.trend.map((bucket) => ({
      startTime: bucket.startTime,
      sampleCount: bucket.total,
      availabilityTotal: bucket.availability.total,
      availabilitySuccess: bucket.availability.success,
      availabilityRate: bucket.availability.successRate,
      gatewayLatencyMilliseconds: bucket.gatewayLatencyMilliseconds,
      gatewayDurationMilliseconds: bucket.gatewayDurationMilliseconds,
      generationSpeedLossPercent: ratioPercent(bucket.generationSpeedLoss),
      throughputSpeedLossPercent: ratioPercent(bucket.throughputSpeedLoss),
    })),
    sampleCount: monitor.conclusion.formal.total,
    availabilityTotal: monitor.summary.availability.total,
    availabilitySuccess: monitor.summary.availability.success,
    availabilityRate: monitor.summary.availability.successRate,
    latencyAverageMilliseconds: unit?.gatewayLatency?.estimateMilliseconds ?? null,
    durationAverageMilliseconds: unit?.gatewayDuration?.estimateMilliseconds ?? null,
    generationSpeedLossAverage: unit?.generationSpeedLoss?.estimate ?? null,
    throughputSpeedLossAverage: unit?.throughputSpeedLoss?.estimate ?? null,
  }
}

export function formatRelativeTime(value: string | null): string {
  if (value === null) return translate("尚未采样")
  return formatRelativeTimeLabel(value, { locale: getActiveLocale() })
}

export function formatTrendTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(getActiveLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function sortOverviewMonitors(monitors: readonly MonitorView[]): MonitorView[] {
  function rank(monitor: MonitorView): number {
    if (!monitor.enabled) return 4
    const state = monitorState(monitor)
    if (state.tone === 'danger') return 0
    if (state.tone === 'warning') return 1
    if (state.tone === 'info') return 2
    return 3
  }

  return [...monitors].sort((left, right) => {
    const rankDifference = rank(left) - rank(right)
    if (rankDifference !== 0) return rankDifference
    const leftTime = new Date(left.lastSampleTime ?? left.updatedTime).getTime()
    const rightTime = new Date(right.lastSampleTime ?? right.updatedTime).getTime()
    return rightTime - leftTime
  })
}
