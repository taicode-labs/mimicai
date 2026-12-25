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
import {
  AVAILABILITY_CHART_COLORS,
  availabilityLevelOf,
  availabilityRateOf,
  type AvailabilityChartColors,
} from '@root/base/monitor-availability'
import { SPEED_LOSS_CHART_CONFIG } from '@root/base/measurement-chart-config'
import { MetricTooltip } from '@root/base/metric-tooltip'
import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  gatewayAvailabilityExplanation,
  gatewayDurationLossLabel,
  gatewayDurationLossExplanation,
  gatewayLatencyLossExplanation,
  formatSignedMilliseconds,
  formatSignedRatio,
  generationSpeedLossExplanation,
  throughputSpeedLossExplanation,
} from '@root/measurement'

import {
  formatRelativeTime,
  formatTrendTime,
  type OverviewMonitorTrend,
} from './monitor-overview-data'

import type {
  DatasetProtocol,
  MonitorView,
} from '@root/services/mimicai'
import { LocaleLink, translate } from '@root/locale'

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

export type { AvailabilityChartColors }

export interface AvailabilitySparkProps extends SparkProps {
  readonly colors?: AvailabilityChartColors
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
    get label() { return translate("延迟损失") },
    color: 'var(--chart-cat-1)',
    unit: 'ms',
    fractionDigits: 2,
  },
  gatewayDurationMilliseconds: {
    get label() { return gatewayDurationLossLabel() },
    color: 'var(--chart-cat-5)',
    unit: 'ms',
    fractionDigits: 2,
  },
} as const satisfies ChartConfig

const AVAILABILITY_MINI_CONFIG = {
  availabilityPercent: {
    get label() { return translate("目标网关可用性") },
    color: 'var(--success)',
    unit: '%',
    fractionDigits: 1,
  },
} as const satisfies ChartConfig

const ZERO_INCLUSIVE_DOMAIN: [((minimum: number) => number), ((maximum: number) => number)] = [
  (minimum: number) => Math.min(0, minimum),
  (maximum: number) => Math.max(0, maximum),
]

function latencyValue(trend: OverviewMonitorTrend | null): string {
  return formatSignedMilliseconds(trend?.latencyAverageMilliseconds ?? null)
}

function durationValue(trend: OverviewMonitorTrend | null): string {
  return formatSignedMilliseconds(trend?.durationAverageMilliseconds ?? null)
}

