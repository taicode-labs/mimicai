import { useEffect, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RadioTowerIcon,
  TimerIcon,
  ZapIcon,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts'

import {
  SurfaceCard,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import {
  Button,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ToggleGroup,
  ToggleGroupItem,
  type ChartConfig,
} from '@taicode/common-web/ui'
import {
  formatDuration,
  formatPercent,
} from '@taicode/common-base/format'

import { ManageContent } from '@root/base/layout/manage/layout'
import { SPEED_LOSS_CHART_CONFIG } from '@root/base/measurement-chart-config'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
} from '@root/measurement'
import { useServices } from '@root/services/core'
import { useServiceState } from '@taicode/common-web/core'

import {
  availabilityLevelOf,
  availabilityRateOf,
  formatRelativeTime,
  formatTrendTime,
  trendFromMonitor,
  type AvailabilityLevel,
  type OverviewMonitorTrend,
  type OverviewTrendBucket,
} from '@root/pages/overview/widgets/monitor-overview-data'

import type { MonitorView } from '@root/services/mimicai'

type FocusMetric = 'availability' | 'latency' | 'speed'

interface PreviewSample {
  readonly id: string
  readonly monitor: MonitorView
  readonly trend: OverviewMonitorTrend
}

interface SparkProps {
  readonly points: readonly OverviewTrendBucket[]
  readonly height: number
  readonly showThresholds?: boolean
  readonly showZones?: boolean
  readonly className?: string
}

interface ChartEmptyBlockProps {
  readonly height: number
  readonly label: string
}

interface MetricReadoutProps {
  readonly label: string
  readonly value: string
  readonly hint?: string
  readonly icon?: ReactNode
}

interface PreviewCardShellProps {
  readonly monitor: MonitorView
  readonly children: ReactNode
}

interface SharedAxisProps {
  readonly points: readonly OverviewTrendBucket[]
}

interface PreviewCardBodyProps {
  readonly monitor: MonitorView
  readonly trend: OverviewMonitorTrend
}

interface PreviewRowProps {
  readonly title: string
  readonly description: string
  readonly samples: readonly PreviewSample[]
  readonly children: (sample: PreviewSample) => ReactNode
}

const AVAILABILITY_CHART_CONFIG = {
  availabilityPercent: {
    label: '可用性',
    color: 'var(--success)',
    unit: '%',
    fractionDigits: 1,
  },
} as const satisfies ChartConfig

const LATENCY_CHART_CONFIG = {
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

const AVAILABILITY_COLORS: Record<AvailabilityLevel, string> = {
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
  empty: 'var(--cf-line-overlay-strong)',
}

const AVAILABILITY_PATTERNS = {
  danger: [0.78, 0.84, 0.8, 0.86, 0.82, 0.88],
  warning: [0.92, 0.95, 0.94, 0.97, 0.93, 0.96],
  success: [0.994, 0.998, 1, 0.996, 0.997, 1],
} as const

function availabilityValue(monitor: MonitorView): string {
  const rate = availabilityRateOf(monitor.summary.availability)
  return rate === null ? '无数据' : formatPercent(rate)
}

function latencyValue(trend: OverviewMonitorTrend): string {
  return formatSignedMilliseconds(trend.latencyAverageMilliseconds)
}

function speedValue(trend: OverviewMonitorTrend): string {
  const value = trend.generationSpeedLossAverage
    ?? trend.throughputSpeedLossAverage
  return formatSignedRatio(value)
}

function formatAxisTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  })
}

function availabilityDomain(points: readonly OverviewTrendBucket[]): [number, number] {
  const values = points
    .map((point) => point.availabilityRate)
    .filter((rate): rate is number => rate !== null)
    .map((rate) => rate * 100)
  if (values.length === 0) return [0, 100]
  const minimum = Math.min(...values)
  const lower = Math.max(0, Math.min(80, Math.floor((minimum - 5) / 10) * 10))
  return [lower, 100]
}

function chartTooltip() {
  return (
    <ChartTooltipContent
      indicator="line"
      labelFormatter={(value) => formatTrendTime(String(value))}
    />
  )
}

function ChartEmptyBlock(props: ChartEmptyBlockProps) {
  return (
    <div
      className="flex items-center justify-center rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) text-ui-2xs text-muted-foreground"
      style={{ height: props.height }}
    >
      {props.label}
    </div>
  )
}

function availabilityChartData(points: readonly OverviewTrendBucket[]) {
  return points.map((point) => {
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
}

function AvailabilityChart(props: SparkProps) {
  const data = availabilityChartData(props.points)
  const hasValues = data.some((point) => point.availabilityPercent !== null)
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 32 ? '暂无趋势' : '暂无可用性趋势'}
      />
    )
  }

  return (
    <ChartContainer
      config={AVAILABILITY_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关可用性趋势，绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下"
    >
      <BarChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={availabilityDomain(props.points)} />
        {props.showZones === true ? (
          <>
            <ReferenceArea
              y1={0}
              y2={90}
              fill="var(--danger)"
              fillOpacity={0.06}
            />
            <ReferenceArea
              y1={90}
              y2={99}
              fill="var(--warning)"
              fillOpacity={0.08}
            />
            <ReferenceArea
              y1={99}
              y2={100}
              fill="var(--success)"
              fillOpacity={0.08}
            />
          </>
        ) : null}
        {props.showThresholds === true ? (
          <>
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
          </>
        ) : null}
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ fill: 'var(--cf-surface-hover)' }}
          content={chartTooltip()}
        />
        <Bar
          dataKey="availabilityPercent"
          radius={[2, 2, 0, 0]}
          maxBarSize={11}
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
  )
}

