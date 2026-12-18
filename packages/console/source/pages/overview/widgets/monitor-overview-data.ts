import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'

import { trustedPrimaryUnit } from '@root/measurement'
import {
  monitorState,
  type MonitorState,
} from '@root/monitor-status'

import type {
  DatasetProtocol,
  MonitorDetail,
  MonitorView,
} from '@root/services/mimicai'

export const OVERVIEW_WINDOW_DAYS = 7

export interface OverviewTrendBucket {
  readonly startTime: string
  readonly sampleCount: number
  readonly gatewayLatencyMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

export interface OverviewMonitorTrend {
  readonly buckets: readonly OverviewTrendBucket[]
  readonly sampleCount: number
  readonly latencyAverageMilliseconds: number | null
  readonly generationSpeedLossAverage: number | null
  readonly throughputSpeedLossAverage: number | null
}

export interface OverviewTrendState {
  readonly data: OverviewMonitorTrend | null
  readonly loading: boolean
  readonly failed: boolean
}

export interface GatewayMonitorGroup {
  readonly gatewayId: string
  readonly gatewayName: string
  readonly monitors: readonly MonitorView[]
  readonly primary: MonitorView
  readonly state: MonitorState
  readonly protocols: readonly DatasetProtocol[]
  readonly lastSampleTime: string | null
  readonly monitorCount: number
}

interface WeightedValue {
  readonly value: number | null
  readonly weight: number
}

interface TrendBucketAggregate {
  readonly startTime: string
  readonly latency: WeightedValue[]
  readonly generation: WeightedValue[]
  readonly throughput: WeightedValue[]
}

function ratioPercent(value: number | null): number | null {
  return value === null || !Number.isFinite(value) ? null : value * 100
}

export function trendFromMonitor(monitor: MonitorView): OverviewMonitorTrend {
  const unit = trustedPrimaryUnit(monitor.conclusion)
  return {
    buckets: monitor.trend.map((bucket) => ({
      startTime: bucket.startTime,
      sampleCount: bucket.total,
      gatewayLatencyMilliseconds: bucket.gatewayLatencyMilliseconds,
      generationSpeedLossPercent: ratioPercent(bucket.generationSpeedLoss),
      throughputSpeedLossPercent: ratioPercent(bucket.throughputSpeedLoss),
    })),
    sampleCount: monitor.conclusion.formal.total,
    latencyAverageMilliseconds: unit?.gatewayLatency?.estimateMilliseconds ?? null,
    generationSpeedLossAverage: unit?.generationSpeedLoss?.estimate ?? null,
    throughputSpeedLossAverage: unit?.throughputSpeedLoss?.estimate ?? null,
  }
}

export function trendFromDetail(detail: MonitorDetail): OverviewMonitorTrend {
  const attribution = detail.summary.attribution
  const trusted = attribution.validity !== 'invalid'
  return {
    buckets: detail.buckets.map((bucket) => {
      const conclusion = bucket.attribution.conclusion
      const primary = conclusion.validity === 'invalid'
        ? null
        : conclusion.primaryUnit
      return {
        startTime: bucket.startTime,
        sampleCount: bucket.total,
        gatewayLatencyMilliseconds: primary?.gatewayLatency?.estimateMilliseconds ?? null,
        generationSpeedLossPercent: ratioPercent(
          primary?.generationSpeedLoss?.estimate ?? null,
        ),
        throughputSpeedLossPercent: ratioPercent(
          primary?.throughputSpeedLoss?.estimate ?? null,
        ),
      }
    }),
    sampleCount: detail.summary.total,
    latencyAverageMilliseconds: trusted
      ? attribution.gatewayLatency.averageMilliseconds
      : null,
    generationSpeedLossAverage: trusted
      ? attribution.generationSpeedLoss.average
      : null,
    throughputSpeedLossAverage: trusted
      ? attribution.throughputSpeedLoss.average
      : null,
  }
}

function monitorAttentionRank(monitor: MonitorView): number {
  if (!monitor.enabled) return 4
  const state = monitorState(monitor)
  if (state.tone === 'danger') return 0
  if (state.tone === 'warning') return 1
  if (state.tone === 'info') return 2
  return 3
}

export function formatRelativeTime(value: string | null): string {
  if (value === null) return '尚未采样'
  return formatRelativeTimeLabel(value, { locale: 'zh-CN' })
}

export function formatTrendTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function aggregateMonitorState(monitors: readonly MonitorView[]): MonitorState {
  const enabled = monitors.filter((monitor) => monitor.enabled)
  const states = enabled.map((monitor) => monitorState(monitor))
  const dangerCount = states.filter((state) => state.tone === 'danger').length
  const warningCount = states.filter((state) => state.tone === 'warning').length
  const waitingCount = states.filter((state) => state.tone === 'info').length

  if (monitors.length === 0) return { label: '未配置', tone: 'neutral' }
  if (enabled.length === 0) return { label: '全部停用', tone: 'warning' }
  if (dangerCount > 0) return { label: `${dangerCount} 个需要处理`, tone: 'danger' }
  if (warningCount > 0) return { label: `${warningCount} 个测量降级`, tone: 'warning' }
  if (waitingCount > 0) return { label: '等待首批样本', tone: 'info' }
  return { label: '运行正常', tone: 'success' }
}

function weightedAverage(values: readonly WeightedValue[]): number | null {
  let total = 0
  let weight = 0
  for (const entry of values) {
    if (entry.value === null || !Number.isFinite(entry.value)) continue
    const entryWeight = entry.weight > 0 ? entry.weight : 1
    total += entry.value * entryWeight
    weight += entryWeight
  }
  return weight === 0 ? null : total / weight
}

function combineMonitorTrends(trends: readonly OverviewMonitorTrend[]): OverviewMonitorTrend | null {
  if (trends.length === 0) return null
  if (trends.length === 1) return trends[0] ?? null

  const bucketsByStartTime = new Map<string, TrendBucketAggregate>()
  for (const trend of trends) {
    for (const bucket of trend.buckets) {
      let aggregate = bucketsByStartTime.get(bucket.startTime)
      if (aggregate === undefined) {
        aggregate = {
          startTime: bucket.startTime,
          latency: [],
          generation: [],
          throughput: [],
        }
        bucketsByStartTime.set(bucket.startTime, aggregate)
      }
      aggregate.latency.push({
        value: bucket.gatewayLatencyMilliseconds,
        weight: bucket.sampleCount,
      })
      aggregate.generation.push({
        value: bucket.generationSpeedLossPercent,
        weight: bucket.sampleCount,
      })
      aggregate.throughput.push({
        value: bucket.throughputSpeedLossPercent,
        weight: bucket.sampleCount,
      })
    }
  }

  return {
    buckets: [...bucketsByStartTime.values()]
      .sort((left, right) => left.startTime.localeCompare(right.startTime))
      .map((bucket) => ({
        startTime: bucket.startTime,
        sampleCount: Math.max(
          ...bucket.latency.map((entry) => entry.weight),
          ...bucket.generation.map((entry) => entry.weight),
          ...bucket.throughput.map((entry) => entry.weight),
          0,
        ),
        gatewayLatencyMilliseconds: weightedAverage(bucket.latency),
        generationSpeedLossPercent: weightedAverage(bucket.generation),
        throughputSpeedLossPercent: weightedAverage(bucket.throughput),
      })),
    sampleCount: trends.reduce((sum, trend) => sum + trend.sampleCount, 0),
    latencyAverageMilliseconds: weightedAverage(trends.map((trend) => ({
      value: trend.latencyAverageMilliseconds,
      weight: trend.sampleCount,
    }))),
    generationSpeedLossAverage: weightedAverage(trends.map((trend) => ({
      value: trend.generationSpeedLossAverage,
      weight: trend.sampleCount,
    }))),
    throughputSpeedLossAverage: weightedAverage(trends.map((trend) => ({
      value: trend.throughputSpeedLossAverage,
      weight: trend.sampleCount,
    }))),
  }
}

export function groupMonitorsByGateway(monitors: readonly MonitorView[], protocols: readonly DatasetProtocol[]): GatewayMonitorGroup[] {
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))
  const groups = new Map<string, MonitorView[]>()
  for (const monitor of monitors) {
    const gatewayId = monitor.experimentSpecification.gatewayEndpoint.gatewayId
    const current = groups.get(gatewayId)
    if (current === undefined) {
      groups.set(gatewayId, [monitor])
    } else {
      current.push(monitor)
    }
  }

  return [...groups.entries()].map(([gatewayId, gatewayMonitors]) => {
    const sorted = [...gatewayMonitors].sort((left, right) => {
      const rankDifference = monitorAttentionRank(left) - monitorAttentionRank(right)
      if (rankDifference !== 0) return rankDifference
      const leftTime = new Date(left.lastSampleTime ?? left.updatedTime).getTime()
      const rightTime = new Date(right.lastSampleTime ?? right.updatedTime).getTime()
      return rightTime - leftTime
    })
    const primary = sorted[0] ?? gatewayMonitors[0]!
    const uniqueProtocolIds = new Set(gatewayMonitors.map((monitor) => (
      monitor.experimentSpecification.gatewayEndpoint.protocol
    )))
    const lastSampleTime = gatewayMonitors
      .map((monitor) => monitor.lastSampleTime)
      .filter((value): value is string => value !== null)
      .sort((left, right) => right.localeCompare(left))[0] ?? null

    return {
      gatewayId,
      gatewayName: primary.experimentSpecification.gatewayEndpoint.gatewayName,
      monitors: gatewayMonitors,
      primary,
      state: aggregateMonitorState(gatewayMonitors),
      protocols: [...uniqueProtocolIds]
        .map((protocolId) => protocolById.get(protocolId))
        .filter((protocol): protocol is DatasetProtocol => protocol !== undefined),
      lastSampleTime,
      monitorCount: gatewayMonitors.length,
    }
  })
}

export function gatewayMonitorRank(group: GatewayMonitorGroup): number {
  if (group.state.tone === 'danger') return 0
  if (group.state.tone === 'warning') return 1
  if (group.state.tone === 'info') return 2
  if (group.monitors.some((monitor) => monitor.enabled)) return 3
  return 4
}

export function gatewayTrendState(group: GatewayMonitorGroup, trendStates: Readonly<Record<string, OverviewTrendState>>): OverviewTrendState {
  const states = group.monitors.map((monitor): OverviewTrendState => {
    if (monitor.windowDays === OVERVIEW_WINDOW_DAYS) {
      return {
        data: trendFromMonitor(monitor),
        loading: false,
        failed: false,
      }
    }
    return trendStates[monitor.id] ?? {
      data: null,
      loading: true,
      failed: false,
    }
  })
  const combined = combineMonitorTrends(
    states
      .map((state) => state.data)
      .filter((trend): trend is OverviewMonitorTrend => trend !== null),
  )
  return {
    data: combined,
    loading: states.some((state) => state.loading),
    failed: combined === null && states.some((state) => state.failed),
  }
}