function availabilityValue(trend: OverviewMonitorTrend | null): string {
  if (trend === null) return '—'
  const rate = availabilityRateOf({
    total: trend.availabilityTotal,
    success: trend.availabilitySuccess,
    failed: trend.availabilityTotal - trend.availabilitySuccess,
    successRate: trend.availabilityRate,
  })
  return rate === null ? translate("无数据") : formatPercent(rate)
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

function MiniLinePlaceholder(props: MiniPlaceholderProps) {
  return (
    <div
      className="flex w-full items-center justify-center text-ui-2xs text-muted-foreground"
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

export function AvailabilitySpark(props: AvailabilitySparkProps) {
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
    return <MiniPlaceholder height={props.height} label={translate("暂无可用性曲线")} />
  }
  const colors = props.colors ?? AVAILABILITY_CHART_COLORS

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
        aria-label={translate("近 7 天目标网关可用性柱状趋势，绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下")}
      >
        <BarChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
          <XAxis dataKey="startTime" hide />
          <YAxis hide domain={availabilityDomain(props.points)} />
          <ChartTooltip
            allowEscapeViewBox={{ x: false, y: false }}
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
                fill={colors[point.level]}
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
  if (
    !hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    && !hasSeriesValues(data, 'gatewayDurationMilliseconds')
  ) {
    return <MiniLinePlaceholder height={props.height} label={translate("暂无延迟和耗时曲线")} />
  }

  return (
    <ChartContainer
      config={LATENCY_MINI_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label={translate("近 7 天目标网关延迟损失与耗时损失曲线趋势，正值表示增加耗时")}
    >
      <LineChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: false, y: false }}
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
        <Line
          dataKey="gatewayDurationMilliseconds"
          type="monotone"
          stroke="var(--color-gatewayDurationMilliseconds)"
          strokeWidth={1.55}
          dot={false}
          activeDot={{ r: 2.5, strokeWidth: 0 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function SpeedLossSpark(props: SpeedSparkProps) {
  const data = [...props.points]
  const hasGeneration = hasSeriesValues(data, 'generationSpeedLossPercent')
  const hasThroughput = hasSeriesValues(data, 'throughputSpeedLossPercent')
  if (!hasGeneration && !hasThroughput) {
    return <MiniLinePlaceholder height={props.height} label={translate("暂无速度损失曲线")} />
  }

  return (
    <ChartContainer
      config={SPEED_LOSS_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label={props.ariaLabel}
    >
      <LineChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: false, y: false }}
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
  )
}

function LoadingOr(props: LoadingOrProps) {
  if (props.loading) return <MiniPlaceholder height={props.height} label={translate("正在读取...")} />
  if (props.failed) return <MiniPlaceholder height={props.height} label={translate("加载失败")} />
  return <>{props.children}</>
}

function speedAriaLabel(): string {
  return translate("近 7 天目标网关速度损失：生成速度损失与吞吐速度损失，正值表示速度下降")
}

export function OverviewMonitorCard(props: OverviewMonitorCardProps) {
  const { monitor, protocol, trend } = props
  const endpoint = monitor.testSpecification.gatewayEndpoint
  const points = trend?.buckets ?? []
  return (
    <SurfaceCard
      bare
      className="group z-0 min-w-0 overflow-visible transition-[border-color,box-shadow] duration-(--motion-fast) hover:z-30 hover:border-(--cf-line-strong) hover:shadow-[0_2px_7px_rgb(0_0_0/0.07)] focus-within:z-30"
    >
      <LocaleLink
        to={`/monitors/${encodeURIComponent(monitor.id)}`}
        aria-label={translate("查看实时监控：{value0}", { value0: (monitor.name) })}
        className="flex min-w-0 items-center gap-2 rounded-t-(--radius-ui-lg) px-3 py-2 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
        <span className="shrink-0 text-ui-2xs text-muted-foreground">{translate("近 7 天")}</span>
      </LocaleLink>

      <div className="border-t border-(--cf-line) px-3 pb-2 pt-2">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <MetricTooltip
            title={translate("目标网关可用性")}
            description={gatewayAvailabilityExplanation()}
            color="var(--success)"
          >
            <span
              tabIndex={0}
              className="cursor-help rounded-(--radius-ui-2xs) text-ui-2xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {translate("可用性")}
            </span>
          </MetricTooltip>
          <MetricTooltip
            title={translate("目标网关可用性")}
            description={gatewayAvailabilityExplanation()}
            color="var(--success)"
          >
            <span
              tabIndex={0}
              className="cursor-help truncate rounded-(--radius-ui-2xs) font-mono text-ui-md font-semibold text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {availabilityValue(trend)}
            </span>
          </MetricTooltip>
        </div>
        <LoadingOr loading={props.loading} failed={props.failed} height={40}>
          <AvailabilitySpark points={points} height={40} className="mt-1" />
        </LoadingOr>
      </div>

      <div className="border-t border-(--cf-line)">
        <div className="grid min-w-0 grid-cols-[78px_88px_minmax(0,1fr)] items-center gap-2 px-3 py-1.5">
          <MetricTooltip
            title={translate("延迟 / 耗时")}
            description={`${gatewayLatencyLossExplanation(endpoint.gatewayName)} ${gatewayDurationLossExplanation(endpoint.gatewayName)}`}
            direction={{
              positive: translate("网关增加首内容延迟或完成耗时"),
              negative: translate("快于同批模拟基准"),
            }}
            color="var(--chart-cat-1)"
          >
            <span
              tabIndex={0}
              className="min-w-0 cursor-help truncate rounded-(--radius-ui-2xs) text-ui-2xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {translate("延迟 / 耗时")}
            </span>
          </MetricTooltip>
          <MetricTooltip
            title={translate("延迟 / 耗时")}
            description={`${gatewayLatencyLossExplanation(endpoint.gatewayName)} ${gatewayDurationLossExplanation(endpoint.gatewayName)}`}
            direction={{
              positive: translate("网关增加首内容延迟或完成耗时"),
              negative: translate("快于同批模拟基准"),
            }}
          >
            <div className="min-w-0" tabIndex={0}>
              <div className="truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {latencyValue(trend)}
              </div>
              <div className="flex min-w-0 items-baseline gap-1">
                <span className="truncate font-mono text-ui-2xs text-muted-foreground tabular-nums">
                  {durationValue(trend)}
                </span>
                <span className="shrink-0 text-ui-2xs text-muted-foreground">
                  {translate("耗时")}
                </span>
              </div>
            </div>
          </MetricTooltip>
          <div className="min-w-0">
            <LoadingOr loading={props.loading} failed={props.failed} height={22}>
              <LatencyLossSpark points={points} height={22} />
            </LoadingOr>
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-[78px_88px_minmax(0,1fr)] items-center gap-2 border-t border-(--cf-line) px-3 py-1.5">
          <MetricTooltip
            title={translate("生成 / 吞吐")}
            description={`${generationSpeedLossExplanation()} ${throughputSpeedLossExplanation()}`}
            direction={{
              positive: translate("生成或吞吐速度变慢"),
              negative: translate("生成或吞吐速度变快"),
            }}
            color="var(--chart-cat-1)"
          >
            <span
              tabIndex={0}
              className="min-w-0 cursor-help truncate rounded-(--radius-ui-2xs) text-ui-2xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {translate("生成 / 吞吐")}
            </span>
          </MetricTooltip>
          <MetricTooltip
            title={translate("生成 / 吞吐")}
            description={`${generationSpeedLossExplanation()} ${throughputSpeedLossExplanation()}`}
            direction={{
              positive: translate("生成或吞吐速度变慢"),
              negative: translate("生成或吞吐速度变快"),
            }}
          >
            <div className="min-w-0" tabIndex={0}>
              <div className="truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {formatSignedRatio(trend?.generationSpeedLossAverage ?? null)}
              </div>
              <div className="flex min-w-0 items-baseline gap-1">
                <span className="truncate font-mono text-ui-2xs text-muted-foreground tabular-nums">
                  {formatSignedRatio(trend?.throughputSpeedLossAverage ?? null)}
                </span>
                <span className="shrink-0 text-ui-2xs text-muted-foreground">
                  {translate("吞吐")}
                </span>
              </div>
            </div>
          </MetricTooltip>
          <div className="min-w-0">
            <LoadingOr loading={props.loading} failed={props.failed} height={22}>
              <SpeedLossSpark
                points={points}
                height={22}
                ariaLabel={speedAriaLabel()}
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
        <span className="shrink-0">{translate("每")}{' '}{formatDuration(monitor.intervalMilliseconds)}</span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate" title={monitor.lastSampleTime ?? translate("尚未采样")}>
          {formatRelativeTime(monitor.lastSampleTime)}
        </span>
      </div>
    </SurfaceCard>
  )
}