function LatencyChart(props: SparkProps) {
  const hasValues = props.points.some((point) => (
    point.gatewayLatencyMilliseconds !== null
  ))
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 32 ? '暂无趋势' : '暂无延迟趋势'}
      />
    )
  }

  return (
    <ChartContainer
      config={LATENCY_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关延迟损失趋势"
    >
      <BarChart data={[...props.points]} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ fill: 'var(--cf-surface-hover)' }}
          content={chartTooltip()}
        />
        <Bar
          dataKey="gatewayLatencyMilliseconds"
          fill="var(--color-gatewayLatencyMilliseconds)"
          fillOpacity={0.86}
          radius={[2, 2, 0, 0]}
          maxBarSize={11}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}

function SpeedChart(props: SparkProps) {
  const hasValues = props.points.some((point) => (
    point.generationSpeedLossPercent !== null
    || point.throughputSpeedLossPercent !== null
  ))
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 32 ? '暂无趋势' : '暂无速度趋势'}
      />
    )
  }

  return (
    <ChartContainer
      config={SPEED_LOSS_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关生成速度损失与吞吐速度损失趋势"
    >
      <BarChart data={[...props.points]} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ fill: 'var(--cf-surface-hover)' }}
          content={chartTooltip()}
        />
        <Bar
          dataKey="generationSpeedLossPercent"
          fill="var(--color-generationSpeedLossPercent)"
          fillOpacity={0.86}
          radius={[2, 2, 0, 0]}
          maxBarSize={10}
          isAnimationActive={false}
        />
        <Bar
          dataKey="throughputSpeedLossPercent"
          fill="var(--color-throughputSpeedLossPercent)"
          fillOpacity={0.56}
          radius={[2, 2, 0, 0]}
          maxBarSize={10}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}

function latestAvailabilityLevel(
  points: readonly OverviewTrendBucket[],
): AvailabilityLevel {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index]
    if (point === undefined || point.availabilityRate === null) continue
    return availabilityLevelOf({
      total: point.availabilityTotal,
      success: point.availabilitySuccess,
      failed: point.availabilityTotal - point.availabilitySuccess,
      successRate: point.availabilityRate,
    })
  }
  return 'empty'
}

