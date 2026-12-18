import type { ReactNode } from 'react'
import { RadioTowerIcon } from 'lucide-react'
import {
  Bar,
  BarChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import {
  StatusText,
  SurfaceCard,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'
import { formatDuration } from '@taicode/common-base/format'

import { hasSeriesValues } from '@root/base/chart-series'
import { SPEED_LOSS_CHART_CONFIG } from '@root/base/measurement-chart-config'
import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
} from '@root/measurement'

import {
  formatRelativeTime,
  formatTrendTime,
  type GatewayMonitorGroup,
  type OverviewMonitorTrend,
} from './monitor-overview-data'

type TrendBucket = OverviewMonitorTrend['buckets'][number]

export interface OverviewMonitorCardProps {
  readonly group: GatewayMonitorGroup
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

interface ProtocolStripProps {
  readonly group: GatewayMonitorGroup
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

const LATENCY_MINI_CONFIG = {
  gatewayLatencyMilliseconds: {
    label: '目标网关延迟损失',
    color: 'var(--chart-cat-1)',
    unit: 'ms',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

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

function monitorTitle(group: GatewayMonitorGroup): string {
  return group.monitorCount > 1
    ? `${group.primary.name} 等 ${group.monitorCount} 个`
    : group.primary.name
}

function ProtocolStrip(props: ProtocolStripProps) {
  if (props.group.protocols.length === 0) return null
  return (
    <span className="flex shrink-0 items-center gap-1">
      {props.group.protocols.slice(0, 4).map((protocol) => (
        <ProtocolLogo
          key={protocol.id}
          iconKey={protocol.iconKey}
          className="size-3.5"
        />
      ))}
      {props.group.protocols.length > 4 ? (
        <span className="text-ui-2xs text-muted-foreground">
          +{props.group.protocols.length - 4}
        </span>
      ) : null}
    </span>
  )
}

function MiniPlaceholder(props: MiniPlaceholderProps) {
  return (
    <div
      className="flex items-center justify-center text-ui-2xs text-muted-foreground"
      style={{ height: props.height }}
    >
      {props.label}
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

function LatencyLossSpark(props: SparkProps) {
  const data = [...props.points]
  if (!hasSeriesValues(data, 'gatewayLatencyMilliseconds')) {
    return <MiniPlaceholder height={props.height} label="暂无延迟曲线" />
  }

  return (
    <ChartContainer
      config={LATENCY_MINI_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关延迟损失柱状趋势，正值表示增加延迟"
    >
      <BarChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={14}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ fill: 'var(--cf-surface-hover)' }}
          content={tooltipContent()}
        />
        <Bar
          dataKey="gatewayLatencyMilliseconds"
          fill="var(--color-gatewayLatencyMilliseconds)"
          fillOpacity={0.85}
          radius={[2, 2, 0, 0]}
          maxBarSize={14}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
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
    <ChartContainer
      config={SPEED_LOSS_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label={props.ariaLabel}
    >
      <BarChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={14}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ fill: 'var(--cf-surface-hover)' }}
          content={tooltipContent()}
        />
        <Bar
          dataKey="generationSpeedLossPercent"
          fill="var(--color-generationSpeedLossPercent)"
          fillOpacity={0.85}
          radius={[2, 2, 0, 0]}
          maxBarSize={12}
          isAnimationActive={false}
        />
        <Bar
          dataKey="throughputSpeedLossPercent"
          fill="var(--color-throughputSpeedLossPercent)"
          fillOpacity={0.55}
          radius={[2, 2, 0, 0]}
          maxBarSize={12}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}

function LoadingOr(props: LoadingOrProps) {
  if (props.loading) return <MiniPlaceholder height={props.height} label="正在读取..." />
  if (props.failed) return <MiniPlaceholder height={props.height} label="加载失败" />
  return <>{props.children}</>
}

const SPEED_ARIA_LABEL = '近 7 天目标网关速度损失：生成速度损失与吞吐速度损失，正值表示速度下降'

export function OverviewMonitorCard(props: OverviewMonitorCardProps) {
  const { group, trend } = props
  const points = trend?.buckets ?? []
  return (
    <SurfaceCard
      bare
      className="group min-w-0 transition-[border-color,box-shadow] duration-(--motion-fast) hover:border-(--cf-line-strong) hover:shadow-[0_2px_7px_rgb(0_0_0/0.07)]"
    >
      <RouterNavigationLink
        to={`/monitors/${encodeURIComponent(group.primary.id)}`}
        aria-label={`查看 ${group.gatewayName} 的监控详情`}
        className="flex min-w-0 items-center gap-2 px-3 py-2 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) bg-(--cf-surface-recessed) text-muted-foreground"
          aria-hidden="true"
        >
          <RadioTowerIcon className="size-3" />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-ui-sm font-semibold text-foreground" title={monitorTitle(group)}>
          {monitorTitle(group)}
        </h3>
        <StatusText tone={group.state.tone} size="xs">
          {group.state.label}
        </StatusText>
      </RouterNavigationLink>

      <div className="grid min-w-0 grid-cols-2 gap-3 border-t border-(--cf-line) px-3 pb-2 pt-2">
        <div className="min-w-0">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {latencyValue(trend)}
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={44}>
            <LatencyLossSpark points={points} height={44} className="mt-1" />
          </LoadingOr>
        </div>
        <div className="min-w-0 border-l border-(--cf-line) pl-3">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {speedValue(trend)}
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={44}>
            <SpeedLossSpark
              points={points}
              height={44}
              className="mt-1"
              ariaLabel={SPEED_ARIA_LABEL}
            />
          </LoadingOr>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-1.5 border-t border-(--cf-line) px-3 py-1.5 text-ui-2xs text-muted-foreground">
        <span className="min-w-0 truncate">{group.gatewayName}</span>
        <span aria-hidden="true">·</span>
        <ProtocolStrip group={group} />
        <span aria-hidden="true">·</span>
        <span className="shrink-0">每 {formatDuration(group.primary.intervalMilliseconds)}</span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate">{formatRelativeTime(group.lastSampleTime)}</span>
      </div>
    </SurfaceCard>
  )
}
