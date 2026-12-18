import { useId, type ReactElement, type ReactNode } from 'react'
import {
  ChevronRightIcon,
  RadioTowerIcon,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import {
  StatusText,
  SurfaceCard,
  type StatusTone,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'
import { formatDuration } from '@taicode/common-base/format'

import {
  hasSeriesValues,
  pointDotForSeries,
} from '@root/base/chart-series'
import {
  SPEED_LOSS_CHART_CONFIG,
} from '@root/base/measurement-chart-config'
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

export type TrendBucket = OverviewMonitorTrend['buckets'][number]
type SparkKind = 'line' | 'area' | 'bars'

export interface MonitorCardProps {
  readonly group: GatewayMonitorGroup
  readonly trend: OverviewMonitorTrend | null
  readonly loading: boolean
  readonly failed: boolean
}

interface SparkProps {
  readonly points: readonly TrendBucket[]
  readonly kind: SparkKind
  readonly height: number
  readonly className?: string
}

interface SpeedSparkProps extends SparkProps {
  readonly ariaLabel: string
}

interface StatusDotProps {
  readonly tone: StatusTone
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
    label: '网关延迟损失',
    color: 'var(--chart-cat-1)',
    unit: 'ms',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

const TONE_DOT_COLOR: Readonly<Record<StatusTone, string>> = {
  success: 'var(--cf-success)',
  warning: 'var(--cf-warning)',
  danger: 'var(--cf-danger)',
  info: 'var(--cf-info)',
  neutral: 'var(--cf-ink-muted)',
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

function monitorTitle(group: GatewayMonitorGroup): string {
  return group.monitorCount > 1
    ? `${group.primary.name} 等 ${group.monitorCount} 个`
    : group.primary.name
}

function statusDotStyle(tone: StatusTone): { backgroundColor: string } {
  return { backgroundColor: TONE_DOT_COLOR[tone] }
}

function StatusDot(props: StatusDotProps) {
  return (
    <span
      className="size-1.5 shrink-0 rounded-full"
      style={statusDotStyle(props.tone)}
      aria-hidden="true"
    />
  )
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

function LatencySpark(props: SparkProps) {
  const gradientId = useId().replace(/:/g, '')
  const data = [...props.points]
  if (!hasSeriesValues(data, 'gatewayLatencyMilliseconds')) {
    return <MiniPlaceholder height={props.height} label="暂无延迟曲线" />
  }

  if (props.kind === 'bars') {
    return (
      <ChartContainer
        config={LATENCY_MINI_CONFIG}
        className={`aspect-auto w-full ${props.className ?? ''}`}
        style={{ height: props.height }}
        role="img"
        aria-label="近 7 天网关延迟损失柱状趋势，正值表示增加延迟"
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

  if (props.kind === 'area') {
    return (
      <ChartContainer
        config={LATENCY_MINI_CONFIG}
        className={`aspect-auto w-full ${props.className ?? ''}`}
        style={{ height: props.height }}
        role="img"
        aria-label="近 7 天网关延迟损失面积趋势，正值表示增加延迟"
      >
        <AreaChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-gatewayLatencyMilliseconds)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--color-gatewayLatencyMilliseconds)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
          <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeDasharray="3 4" strokeOpacity={0.65} />
          <ChartTooltip
            allowEscapeViewBox={{ x: true, y: true }}
            offset={14}
            wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
            cursor={{ stroke: 'var(--cf-line-strong)', strokeDasharray: '3 3' }}
            content={tooltipContent()}
          />
          <Area
            type="monotone"
            dataKey="gatewayLatencyMilliseconds"
            stroke="var(--color-gatewayLatencyMilliseconds)"
            strokeWidth={1.7}
            fill={`url(#${gradientId})`}
            connectNulls={false}
            activeDot={{ r: 3, strokeWidth: 0 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    )
  }

  return (
    <ChartContainer
      config={LATENCY_MINI_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天网关延迟损失，正值表示增加延迟"
    >
      <LineChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeDasharray="3 4" strokeOpacity={0.65} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={14}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ stroke: 'var(--cf-line-strong)', strokeDasharray: '3 3' }}
          content={tooltipContent()}
        />
        <Line
          type="monotone"
          dataKey="gatewayLatencyMilliseconds"
          stroke="var(--color-gatewayLatencyMilliseconds)"
          strokeWidth={1.7}
          dot={pointDotForSeries(
            data,
            'gatewayLatencyMilliseconds',
            'var(--color-gatewayLatencyMilliseconds)',
          )}
          connectNulls={false}
          activeDot={{ r: 3, strokeWidth: 0 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function SpeedSpark(props: SpeedSparkProps) {
  const gradientId = useId().replace(/:/g, '')
  const data = [...props.points]
  const hasGeneration = hasSeriesValues(data, 'generationSpeedLossPercent')
  const hasThroughput = hasSeriesValues(data, 'throughputSpeedLossPercent')
  if (!hasGeneration && !hasThroughput) {
    return <MiniPlaceholder height={props.height} label="暂无速度曲线" />
  }

  if (props.kind === 'bars') {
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

  if (props.kind === 'area') {
    return (
      <ChartContainer
        config={SPEED_LOSS_CHART_CONFIG}
        className={`aspect-auto w-full ${props.className ?? ''}`}
        style={{ height: props.height }}
        role="img"
        aria-label={props.ariaLabel}
      >
        <AreaChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-generationSpeedLossPercent)" stopOpacity={0.26} />
              <stop offset="100%" stopColor="var(--color-generationSpeedLossPercent)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
          <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeDasharray="3 4" strokeOpacity={0.65} />
          <ChartTooltip
            allowEscapeViewBox={{ x: true, y: true }}
            offset={14}
            wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
            cursor={{ stroke: 'var(--cf-line-strong)', strokeDasharray: '3 3' }}
            content={tooltipContent()}
          />
          <Area
            type="monotone"
            dataKey="generationSpeedLossPercent"
            stroke="var(--color-generationSpeedLossPercent)"
            strokeWidth={1.7}
            fill={`url(#${gradientId})`}
            connectNulls={false}
            activeDot={{ r: 3, strokeWidth: 0 }}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="throughputSpeedLossPercent"
            stroke="var(--color-throughputSpeedLossPercent)"
            strokeWidth={1.4}
            strokeDasharray="4 3"
            fill="transparent"
            connectNulls={false}
            activeDot={{ r: 3, strokeWidth: 0 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    )
  }

  return (
    <ChartContainer
      config={SPEED_LOSS_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label={props.ariaLabel}
    >
      <LineChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeDasharray="3 4" strokeOpacity={0.65} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={14}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ stroke: 'var(--cf-line-strong)', strokeDasharray: '3 3' }}
          content={tooltipContent()}
        />
        <Line
          type="monotone"
          dataKey="generationSpeedLossPercent"
          stroke="var(--color-generationSpeedLossPercent)"
          strokeWidth={1.7}
          dot={pointDotForSeries(
            data,
            'generationSpeedLossPercent',
            'var(--color-generationSpeedLossPercent)',
          )}
          connectNulls={false}
          activeDot={{ r: 3, strokeWidth: 0 }}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="throughputSpeedLossPercent"
          stroke="var(--color-throughputSpeedLossPercent)"
          strokeWidth={1.4}
          strokeDasharray="4 3"
          dot={pointDotForSeries(
            data,
            'throughputSpeedLossPercent',
            'var(--color-throughputSpeedLossPercent)',
          )}
          connectNulls={false}
          activeDot={{ r: 3, strokeWidth: 0 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function LoadingOr(props: LoadingOrProps) {
  if (props.loading) return <MiniPlaceholder height={props.height} label="正在读取..." />
  if (props.failed) return <MiniPlaceholder height={props.height} label="加载失败" />
  return <>{props.children}</>
}

const SPEED_ARIA_LABEL = '近 7 天网关速度损失：生成速度损失与吞吐速度损失，正值表示速度下降'

/* ----------------------------------------------------------------------------
 * 01 双列指标卡 —— 数值在上、曲线在下，两个指标等宽
 * ------------------------------------------------------------------------- */
function TwinSparkCard(props: MonitorCardProps) {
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
        className="flex min-w-0 items-center gap-2.5 px-3 pb-2.5 pt-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-primary/15 bg-primary/10 text-primary"
          aria-hidden="true"
        >
          <RadioTowerIcon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="min-w-0 truncate text-ui-sm font-semibold text-foreground" title={monitorTitle(group)}>
              {monitorTitle(group)}
            </h3>
            <StatusDot tone={group.state.tone} />
            <span className="shrink-0 text-ui-2xs text-muted-foreground">{group.state.label}</span>
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-ui-2xs text-muted-foreground">
            <span className="min-w-0 truncate">{group.gatewayName}</span>
            <span aria-hidden="true">·</span>
            <ProtocolStrip group={group} />
            <span aria-hidden="true">·</span>
            <span className="truncate">{formatRelativeTime(group.lastSampleTime)}</span>
          </div>
        </div>
        <ChevronRightIcon className="size-3.5 text-(--cf-neutral-400) transition-colors group-hover:text-foreground" aria-hidden="true" />
      </RouterNavigationLink>

      <div className="grid min-w-0 grid-cols-2 divide-x divide-(--cf-line) border-t border-(--cf-line)">
        <div className="min-w-0 px-3 pb-2.5 pt-2">
          <div className="flex items-baseline justify-between gap-1.5">
            <span className="text-ui-2xs text-muted-foreground">延迟损失</span>
            <span className="truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
              {latencyValue(trend)}
            </span>
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={46}>
            <LatencySpark points={points} kind="line" height={46} className="mt-1" />
          </LoadingOr>
        </div>
        <div className="min-w-0 px-3 pb-2.5 pt-2">
          <div className="flex items-baseline justify-between gap-1.5">
            <span className="text-ui-2xs text-muted-foreground">速度损失</span>
            <span className="truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
              {speedValue(trend)}
            </span>
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={46}>
            <SpeedSpark
              points={points}
              kind="line"
              height={46}
              className="mt-1"
              ariaLabel={SPEED_ARIA_LABEL}
            />
          </LoadingOr>
        </div>
      </div>
    </SurfaceCard>
  )
}

/* ----------------------------------------------------------------------------
 * 04 内嵌指标盒 —— 卡片内两个浅底小盒，指标分区清晰
 * ------------------------------------------------------------------------- */
function InsetBoxesCard(props: MonitorCardProps) {
  const { group, trend } = props
  const points = trend?.buckets ?? []
  return (
    <SurfaceCard
      bare
      className="group min-w-0 p-2.5 transition-[border-color,box-shadow] duration-(--motion-fast) hover:border-(--cf-line-strong) hover:shadow-[0_2px_7px_rgb(0_0_0/0.07)]"
    >
      <RouterNavigationLink
        to={`/monitors/${encodeURIComponent(group.primary.id)}`}
        aria-label={`查看 ${group.gatewayName} 的监控详情`}
        className="flex min-w-0 items-center gap-2 rounded-(--radius-ui-sm) px-1 pb-2 pt-0.5 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="min-w-0 truncate text-ui-sm font-semibold text-foreground" title={monitorTitle(group)}>
              {monitorTitle(group)}
            </h3>
            <StatusDot tone={group.state.tone} />
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-ui-2xs text-muted-foreground">
            <span className="min-w-0 truncate">{group.gatewayName}</span>
            <span aria-hidden="true">·</span>
            <ProtocolStrip group={group} />
            <span aria-hidden="true">·</span>
            <span className="truncate">{formatRelativeTime(group.lastSampleTime)}</span>
          </div>
        </div>
        <ChevronRightIcon className="size-3.5 text-(--cf-neutral-400) transition-colors group-hover:text-foreground" aria-hidden="true" />
      </RouterNavigationLink>

      <div className="grid min-w-0 grid-cols-2 gap-2">
        <div className="min-w-0 rounded-(--radius-ui-sm) border border-(--cf-line) bg-(--cf-surface-recessed) px-2.5 pb-1.5 pt-2">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {latencyValue(trend)}
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={40}>
            <LatencySpark points={points} kind="area" height={40} className="mt-1" />
          </LoadingOr>
        </div>
        <div className="min-w-0 rounded-(--radius-ui-sm) border border-(--cf-line) bg-(--cf-surface-recessed) px-2.5 pb-1.5 pt-2">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {speedValue(trend)}
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={40}>
            <SpeedSpark
              points={points}
              kind="line"
              height={40}
              className="mt-1"
              ariaLabel={SPEED_ARIA_LABEL}
            />
          </LoadingOr>
        </div>
      </div>
    </SurfaceCard>
  )
}

/* ----------------------------------------------------------------------------
 * 10 柱状脉冲卡 —— 7 天柱状脉冲，按天对比更直观（当前使用）
 * ------------------------------------------------------------------------- */
export function BarPulseCard(props: MonitorCardProps) {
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
            <LatencySpark points={points} kind="bars" height={44} className="mt-1" />
          </LoadingOr>
        </div>
        <div className="min-w-0 border-l border-(--cf-line) pl-3">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-md font-semibold text-foreground tabular-nums">
            {speedValue(trend)}
          </div>
          <LoadingOr loading={props.loading} failed={props.failed} height={44}>
            <SpeedSpark
              points={points}
              kind="bars"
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

interface MonitorCardDesignDefinition {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly note: string
  readonly current: boolean
  readonly render: (props: MonitorCardProps) => ReactElement
}

export const MONITOR_CARD_DESIGNS: readonly MonitorCardDesignDefinition[] = [
  {
    id: 'twin-spark',
    code: '01',
    name: '双列指标卡',
    note: '数值在上、曲线在下，两个指标等宽，信息最均衡',
    current: false,
    render: (props) => <TwinSparkCard {...props} />,
  },
  {
    id: 'inset-boxes',
    code: '04',
    name: '内嵌指标盒',
    note: '卡片内两个浅底小盒，指标分区清晰、层次明显',
    current: false,
    render: (props) => <InsetBoxesCard {...props} />,
  },
  {
    id: 'bar-pulse',
    code: '10',
    name: '柱状脉冲卡',
    note: '用 7 天柱状脉冲替代折线，按天对比更直观',
    current: true,
    render: (props) => <BarPulseCard {...props} />,
  },
]

interface MonitorCardDesignGalleryProps {
  readonly group: GatewayMonitorGroup
  readonly trend: OverviewMonitorTrend | null
  readonly loading: boolean
  readonly failed: boolean
}

export function MonitorCardDesignGallery(props: MonitorCardDesignGalleryProps) {
  return (
    <div className="grid min-w-0 gap-x-5 gap-y-6 min-[1040px]:grid-cols-2">
      {MONITOR_CARD_DESIGNS.map((design) => (
        <article key={design.id} className="min-w-0 max-w-[440px]">
          <div className="mb-2 flex min-w-0 items-baseline gap-2">
            <span className="inline-flex h-5 shrink-0 items-center rounded-(--radius-ui-2xs) bg-(--cf-surface-recessed) px-1.5 font-mono text-ui-2xs font-semibold text-foreground">
              {design.code}
            </span>
            <h3 className="min-w-0 shrink-0 text-ui-sm font-semibold text-foreground">
              {design.name}
            </h3>
            {design.current ? (
              <span className="inline-flex h-4 shrink-0 items-center rounded-(--radius-ui-2xs) bg-primary/10 px-1.5 text-ui-2xs font-medium text-primary">
                当前使用
              </span>
            ) : null}
            <p className="min-w-0 truncate text-ui-2xs text-muted-foreground" title={design.note}>
              {design.note}
            </p>
          </div>
          {design.render({
            group: props.group,
            trend: props.trend,
            loading: props.loading,
            failed: props.failed,
          })}
        </article>
      ))}
    </div>
  )
}