function AvailabilityLineChart(props: SparkProps) {
  const data = availabilityChartData(props.points)
  const hasValues = data.some((point) => point.availabilityPercent !== null)
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 36 ? '暂无趋势' : '暂无可用性趋势'}
      />
    )
  }
  const stroke = AVAILABILITY_COLORS[latestAvailabilityLevel(props.points)]

  return (
    <ChartContainer
      config={AVAILABILITY_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关可用性折线趋势"
    >
      <LineChart data={data} margin={{ top: 3, right: 3, left: 3, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={availabilityDomain(props.points)} />
        {props.showZones === true ? (
          <>
            <ReferenceArea
              y1={0}
              y2={90}
              fill="var(--danger)"
              fillOpacity={0.06}
            />
            <ReferenceArea
              y1={90}
              y2={99}
              fill="var(--warning)"
              fillOpacity={0.08}
            />
            <ReferenceArea
              y1={99}
              y2={100}
              fill="var(--success)"
              fillOpacity={0.08}
            />
          </>
        ) : null}
        {props.showThresholds === true ? (
          <>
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
          </>
        ) : null}
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ stroke: 'var(--cf-line-overlay-strong)', strokeDasharray: '2 3' }}
          content={chartTooltip()}
        />
        <Line
          type="monotone"
          dataKey="availabilityPercent"
          stroke={stroke}
          strokeWidth={1.8}
          dot={false}
          activeDot={{ r: 2.5, strokeWidth: 0 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function LatencyLineChart(props: SparkProps) {
  const hasValues = props.points.some((point) => (
    point.gatewayLatencyMilliseconds !== null
  ))
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 36 ? '暂无趋势' : '暂无延迟趋势'}
      />
    )
  }

  return (
    <ChartContainer
      config={LATENCY_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关延迟损失折线趋势"
    >
      <LineChart data={[...props.points]} margin={{ top: 3, right: 3, left: 3, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ stroke: 'var(--cf-line-overlay-strong)', strokeDasharray: '2 3' }}
          content={chartTooltip()}
        />
        <Line
          type="monotone"
          dataKey="gatewayLatencyMilliseconds"
          stroke="var(--chart-cat-1)"
          strokeWidth={1.8}
          dot={false}
          activeDot={{ r: 2.5, strokeWidth: 0 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function SpeedLineChart(props: SparkProps) {
  const hasValues = props.points.some((point) => (
    point.generationSpeedLossPercent !== null
    || point.throughputSpeedLossPercent !== null
  ))
  if (!hasValues) {
    return (
      <ChartEmptyBlock
        height={props.height}
        label={props.height <= 36 ? '暂无趋势' : '暂无速度趋势'}
      />
    )
  }

  return (
    <ChartContainer
      config={SPEED_LOSS_CHART_CONFIG}
      className={`aspect-auto w-full ${props.className ?? ''}`}
      style={{ height: props.height }}
      role="img"
      aria-label="近 7 天目标网关速度损失折线趋势"
    >
      <LineChart data={[...props.points]} margin={{ top: 3, right: 3, left: 3, bottom: 2 }}>
        <XAxis dataKey="startTime" hide />
        <YAxis hide domain={ZERO_INCLUSIVE_DOMAIN} />
        <ReferenceLine y={0} stroke="var(--cf-line-strong)" strokeOpacity={0.6} />
        <ChartTooltip
          allowEscapeViewBox={{ x: true, y: true }}
          offset={12}
          wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
          cursor={{ stroke: 'var(--cf-line-overlay-strong)', strokeDasharray: '2 3' }}
          content={chartTooltip()}
        />
        <Line
          type="monotone"
          dataKey="generationSpeedLossPercent"
          stroke="var(--chart-cat-2)"
          strokeWidth={1.8}
          dot={false}
          activeDot={{ r: 2.5, strokeWidth: 0 }}
          connectNulls={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="throughputSpeedLossPercent"
          stroke="var(--chart-cat-3)"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          dot={false}
          activeDot={{ r: 2.5, strokeWidth: 0 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

function AvailabilityHeatStrip(props: SharedAxisProps) {
  const data = availabilityChartData(props.points)
  const hasValues = data.some((point) => point.availabilityPercent !== null)
  if (!hasValues) {
    return <ChartEmptyBlock height={28} label="暂无可用性趋势" />
  }

  return (
    <div
      role="img"
      aria-label="近 7 天目标网关可用性热力趋势"
      className="grid h-7 items-stretch gap-px overflow-hidden rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) p-px"
      style={{ gridTemplateColumns: `repeat(${Math.max(1, data.length)}, minmax(0, 1fr))` }}
    >
      {data.map((point) => (
        <span
          key={point.startTime}
          className="min-h-0 rounded-[1px]"
          style={{
            backgroundColor: point.availabilityPercent === null
              ? 'var(--cf-line)'
              : AVAILABILITY_COLORS[point.level],
            opacity: point.availabilityPercent === null ? 0.65 : 0.88,
          }}
          title={point.availabilityPercent === null
            ? `${formatTrendTime(point.startTime)} · 无数据`
            : `${formatTrendTime(point.startTime)} · ${point.availabilityPercent.toFixed(1)}%`}
        />
      ))}
    </div>
  )
}

function PreviewCardShell(props: PreviewCardShellProps) {
  const endpoint = props.monitor.experimentSpecification.gatewayEndpoint

  return (
    <SurfaceCard
      bare
      className="group min-w-0 transition-[border-color,box-shadow] duration-(--motion-fast) hover:border-(--cf-line-strong) hover:shadow-[0_2px_7px_rgb(0_0_0/0.07)]"
    >
      <RouterNavigationLink
        to={`/monitors/${encodeURIComponent(props.monitor.id)}`}
        aria-label={`查看实时监控：${props.monitor.name}`}
        className="flex min-w-0 items-center gap-2 px-3 py-2 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) bg-(--cf-surface-recessed) text-muted-foreground"
          aria-hidden="true"
        >
          <RadioTowerIcon className="size-3" />
        </span>
        <h3
          className="min-w-0 flex-1 truncate text-ui-sm font-semibold text-foreground"
          title={props.monitor.name}
        >
          {props.monitor.name}
        </h3>
        <span className="shrink-0 text-ui-2xs text-muted-foreground">近 7 天</span>
      </RouterNavigationLink>

      {props.children}

      <div className="flex min-w-0 items-center gap-1.5 border-t border-(--cf-line) px-3 py-1.5 text-ui-2xs text-muted-foreground">
        <span className="min-w-0 truncate" title={endpoint.gatewayName}>
          {endpoint.gatewayName}
        </span>
        <span aria-hidden="true">·</span>
        <span className="shrink-0" title={endpoint.protocol}>
          {endpoint.protocol}
        </span>
        <span aria-hidden="true">·</span>
        <span className="shrink-0">每 {formatDuration(props.monitor.intervalMilliseconds)}</span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate" title={props.monitor.lastSampleTime ?? '尚未采样'}>
          {formatRelativeTime(props.monitor.lastSampleTime)}
        </span>
      </div>
    </SurfaceCard>
  )
}

function MetricReadout(props: MetricReadoutProps) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1 text-ui-2xs text-muted-foreground">
        {props.icon}
        <span className="truncate">{props.label}</span>
      </div>
      <div className="mt-0.5 truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
        {props.value}
      </div>
      {props.hint === undefined ? null : (
        <div className="truncate text-[10px] text-muted-foreground" title={props.hint}>
          {props.hint}
        </div>
      )}
    </div>
  )
}

function SharedAxis(props: SharedAxisProps) {
  const first = props.points[0]?.startTime
  const last = props.points.at(-1)?.startTime
  return (
    <div className="flex items-center justify-between px-3 pb-1.5 pl-[104px] text-[9px] text-muted-foreground">
      <span>{first === undefined ? '暂无时间桶' : formatAxisTime(first)}</span>
      {last === undefined ? null : <span>{formatAxisTime(last)}</span>}
    </div>
  )
}

function SharedLaneCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  const lanes = [
    {
      label: '可用性',
      value: availabilityValue(props.monitor),
      chart: <AvailabilityChart points={points} height={36} />,
    },
    {
      label: '延迟损失',
      value: latencyValue(props.trend),
      chart: <LatencyChart points={points} height={36} />,
    },
    {
      label: '速度损失',
      value: speedValue(props.trend),
      chart: <SpeedChart points={points} height={36} />,
    },
  ]

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line)">
        {lanes.map((lane, index) => (
          <div
            key={lane.label}
            className={index === 0
              ? 'grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2 px-3 py-2'
              : 'grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2 border-t border-(--cf-line) px-3 py-2'}
          >
            <div className="min-w-0">
              <div className="truncate text-ui-2xs text-muted-foreground">{lane.label}</div>
              <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {lane.value}
              </div>
            </div>
            <div className="min-w-0">{lane.chart}</div>
          </div>
        ))}
        <SharedAxis points={points} />
      </div>
    </PreviewCardShell>
  )
}

function PrimarySecondaryCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  const availability = props.monitor.summary.availability

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) px-3 pb-2 pt-2">
        <div className="flex items-start justify-between gap-3">
          <MetricReadout
            label="可用性"
            value={availabilityValue(props.monitor)}
            hint={`成功 ${availability.success} / ${availability.total}`}
          />
          <div className="space-y-0.5 text-right text-[9px] text-muted-foreground">
            <div>绿色 ≥ 99%</div>
            <div>黄色 ≥ 90%</div>
            <div>红色 &lt; 90%</div>
          </div>
        </div>
        <AvailabilityChart
          points={points}
          height={62}
          showThresholds
          className="mt-1"
        />
      </div>
      <div className="grid grid-cols-2 border-t border-(--cf-line)">
        <div className="min-w-0 px-3 py-2">
          <MetricReadout
            label="延迟损失"
            value={latencyValue(props.trend)}
            icon={<TimerIcon className="size-3" aria-hidden="true" />}
          />
          <LatencyChart points={points} height={42} className="mt-1" />
        </div>
        <div className="min-w-0 border-l border-(--cf-line) px-3 py-2">
          <MetricReadout
            label="速度损失"
            value={speedValue(props.trend)}
            icon={<ZapIcon className="size-3" aria-hidden="true" />}
          />
          <SpeedChart points={points} height={42} className="mt-1" />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function EqualColumnsCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line)">
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">可用性</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {availabilityValue(props.monitor)}
          </div>
          <AvailabilityChart points={points} height={52} className="mt-1" />
        </div>
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {latencyValue(props.trend)}
          </div>
          <LatencyChart points={points} height={52} className="mt-1" />
        </div>
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {speedValue(props.trend)}
          </div>
          <SpeedChart points={points} height={52} className="mt-1" />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function StatusBandCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) bg-(--cf-surface-recessed)/35">
        <div className="flex items-center justify-between gap-3 px-3 pb-0.5 pt-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <ActivityIcon className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="text-ui-2xs text-muted-foreground">可用性</span>
          </div>
          <span className="font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {availabilityValue(props.monitor)}
          </span>
        </div>
        <AvailabilityChart points={points} height={34} className="px-1" />
      </div>
      <div className="grid grid-cols-2 border-t border-(--cf-line)">
        <div className="min-w-0 px-3 py-2">
          <MetricReadout label="延迟损失" value={latencyValue(props.trend)} />
          <LatencyChart points={points} height={42} className="mt-1" />
        </div>
        <div className="min-w-0 border-l border-(--cf-line) px-3 py-2">
          <MetricReadout label="速度损失" value={speedValue(props.trend)} />
          <SpeedChart points={points} height={42} className="mt-1" />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function FocusCard(props: PreviewCardBodyProps) {
  const [focus, setFocus] = useState<FocusMetric>('availability')
  const points = props.trend.buckets
  const availabilityRate = availabilityRateOf(props.monitor.summary.availability)
  const availabilityLevel = availabilityLevelOf(props.monitor.summary.availability)
  const options: Array<{
    readonly value: FocusMetric
    readonly label: string
    readonly readout: string
    readonly color: string
  }> = [
    {
      value: 'availability',
      label: '可用性',
      readout: availabilityValue(props.monitor),
      color: AVAILABILITY_COLORS[availabilityLevel],
    },
    {
      value: 'latency',
      label: '延迟损失',
      readout: latencyValue(props.trend),
      color: 'var(--chart-cat-1)',
    },
    {
      value: 'speed',
      label: '速度损失',
      readout: speedValue(props.trend),
      color: 'var(--chart-cat-2)',
    },
  ]

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) p-2">
        <ToggleGroup
          type="single"
          value={focus}
          spacing={1}
          variant="outline"
          aria-label={`${props.monitor.name}趋势指标`}
          className="grid w-full grid-cols-3"
          onValueChange={(next) => {
            if (next === 'availability' || next === 'latency' || next === 'speed') {
              setFocus(next)
            }
          }}
        >
          {options.map((option) => (
            <ToggleGroupItem
              key={option.value}
              value={option.value}
              aria-label={`${option.label} ${option.readout}`}
              className="h-12 min-w-0 flex-col gap-0.5 rounded-(--radius-ui-sm) border-0 bg-card px-1.5 shadow-[0_0_0_1px_var(--cf-line-overlay)] aria-pressed:bg-primary/8 data-[state=on]:bg-primary/8"
            >
              <span className="flex min-w-0 max-w-full items-center gap-1 text-ui-2xs text-muted-foreground">
                <span
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: option.color }}
                  aria-hidden="true"
                />
                <span className="truncate">{option.label}</span>
              </span>
              <span className="max-w-full truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {option.readout}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="mt-2 rounded-(--radius-ui-sm) bg-(--cf-surface-recessed)/35 px-1 pb-1 pt-1">
          {focus === 'availability' ? (
            <AvailabilityChart
              points={points}
              height={82}
              showThresholds={availabilityRate !== null}
            />
          ) : null}
          {focus === 'latency' ? <LatencyChart points={points} height={86} /> : null}
          {focus === 'speed' ? <SpeedChart points={points} height={86} /> : null}
        </div>
        <div className="mt-1 flex items-center justify-between px-1 text-[9px] text-muted-foreground">
          <span>{points[0] === undefined ? '暂无时间桶' : formatAxisTime(points[0].startTime)}</span>
          <span>{points.length === 0 ? null : formatAxisTime(points.at(-1)?.startTime ?? '')}</span>
        </div>
      </div>
    </PreviewCardShell>
  )
}

function StackedPrimaryCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) px-3 pb-2 pt-2">
        <MetricReadout label="可用性" value={availabilityValue(props.monitor)} />
        <AvailabilityChart points={points} height={50} showThresholds className="mt-1" />
      </div>
      <div className="border-t border-(--cf-line)">
        <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 px-3 py-1.5">
          <MetricReadout label="延迟损失" value={latencyValue(props.trend)} />
          <LatencyChart points={points} height={30} />
        </div>
        <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 border-t border-(--cf-line) px-3 py-1.5">
          <MetricReadout label="速度损失" value={speedValue(props.trend)} />
          <SpeedChart points={points} height={30} />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function SplitLayoutCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] border-t border-(--cf-line)">
        <div className="min-w-0 px-3 py-2">
          <MetricReadout label="可用性" value={availabilityValue(props.monitor)} />
          <AvailabilityChart
            points={points}
            height={92}
            showThresholds
            className="mt-1"
          />
        </div>
        <div className="min-w-0 border-l border-(--cf-line)">
          <div className="px-3 py-2">
            <MetricReadout label="延迟损失" value={latencyValue(props.trend)} />
            <LatencyChart points={points} height={36} className="mt-1" />
          </div>
          <div className="border-t border-(--cf-line) px-3 py-2">
            <MetricReadout label="速度损失" value={speedValue(props.trend)} />
            <SpeedChart points={points} height={36} className="mt-1" />
          </div>
        </div>
      </div>
    </PreviewCardShell>
  )
}

function LineTriptychCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line)">
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">可用性</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {availabilityValue(props.monitor)}
          </div>
          <AvailabilityLineChart points={points} height={60} className="mt-1" />
        </div>
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {latencyValue(props.trend)}
          </div>
          <LatencyLineChart points={points} height={60} className="mt-1" />
        </div>
        <div className="min-w-0 px-2 py-2">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {speedValue(props.trend)}
          </div>
          <SpeedLineChart points={points} height={60} className="mt-1" />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function FullWidthRibbonsCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  const rows = [
    {
      label: '可用性',
      value: availabilityValue(props.monitor),
      chart: <AvailabilityLineChart points={points} height={34} />,
    },
    {
      label: '延迟损失',
      value: latencyValue(props.trend),
      chart: <LatencyLineChart points={points} height={34} />,
    },
    {
      label: '速度损失',
      value: speedValue(props.trend),
      chart: <SpeedLineChart points={points} height={34} />,
    },
  ]

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line)">
        {rows.map((row, index) => (
          <div
            key={row.label}
            className={index === 0
              ? 'relative px-1 pt-1'
              : 'relative border-t border-(--cf-line) px-1 pt-1'}
          >
            <div className="pointer-events-none absolute inset-x-2 top-1 z-10 flex items-center justify-between gap-2">
              <span className="text-ui-2xs text-muted-foreground">{row.label}</span>
              <span className="font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {row.value}
              </span>
            </div>
            <div className="pt-4">{row.chart}</div>
          </div>
        ))}
        <SharedAxis points={points} />
      </div>
    </PreviewCardShell>
  )
}

function HeatBandCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) px-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <MetricReadout label="可用性" value={availabilityValue(props.monitor)} />
          <span className="text-[9px] text-muted-foreground">每个时间桶按阈值着色</span>
        </div>
        <div className="mt-1.5">
          <AvailabilityHeatStrip points={points} />
        </div>
      </div>
      <div className="grid grid-cols-2 border-t border-(--cf-line)">
        <div className="min-w-0 px-3 py-2">
          <MetricReadout label="延迟损失" value={latencyValue(props.trend)} />
          <LatencyLineChart points={points} height={44} className="mt-1" />
        </div>
        <div className="min-w-0 border-l border-(--cf-line) px-3 py-2">
          <MetricReadout label="速度损失" value={speedValue(props.trend)} />
          <SpeedLineChart points={points} height={44} className="mt-1" />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function ValueRailCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  const metrics = [
    {
      label: '可用性',
      value: availabilityValue(props.monitor),
      icon: <ActivityIcon className="size-3" aria-hidden="true" />,
      chart: <AvailabilityLineChart points={points} height={42} />,
    },
    {
      label: '延迟',
      value: latencyValue(props.trend),
      icon: <TimerIcon className="size-3" aria-hidden="true" />,
      chart: <LatencyLineChart points={points} height={42} />,
    },
    {
      label: '速度',
      value: speedValue(props.trend),
      icon: <ZapIcon className="size-3" aria-hidden="true" />,
      chart: <SpeedLineChart points={points} height={42} />,
    },
  ]

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-[88px_minmax(0,1fr)] border-t border-(--cf-line)">
        <div className="divide-y divide-(--cf-line)">
          {metrics.map((metric) => (
            <div key={metric.label} className="flex min-h-[52px] flex-col justify-center px-2.5 py-1.5">
              <div className="flex items-center gap-1 text-ui-2xs text-muted-foreground">
                {metric.icon}
                <span>{metric.label}</span>
              </div>
              <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                {metric.value}
              </div>
            </div>
          ))}
        </div>
        <div className="min-w-0 divide-y divide-(--cf-line) border-l border-(--cf-line)">
          {metrics.map((metric) => (
            <div key={metric.label} className="flex min-h-[52px] min-w-0 items-center px-1.5">
              <div className="w-full min-w-0">{metric.chart}</div>
            </div>
          ))}
        </div>
      </div>
    </PreviewCardShell>
  )
}

function SummaryMatrixCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line)">
        <div className="min-w-0 px-2.5 py-2">
          <div className="text-ui-2xs text-muted-foreground">可用性</div>
          <div className="mt-0.5 truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
            {availabilityValue(props.monitor)}
          </div>
        </div>
        <div className="min-w-0 px-2.5 py-2">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
            {latencyValue(props.trend)}
          </div>
        </div>
        <div className="min-w-0 px-2.5 py-2">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-sm font-semibold text-foreground tabular-nums">
            {speedValue(props.trend)}
          </div>
        </div>
      </div>
      <div className="divide-y divide-(--cf-line) border-t border-(--cf-line) px-1.5 py-1">
        <div className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-1 px-1 py-1">
          <span className="text-[9px] text-muted-foreground">可用性</span>
          <AvailabilityLineChart points={points} height={30} />
        </div>
        <div className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-1 px-1 py-1">
          <span className="text-[9px] text-muted-foreground">延迟</span>
          <LatencyLineChart points={points} height={30} />
        </div>
        <div className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-1 px-1 py-1">
          <span className="text-[9px] text-muted-foreground">速度</span>
          <SpeedLineChart points={points} height={30} />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function ExpandableCard(props: PreviewCardBodyProps) {
  const [expanded, setExpanded] = useState(false)
  const points = props.trend.buckets
  const metrics = [
    {
      label: '可用性',
      value: availabilityValue(props.monitor),
      small: <AvailabilityLineChart points={points} height={34} />,
      large: <AvailabilityLineChart points={points} height={52} showThresholds />,
    },
    {
      label: '延迟',
      value: latencyValue(props.trend),
      small: <LatencyLineChart points={points} height={34} />,
      large: <LatencyLineChart points={points} height={52} />,
    },
    {
      label: '速度',
      value: speedValue(props.trend),
      small: <SpeedLineChart points={points} height={34} />,
      large: <SpeedLineChart points={points} height={52} />,
    },
  ]

  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line)">
        {metrics.map((metric) => (
          <div key={metric.label} className="min-w-0 px-2 py-2">
            <div className="text-ui-2xs text-muted-foreground">{metric.label}</div>
            <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
              {metric.value}
            </div>
            <div className="mt-1">{metric.small}</div>
          </div>
        ))}
      </div>
      {expanded ? (
        <div className="divide-y divide-(--cf-line) border-t border-(--cf-line)">
          {metrics.map((metric) => (
            <div
              key={metric.label}
              className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2 px-3 py-1.5"
            >
              <div className="text-ui-2xs text-muted-foreground">{metric.label}</div>
              <div className="min-w-0">{metric.large}</div>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex justify-end border-t border-(--cf-line) px-2 py-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? '收起趋势' : '展开趋势'}
          {expanded
            ? <ChevronUpIcon aria-hidden="true" />
            : <ChevronDownIcon aria-hidden="true" />}
        </Button>
      </div>
    </PreviewCardShell>
  )
}

function ThresholdZoneCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="border-t border-(--cf-line) px-3 pb-2 pt-2">
        <div className="flex items-center justify-between gap-3">
          <MetricReadout label="可用性" value={availabilityValue(props.monitor)} />
          <div className="flex items-center gap-2 text-[9px] text-muted-foreground">
            <span><i className="mr-1 inline-block size-1.5 rounded-full bg-(--danger)" />红</span>
            <span><i className="mr-1 inline-block size-1.5 rounded-full bg-(--warning)" />黄</span>
            <span><i className="mr-1 inline-block size-1.5 rounded-full bg-(--success)" />绿</span>
          </div>
        </div>
        <AvailabilityLineChart
          points={points}
          height={68}
          showThresholds
          showZones
          className="mt-1"
        />
      </div>
      <div className="border-t border-(--cf-line)">
        <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 px-3 py-1.5">
          <MetricReadout label="延迟损失" value={latencyValue(props.trend)} />
          <LatencyLineChart points={points} height={32} />
        </div>
        <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 border-t border-(--cf-line) px-3 py-1.5">
          <MetricReadout label="速度损失" value={speedValue(props.trend)} />
          <SpeedLineChart points={points} height={32} />
        </div>
      </div>
    </PreviewCardShell>
  )
}

