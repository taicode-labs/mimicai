import type { ReactNode } from 'react'
import { RadioTowerIcon } from 'lucide-react'
import {
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import {
  SurfaceCard,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'
import {
  formatDuration,
  formatPercent,
} from '@taicode/common-base/format'

import { hasSeriesValues } from '@root/base/chart-series'
import { SPEED_LOSS_CHART_CONFIG } from '@root/base/measurement-chart-config'
import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
} from '@root/measurement'

import {
  availabilityLevelOf,
  availabilityRateOf,
  formatRelativeTime,
  formatTrendTime,
  type AvailabilityLevel,
  type OverviewMonitorTrend,
} from './monitor-overview-data'

import type {
  DatasetProtocol,
  MonitorView,
} from '@root/services/mimicai'

type TrendBucket = OverviewMonitorTrend['buckets'][number]

export interface OverviewMonitorCardProps {
  readonly monitor: MonitorView
  readonly protocol: DatasetProtocol | null
  readonly trend: OverviewMonitorTrend | null
  readonly loading: boolean
  readonly failed: boolean
}

interface SparkProps {
  readonly points: readonly TrendBucket[]
  readonly height: number
  readonly className?: string
}

interface SpeedSparkProps extends SparkProps {
  readonly ariaLabel: string
}

interface MiniPlaceholderProps {
  readonly height: number
  readonly label: string
}

interface LoadingOrProps {
  readonly loading: boolean
  readonly failed: boolean
  readonly height: number
  readonly children: ReactNode
}

interface MiniChartFrameProps {
  readonly points: readonly TrendBucket[]
  readonly height: number
  readonly className?: string
  readonly maxBarSize: number
  readonly isMissing: (point: TrendBucket) => boolean
  readonly children: ReactNode
}

const LATENCY_MINI_CONFIG = {
  gatewayLatencyMilliseconds: {
    label: '目标网关延迟损失',
    color: 'var(--chart-cat-1)',
    unit: 'ms',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

const AVAILABILITY_MINI_CONFIG = {
  availabilityPercent: {
    label: '目标网关可用性',
    color: 'var(--success)',
    unit: '%',
    fractionDigits: 1,
  },
} as const satisfies ChartConfig

const AVAILABILITY_COLORS: Record<AvailabilityLevel, string> = {
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
  empty: 'var(--cf-line-overlay-strong)',
}

const ZERO_INCLUSIVE_DOMAIN: [((minimum: number) => number), ((maximum: number) => number)] = [
  (minimum: number) => Math.min(0, minimum),
  (maximum: number) => Math.max(0, maximum),
]

function latencyValue(trend: OverviewMonitorTrend | null): string {
  return formatSignedMilliseconds(trend?.latencyAverageMilliseconds ?? null)
}

function speedValue(trend: OverviewMonitorTrend | null): string {
  const value = trend?.generationSpeedLossAverage
    ?? trend?.throughputSpeedLossAverage
    ?? null
  return formatSignedRatio(value)
}

function availabilityValue(trend: OverviewMonitorTrend | null): string {
  if (trend === null) return '—'
  const rate = availabilityRateOf({
    total: trend.availabilityTotal,
    success: trend.availabilitySuccess,
    failed: trend.availabilityTotal - trend.availabilitySuccess,
    successRate: trend.availabilityRate,
  })
  return rate === null ? '无数据' : formatPercent(rate)
}

function availabilityDomain(points: readonly TrendBucket[]): [number, number] {
  const values = points
    .map((point) => point.availabilityRate)
    .filter((rate): rate is number => rate !== null)
    .map((rate) => rate * 100)
  if (values.length === 0) return [0, 100]
  const minimum = Math.min(...values)
  const lower = Math.max(0, Math.min(80, Math.floor((minimum - 5) / 10) * 10))
  return [lower, 100]
}

function MiniPlaceholder(props: MiniPlaceholderProps) {
  return (
    <div
      className="flex w-full items-center justify-center rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) text-ui-2xs text-muted-foreground"
      style={{ height: props.height }}
    >
      {props.label}
    </div>
  )
}

function MiniChartFrame(props: MiniChartFrameProps) {
  return (
    <div
      className={`relative w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
    >
      <div
        className="pointer-events-none absolute inset-x-[2px] bottom-[2px] top-[3px] grid"
        style={{
          gridTemplateColumns: `repeat(${props.points.length}, minmax(0, 1fr))`,
        }}
        aria-hidden="true"
      >
        {props.points.map((point) => (
          <span key={point.startTime} className="flex min-w-0 justify-center">
            {props.isMissing(point) ? (
              <span
                className="block h-full rounded-t-[2px] bg-(--cf-surface-recessed)"
                style={{
                  maxWidth: props.maxBarSize,
                  width: 'calc(100% - 1px)',
                }}
              />
            ) : null}
          </span>
        ))}
      </div>
      <div className="relative h-full">{props.children}</div>
    </div>
  )
}

function tooltipContent() {
  return (
    <ChartTooltipContent
      indicator="line"
      labelFormatter={(value) => formatTrendTime(String(value))}
    />
  )
}

function AvailabilitySpark(props: SparkProps) {
  const data = props.points.map((point) => {
    const availability = {
      total: point.availabilityTotal,
      success: point.availabilitySuccess,
      failed: point.availabilityTotal - point.availabilitySuccess,
      successRate: point.availabilityRate,
    }
    const rate = availabilityRateOf(availability)
    return {
      startTime: point.startTime,
      availabilityPercent: rate === null ? null : Math.round(rate * 1_000) / 10,
      level: availabilityLevelOf(availability),
    }
  })
  if (!data.some((point) => point.availabilityPercent !== null)) {
    return <MiniPlaceholder height={props.height} label="暂无可用性曲线" />
  }

  return (
    <MiniChartFrame
      points={props.points}
      height={props.height}
      className={props.className}
      maxBarSize={12}
      isMissing={(point) => (
        availabilityRateOf({
          total: point.availabilityTotal,
          success: point.availabilitySuccess,
          failed: point.availabilityTotal - point.availabilitySuccess,
          successRate: point.availabilityRate,
        }) === null
      )}
    >
      <ChartContainer
        config={AVAILABILITY_MINI_CONFIG}
        className="aspect-auto h-full w-full"
        role="img"
        aria-label="近 7 天目标网关可用性柱状趋势，绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下"
      >
        <BarChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={availabilityDomain(props.points)} />
          <ReferenceLine
            y={90}
            stroke="var(--warning)"
            strokeDasharray="2 3"
            strokeOpacity={0.7}
          />
          <ReferenceLine
            y={99}
            stroke="var(--success)"
            strokeDasharray="2 3"
            strokeOpacity={0.75}
          />
          <ChartTooltip
            allowEscapeViewBox={{ x: true, y: true }}
            offset={14}
            wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
            cursor={{ fill: 'var(--cf-surface-hover)' }}
            content={tooltipContent()}
          />
          <Bar
            dataKey="availabilityPercent"
            radius={[2, 2, 0, 0]}
            maxBarSize={12}
            isAnimationActive={false}
          >
            {data.map((point) => (
              <Cell
                key={point.startTime}
                fill={AVAILABILITY_COLORS[point.level]}
                fillOpacity={0.9}
              />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </MiniChartFrame>
  )
}

function LatencyLossSpark(props: SparkProps) {
  const data = [...props.points]
  if (!hasSeriesValues(data, 'gatewayLatencyMilliseconds')) {
    return <MiniPlaceholder height={props.height} label="暂无延迟曲线" />
  }

  return (
    <MiniChartFrame
      points={props.points}
      height={props.height}
      className={props.className}
      maxBarSize={14}
      isMissing={(point) => point.gatewayLatencyMilliseconds === null}
    >
      <ChartContainer
        config={LATENCY_MINI_CONFIG}
        className="aspect-auto h-full w-full"
        role="img"
        aria-label="近 7 天目标网关延迟损失曲线趋势，正值表示增加延迟"
      >
        <LineChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
          <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
          <ChartTooltip
            allowEscapeViewBox={{ x: true, y: true }}
            offset={14}
            wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
            cursor={{ stroke: 'var(--cf-line-overlay-strong)', strokeDasharray: '2 3' }}
            content={tooltipContent()}
          />
          <Line
            dataKey="gatewayLatencyMilliseconds"
            type="monotone"
            stroke="var(--color-gatewayLatencyMilliseconds)"
            strokeWidth={1.75}
            dot={false}
            activeDot={{ r: 2.5, strokeWidth: 0 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </MiniChartFrame>
  )
}

function SpeedLossSpark(props: SpeedSparkProps) {
  const data = [...props.points]
  const hasGeneration = hasSeriesValues(data, 'generationSpeedLossPercent')
  const hasThroughput = hasSeriesValues(data, 'throughputSpeedLossPercent')
  if (!hasGeneration && !hasThroughput) {
    return <MiniPlaceholder height={props.height} label="暂无速度曲线" />
  }

  return (
    <MiniChartFrame
      points={props.points}
      height={props.height}
      className={props.className}
      maxBarSize={12}
      isMissing={(point) => (
        point.generationSpeedLossPercent === null
        && point.throughputSpeedLossPercent === null
      )}
    >
      <ChartContainer
        config={SPEED_LOSS_CHART_CONFIG}
        className="aspect-auto h-full w-full"
        role="img"
        aria-label={props.ariaLabel}
      >
        <LineChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
          <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
          <ChartTooltip
            allowEscapeViewBox={{ x: true, y: true }}
            offset={14}
            wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
            cursor={{ stroke: 'var(--cf-line-overlay-strong)', strokeDasharray: '2 3' }}
            content={tooltipContent()}
          />
          <Line
            dataKey="generationSpeedLossPercent"
            type="monotone"
            stroke="var(--color-generationSpeedLossPercent)"
            strokeWidth={1.75}
            dot={false}
            activeDot={{ r: 2.5, strokeWidth: 0 }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="throughputSpeedLossPercent"
            type="monotone"
            stroke="var(--color-throughputSpeedLossPercent)"
            strokeOpacity={0.65}
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 2.5, strokeWidth: 0 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </MiniChartFrame>
  )
}

function LoadingOr(props: LoadingOrProps) {
  if (props.loading) return <MiniPlaceholder height={props.height} label="正在读取..." />
  if (props.failed) return <MiniPlaceholder height={props.height} label="加载失败" />
  return <>{props.children}</>
}

const SPEED_ARIA_LABEL = '近 7 天目标网关速度损失：生成速度损失与吞吐速度损失，正值表示速度下降'

export function OverviewMonitorCard(props: OverviewMonitorCardProps) {
  const { monitor, protocol, trend } = props
  const endpoint = monitor.experimentSpecification.gatewayEndpoint
  const points = trend?.buckets ?? []
  return (
    <SurfaceCard
      bare
      className="group min-w-0 transition-[border-color,box-shadow] duration-(--motion-fast) hover:border-(--cf-line-strong) hover:shadow-[0_2px_7px_rgb(0_0_0/0.07)]"
    >
      <RouterNavigationLink
        to={`/monitors/${encodeURIComponent(monitor.id)}`}
        aria-label={`查看实时监控：${monitor.name}`}
        className="flex min-w-0 items-center gap-2 px-3 py-2 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) bg-(--cf-surface-recessed) text-muted-foreground"
          aria-hidden="true"
        >
          <RadioTowerIcon className="size-3" />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-ui-sm font-semibold text-foreground" title={monitor.name}>
          {monitor.name}
        </h3>
        <span className="shrink-0 text-ui-2xs text-muted-foreground">近 7 天</span>
      </RouterNavigationLink>

      <div className="border-t border-(--cf-line) px-3 pb-2 pt-2">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="text-ui-2xs text-muted-foreground">可用性</span>
          <span className="truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {availabilityValue(trend)}
          </span>
        </div>
        <LoadingOr loading={props.loading} failed={props.failed} height={50}>
          <AvailabilitySpark points={points} height={50} className="mt-1" />
        </LoadingOr>
      </div>

      <div className="border-t border-(--cf-line)">
        <div className="grid min-w-0 grid-cols-[92px_minmax(0,1fr)] items-center gap-2 px-3 py-1.5">
          <div className="min-w-0">
            <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
            <div className="truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
              {latencyValue(trend)}
            </div>
          </div>
          <div className="min-w-0">
            <LoadingOr loading={props.loading} failed={props.failed} height={30}>
              <LatencyLossSpark points={points} height={30} />
            </LoadingOr>
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-[92px_minmax(0,1fr)] items-center gap-2 border-t border-(--cf-line) px-3 py-1.5">
          <div className="min-w-0">
            <div className="text-ui-2xs text-muted-foreground">速度损失</div>
            <div className="truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
              {speedValue(trend)}
            </div>
          </div>
          <div className="min-w-0">
            <LoadingOr loading={props.loading} failed={props.failed} height={30}>
              <SpeedLossSpark
                points={points}
                height={30}
                ariaLabel={SPEED_ARIA_LABEL}
              />
            </LoadingOr>
          </div>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-1.5 border-t border-(--cf-line) px-3 py-1.5 text-ui-2xs text-muted-foreground">
        <span className="min-w-0 truncate" title={endpoint.gatewayName}>{endpoint.gatewayName}</span>
        <span aria-hidden="true">·</span>
        {protocol === null ? (
          <span className="shrink-0" title={endpoint.protocol}>{endpoint.protocol}</span>
        ) : (
          <span className="shrink-0" title={protocol.title}>
            <ProtocolLogo iconKey={protocol.iconKey} className="size-3.5" />
          </span>
        )}
        <span aria-hidden="true">·</span>
        <span className="shrink-0">每 {formatDuration(monitor.intervalMilliseconds)}</span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate" title={monitor.lastSampleTime ?? '尚未采样'}>
          {formatRelativeTime(monitor.lastSampleTime)}
        </span>
      </div>
    </SurfaceCard>
  )
}
