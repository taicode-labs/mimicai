import { useEffect, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  RadioTowerIcon,
  TimerIcon,
  ZapIcon,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  Cell,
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

function AvailabilityChart(props: SparkProps) {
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
      success: 0,
      failed: 0,
      successRate: null,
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
    success,
    failed: total - success,
    successRate,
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
      description="5 套三趋势卡片布局。红、黄、绿与无数据状态使用当前监控的真实时间桶结构作示意。"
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
      </div>
    </ManageContent>
  )
}