function TrendFirstCard(props: PreviewCardBodyProps) {
  const points = props.trend.buckets
  return (
    <PreviewCardShell monitor={props.monitor}>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line) px-1 py-1.5">
        <div className="min-w-0 px-1">
          <AvailabilityLineChart points={points} height={54} />
        </div>
        <div className="min-w-0 px-1">
          <LatencyLineChart points={points} height={54} />
        </div>
        <div className="min-w-0 px-1">
          <SpeedLineChart points={points} height={54} />
        </div>
      </div>
      <div className="grid grid-cols-3 divide-x divide-(--cf-line) border-t border-(--cf-line) bg-(--cf-surface-recessed)/30">
        <div className="min-w-0 px-2.5 py-1.5">
          <div className="text-ui-2xs text-muted-foreground">可用性</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {availabilityValue(props.monitor)}
          </div>
        </div>
        <div className="min-w-0 px-2.5 py-1.5">
          <div className="text-ui-2xs text-muted-foreground">延迟损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {latencyValue(props.trend)}
          </div>
        </div>
        <div className="min-w-0 px-2.5 py-1.5">
          <div className="text-ui-2xs text-muted-foreground">速度损失</div>
          <div className="mt-0.5 truncate font-mono text-ui-xs font-semibold text-foreground tabular-nums">
            {speedValue(props.trend)}
          </div>
        </div>
      </div>
    </PreviewCardShell>
  )
}

function previewSample(source: MonitorView, id: string, name: string, pattern: readonly (number | null)[] | null): PreviewSample {
  const sourceTrend = trendFromMonitor(source)
  const points = sourceTrend.buckets.map((point, index) => {
    if (pattern === null) {
      return {
        ...point,
        availabilityTotal: 0,
        availabilitySuccess: 0,
        availabilityRate: null,
        gatewayLatencyMilliseconds: null,
        generationSpeedLossPercent: null,
        throughputSpeedLossPercent: null,
      }
    }
    const rate = pattern[index % pattern.length] ?? pattern.at(-1) ?? 0
    const total = 1_000
    return {
      ...point,
      availabilityTotal: total,
      availabilitySuccess: Math.round(total * rate),
      availabilityRate: rate,
    }
  })

  if (pattern === null) {
    const availability = {
      total: 0,
      evaluated: 0,
      success: 0,
      failed: 0,
      excluded: 0,
      successRate: null,
      excludedByOutcome: {
        simulatorUnavailable: 0,
        measurementInvalid: 0,
        notSent: 0,
        interrupted: 0,
        inconclusive: 0,
      },
    }
    return {
      id,
      monitor: {
        ...source,
        id,
        name,
        summary: {
          ...source.summary,
          availability,
        },
      },
      trend: {
        buckets: points,
        sampleCount: 0,
        availabilityTotal: 0,
        availabilitySuccess: 0,
        availabilityRate: null,
        latencyAverageMilliseconds: null,
        generationSpeedLossAverage: null,
        throughputSpeedLossAverage: null,
      },
    }
  }

  const rates = pattern.filter((rate): rate is number => rate !== null)
  const successRate = rates.reduce((sum, rate) => sum + rate, 0) / rates.length
  const total = rates.length * 1_000
  const success = Math.round(successRate * total)
  const availability = {
    total,
    evaluated: total,
    success,
    failed: total - success,
    excluded: 0,
    successRate,
    excludedByOutcome: {
      simulatorUnavailable: 0,
      measurementInvalid: 0,
      notSent: 0,
      interrupted: 0,
      inconclusive: 0,
    },
  }
  return {
    id,
    monitor: {
      ...source,
      id,
      name,
      summary: {
        ...source.summary,
        availability,
      },
    },
    trend: {
      ...sourceTrend,
      buckets: points,
    },
  }
}

function PreviewRow(props: PreviewRowProps) {
  return (
    <section className="min-w-0 space-y-2">
      <div className="min-w-0">
        <h2 className="text-ui-sm font-semibold text-foreground">{props.title}</h2>
        <p className="mt-0.5 text-ui-xs text-muted-foreground">{props.description}</p>
      </div>
      <div className="grid min-w-0 gap-3 md:grid-cols-2 2xl:grid-cols-4">
        {props.samples.map((sample) => (
          <div key={`${props.title}-${sample.id}`} className="min-w-0">
            {props.children(sample)}
          </div>
        ))}
      </div>
    </section>
  )
}

export function MonitorOverviewCardsPage() {
  const mimicaiService = useServices().mimicai
  const { monitors } = useServiceState(mimicaiService)

  useEffect(() => {
    void mimicaiService.loadMonitors()
  }, [mimicaiService])

  const source = [...monitors.monitors]
    .sort((left, right) => (
      (availabilityRateOf(left.summary.availability) ?? 1)
      - (availabilityRateOf(right.summary.availability) ?? 1)
    ))[0]

  if (source === undefined) {
    return (
      <ManageContent
        title="监控卡片方案候选"
        description="使用目标网关可用性、延迟损失与速度损失三条时间趋势卡片。"
      >
        <SurfaceCard bare>
          <div className="flex min-h-48 items-center justify-center px-6 text-ui-sm text-muted-foreground">
            {monitors.loaded ? '需要至少一个实时监控才能预览卡片。' : '正在读取实时监控...'}
          </div>
        </SurfaceCard>
      </ManageContent>
    )
  }

  const samples = [
    previewSample(source, 'preview-danger', '异常状态 · 示意', AVAILABILITY_PATTERNS.danger),
    previewSample(source, 'preview-warning', '降级状态 · 示意', AVAILABILITY_PATTERNS.warning),
    previewSample(source, 'preview-success', '健康状态 · 示意', AVAILABILITY_PATTERNS.success),
    previewSample(source, 'preview-empty', '无数据状态 · 示意', null),
  ] as const

  return (
    <ManageContent
      title="监控卡片方案候选"
      description="15 套三趋势卡片布局。红、黄、绿与无数据状态使用当前监控的真实时间桶结构作示意。"
    >
      <div className="space-y-7">
        <PreviewRow
          title="A · 三图泳道"
          description="三条趋势纵向对齐并共享时间轴，适合精确比较同一时间点发生了什么。"
          samples={samples}
        >
          {(sample) => <SharedLaneCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="B · 主次布局"
          description="可用性占整行作为主图，延迟与速度并排作为次级图，层级最清楚。"
          samples={samples}
        >
          {(sample) => <PrimarySecondaryCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="C · 三列等权"
          description="三个趋势等宽并排，单卡高度最低，适合宽屏上展示更多监控。"
          samples={samples}
        >
          {(sample) => <EqualColumnsCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="D · 可用性状态带"
          description="可用性用通栏色带强调阈值变化，下方保留延迟与速度双趋势。"
          samples={samples}
        >
          {(sample) => <StatusBandCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="E · 单图焦点切换"
          description="三个指标摘要始终可见，点击其中一个查看大图，适合窄屏与移动端。"
          samples={samples}
        >
          {(sample) => <FocusCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="F · 主图加纵排小图"
          description="可用性占整行，延迟与速度继续上下铺满全宽，比双列小图更容易看清波动。"
          samples={samples}
        >
          {(sample) => <StackedPrimaryCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="G · 左右分屏"
          description="左侧用大图强调可用性，右侧把延迟和速度上下叠放，形成不均衡但清晰的主次关系。"
          samples={samples}
        >
          {(sample) => <SplitLayoutCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="H · 三列折线"
          description="三个指标等宽并排并改用折线，减少柱状图带来的视觉重量。"
          samples={samples}
        >
          {(sample) => <LineTriptychCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="I · 全宽时间带"
          description="三个指标各占一条通栏时间带，标签和值直接叠在图内，最节省横向空间。"
          samples={samples}
        >
          {(sample) => <FullWidthRibbonsCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="J · 阈值热力带"
          description="可用性改用逐时间桶着色的热力带，延迟和速度使用折线，强调状态变化而非连续数值。"
          samples={samples}
        >
          {(sample) => <HeatBandCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="K · 读数侧栏"
          description="左侧固定成三行读数轨，右侧三条趋势严格对齐，像一块紧凑的监控仪表面板。"
          samples={samples}
        >
          {(sample) => <ValueRailCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="L · 数值矩阵加趋势底座"
          description="上方先给出三个醒目读数，下方用一个连续区域容纳三条趋势，适合先看结果再看波动。"
          samples={samples}
        >
          {(sample) => <SummaryMatrixCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="M · 可展开卡片"
          description="默认只显示三张迷你趋势图，按需展开详细图，兼顾概览密度与深入查看。"
          samples={samples}
        >
          {(sample) => <ExpandableCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="N · 阈值分区"
          description="可用性背景按红黄绿区间分区并叠加阈值线，直接展示每次波动跨过了哪条线。"
          samples={samples}
        >
          {(sample) => <ThresholdZoneCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
        <PreviewRow
          title="O · 趋势优先"
          description="三条趋势先占主视觉，当前读数放到下方汇总条，强调变化过程而不是静态数字。"
          samples={samples}
        >
          {(sample) => <TrendFirstCard monitor={sample.monitor} trend={sample.trend} />}
        </PreviewRow>
      </div>
    </ManageContent>
  )
}
