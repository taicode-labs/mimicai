import { useState } from 'react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Clock3Icon,
  NetworkIcon,
  ServerIcon,
} from 'lucide-react'
import {
  Line,
  LineChart,
  XAxis,
  YAxis,
} from 'recharts'

import {
  ChartCard,
  SurfaceCard,
} from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartGrid,
  ChartLegendContent,
  ChartProvider,
  ChartTooltip,
  ChartTooltipContent,
  chartAxisTick,
  useChartSeriesVisibility,
  type ChartConfig,
  type ChartLegendSeries,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  type MetricStatistic,
} from '@root/base/monitor-statistic'
import { MonitorStatisticToolbar } from '@root/base/monitor-statistic-toggle'
import {
  MIMICAI_SELF_BENCHMARK_LABEL,
} from '@root/measurement'

import type { ComponentType, ReactNode } from 'react'

type DiagnosticKey = 'empty' | 'payload' | 'service'

interface DiagnosticSeries {
  readonly key: DiagnosticKey
  readonly label: string
  readonly shortLabel: string
  readonly description: string
  readonly color: string
  readonly icon: ComponentType<{ className?: string }>
  readonly p50: string
  readonly average: string
  readonly p95: string
  readonly trends: Readonly<Record<MetricStatistic, readonly number[]>>
}

interface CandidateProps {
  readonly code: string
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}

interface MainChartProps {
  readonly series: readonly DiagnosticSeries[]
  readonly statistic: MetricStatistic
  readonly height: number
  readonly hiddenKeys?: ReadonlySet<string>
}

interface TinyTrendProps {
  readonly series: DiagnosticSeries
  readonly statistic: MetricStatistic
  readonly height: number
}

interface MetricSummaryProps {
  readonly series: DiagnosticSeries
  readonly compact?: boolean
}

interface SeriesIdentityProps {
  readonly series: DiagnosticSeries
}

const TWO_HOURS = 2 * 60 * 60 * 1_000
const END_TIME = Date.UTC(2026, 11, 19, 12)
const POINT_COUNT = 48

function roundOne(value: number): number {
  return Math.round(value * 10) / 10
}

function trendSet(base: number, amplitude: number, phase: number, tailScale: number): Readonly<Record<MetricStatistic, readonly number[]>> {
  const average = Array.from({ length: POINT_COUNT }, (_, index) => {
    const wave = Math.sin((index + phase) / 4.2) * amplitude
      + Math.sin((index + phase) / 10.5) * amplitude * 0.45
    const tail = index > 31 ? (index - 31) ** 1.35 * tailScale : 0
    return roundOne(base + wave + tail)
  })
  const tailExtra = (multiplier: number, floor: number) => average.map((value, index) => (
    roundOne(value + (index > 30 ? (index - 30) * multiplier : floor))
  ))
  return {
    average,
    p90: tailExtra(5.5, 2.5),
    p95: tailExtra(11, 5.5),
    p99: tailExtra(19, 10),
  }
}

const DIAGNOSTIC_SERIES: readonly DiagnosticSeries[] = [
  {
    key: 'empty',
    label: 'OSW 本地代理空任务损失',
    shortLabel: '空任务损失',
    description: '经目标网关的空任务链路开销',
    color: 'var(--chart-cat-2)',
    icon: NetworkIcon,
    p50: '+37.8ms',
    average: '+98.3ms',
    p95: '+609ms',
    trends: trendSet(36, 18, 1, 2.8),
  },
  {
    key: 'payload',
    label: 'OSW 本地代理实际任务损失',
    shortLabel: '实际任务损失',
    description: '正式请求相对空任务基线新增的网关耗时',
    color: 'var(--chart-cat-3)',
    icon: ServerIcon,
    p50: '-3.79ms',
    average: '-17.7ms',
    p95: '+324ms',
    trends: trendSet(-5, 11, 5, 1.9),
  },
  {
    key: 'service',
    label: MIMICAI_SELF_BENCHMARK_LABEL,
    shortLabel: '自测基准',
    description: 'MimicAI 自身的直连探测成本',
    color: 'var(--chart-cat-4)',
    icon: Clock3Icon,
    p50: '+7.96ms',
    average: '+13.5ms',
    p95: '+38.5ms',
    trends: trendSet(9, 3, 9, 0.35),
  },
]

const SAMPLE_DATA = Array.from({ length: POINT_COUNT }, (_, index) => {
  const point: Record<string, number | string> = {
    startTime: new Date(END_TIME - (POINT_COUNT - 1 - index) * TWO_HOURS).toISOString(),
  }
  for (const series of DIAGNOSTIC_SERIES) {
    for (const [statistic, values] of Object.entries(series.trends)) {
      point[`${series.key}_${statistic}`] = values[index] ?? 0
    }
  }
  return point
})

function lineKey(series: DiagnosticSeries, statistic: MetricStatistic): string {
  return `${series.key}_${statistic}`
}

function chartConfig(series: readonly DiagnosticSeries[], statistic: MetricStatistic): ChartConfig {
  return Object.fromEntries(series.map((item) => [
    lineKey(item, statistic),
    {
      label: item.label,
      color: item.color,
      unit: 'ms',
      fractionDigits: 1,
    },
  ]))
}

function legendSeries(series: readonly DiagnosticSeries[], statistic: MetricStatistic): readonly ChartLegendSeries[] {
  return series.map((item) => ({
    key: lineKey(item, statistic),
    label: item.shortLabel,
    color: item.color,
  }))
}

function formatTime(value: string): string {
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

function formatAxisTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  })
}

function Candidate(props: CandidateProps) {
  return (
    <section className="min-w-0 space-y-2.5">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-ui-xs font-semibold text-primary">{props.code}</span>
          <h2 className="text-ui-sm font-semibold text-foreground">{props.title}</h2>
        </div>
        <p className="mt-0.5 text-ui-xs leading-5 text-muted-foreground">{props.description}</p>
      </div>
      {props.children}
    </section>
  )
}

function MetricSummary(props: MetricSummaryProps) {
  return (
    <dl className={props.compact
      ? 'flex flex-wrap items-baseline gap-x-3 gap-y-1'
      : 'mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1'}>
      <div>
        <dt className="sr-only">P50</dt>
        <dd className="font-mono text-ui-sm font-semibold text-foreground tabular-nums">
          {props.series.p50}
        </dd>
      </div>
      <div className="inline-flex items-baseline gap-1 text-ui-2xs text-muted-foreground">
        <dt>均值</dt>
        <dd className="font-mono text-foreground tabular-nums">{props.series.average}</dd>
      </div>
      <div className="inline-flex items-baseline gap-1 text-ui-2xs text-muted-foreground">
        <dt>P95</dt>
        <dd className="font-mono text-foreground tabular-nums">{props.series.p95}</dd>
      </div>
    </dl>
  )
}

function MainChart(props: MainChartProps) {
  const config = chartConfig(props.series, props.statistic)
  return (
    <ChartProvider config={config}>
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: props.height }}
        role="img"
        aria-label="延迟拆分诊断趋势，正向表示增加延迟"
      >
        <LineChart data={SAMPLE_DATA} margin={{ left: -2, right: 8, top: 8, bottom: 0 }}>
          <ChartGrid />
          <XAxis
            dataKey="startTime"
            tick={chartAxisTick}
            tickFormatter={formatAxisTime}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={42}
            padding={{ left: 6, right: 6 }}
          />
          <YAxis
            tick={chartAxisTick}
            tickLine={false}
            axisLine={false}
            width={46}
            tickFormatter={(value: number) => `${value}ms`}
          />
          <ChartTooltip
            cursor={false}
            content={(
              <ChartTooltipContent
                indicator="line"
                labelFormatter={(value) => formatTime(String(value))}
              />
            )}
          />
          {props.series.map((series) => {
            const key = lineKey(series, props.statistic)
            if (props.hiddenKeys?.has(key) === true) return null
            return (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={series.color}
                strokeWidth={2}
                dot={false}
                connectNulls
                activeDot={{ r: 2.8, strokeWidth: 0 }}
              />
            )
          })}
        </LineChart>
      </ChartContainer>
    </ChartProvider>
  )
}

function TinyTrend(props: TinyTrendProps) {
  const key = lineKey(props.series, props.statistic)
  const config: ChartConfig = {
    [key]: {
      label: props.series.shortLabel,
      color: props.series.color,
      unit: 'ms',
    },
  }
  return (
    <ChartProvider config={config}>
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: props.height }}
        role="img"
        aria-label={`${props.series.label}趋势`}
      >
        <LineChart data={SAMPLE_DATA} margin={{ top: 5, right: 2, left: 2, bottom: 3 }}>
          <YAxis hide />
          <XAxis dataKey="startTime" hide />
          <Line
            type="monotone"
            dataKey={key}
            stroke={props.series.color}
            strokeWidth={1.8}
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </ChartProvider>
  )
}

function SeriesIdentity(props: SeriesIdentityProps) {
  const Icon = props.series.icon
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className="grid size-7 shrink-0 place-items-center rounded-full"
        style={{
          color: props.series.color,
          backgroundColor: `color-mix(in srgb, ${props.series.color} 12%, transparent)`,
        }}
      >
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-ui-xs font-medium text-foreground">
          {props.series.label}
        </span>
        <span className="mt-0.5 block truncate text-ui-2xs text-muted-foreground">
          {props.series.description}
        </span>
      </span>
    </span>
  )
}

function VariantA() {
  const [statistic, setStatistic] = useState<MetricStatistic>('average')
  const visibility = useChartSeriesVisibility()
  const series = legendSeries(DIAGNOSTIC_SERIES, statistic)
  const config = chartConfig(DIAGNOSTIC_SERIES, statistic)

  return (
    <ChartCard
      title="延迟拆分诊断"
      description="当前窗口拆分口径与趋势"
      actions={(
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={setStatistic}
        />
      )}
      bodyClassName="p-4"
    >
      <dl className="grid gap-4 border-b border-(--cf-line) pb-4 sm:grid-cols-3 sm:divide-x sm:divide-(--cf-line)">
        {DIAGNOSTIC_SERIES.map((item) => (
          <div key={item.key} className="min-w-0 sm:px-4 sm:first:pl-0 sm:last:pr-0">
            <dt className="flex min-w-0 items-center gap-2 text-ui-2xs font-medium text-muted-foreground">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span className="truncate" title={`${item.label}：${item.description}`}>
                {item.label}
              </span>
            </dt>
            <dd><MetricSummary series={item} compact /></dd>
          </div>
        ))}
      </dl>
      <div className="pt-3">
        <ChartProvider config={config}>
          <ChartLegendContent
            verticalAlign="top"
            series={series}
            hiddenKeys={visibility.hiddenKeys}
            onToggle={visibility.toggle}
          />
          <MainChart
            series={DIAGNOSTIC_SERIES}
            statistic={statistic}
            height={188}
            hiddenKeys={visibility.hiddenKeys}
          />
        </ChartProvider>
      </div>
    </ChartCard>
  )
}

function VariantB() {
  const [statistic, setStatistic] = useState<MetricStatistic>('average')
  return (
    <SurfaceCard
      title="延迟拆分诊断"
      description="每项指标独立成行，读数和趋势一一对应"
      actions={(
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={setStatistic}
        />
      )}
      bodyClassName="p-0"
    >
      <div className="divide-y divide-(--cf-line)">
        {DIAGNOSTIC_SERIES.map((item) => (
          <div
            key={item.key}
            className="grid gap-4 px-4 py-3 lg:grid-cols-[minmax(220px,0.9fr)_minmax(250px,1.15fr)_minmax(160px,0.75fr)] lg:items-center"
          >
            <SeriesIdentity series={item} />
            <MetricSummary series={item} compact />
            <TinyTrend series={item} statistic={statistic} height={54} />
          </div>
        ))}
      </div>
    </SurfaceCard>
  )
}

function VariantC() {
  const [statistic, setStatistic] = useState<MetricStatistic>('average')
  const [selectedKey, setSelectedKey] = useState<DiagnosticKey>('empty')
  const selected = DIAGNOSTIC_SERIES.find((item) => item.key === selectedKey)
    ?? DIAGNOSTIC_SERIES[0]!

  return (
    <SurfaceCard
      title="延迟拆分诊断"
      description="左侧选择拆分项，右侧聚焦查看单条趋势"
      actions={(
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={setStatistic}
        />
      )}
      bodyClassName="p-0"
    >
      <div className="grid min-h-[252px] lg:grid-cols-[286px_minmax(0,1fr)]">
        <div className="divide-y divide-(--cf-line) border-b border-(--cf-line) lg:border-b-0 lg:border-r">
          {DIAGNOSTIC_SERIES.map((item) => {
            const selectedItem = item.key === selected.key
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={selectedItem}
                onClick={() => setSelectedKey(item.key)}
                className={`flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                  selectedItem ? 'bg-(--cf-surface-hover)' : 'hover:bg-(--cf-surface-recessed)'
                }`}
              >
                <span
                  className="h-8 w-1 shrink-0 rounded-full"
                  style={{ backgroundColor: selectedItem ? item.color : 'var(--cf-line-overlay)' }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui-xs font-medium text-foreground">
                    {item.shortLabel}
                  </span>
                  <span className="mt-0.5 block truncate text-ui-2xs text-muted-foreground">
                    {item.description}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                  {item.p50}
                </span>
              </button>
            )
          })}
        </div>
        <div className="min-w-0 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: selected.color }}
                  aria-hidden="true"
                />
                <h3 className="truncate text-ui-xs font-medium text-foreground">{selected.label}</h3>
              </div>
              <p className="mt-0.5 text-ui-2xs text-muted-foreground">{selected.description}</p>
            </div>
            <MetricSummary series={selected} compact />
          </div>
          <div className="mt-3">
            <MainChart series={[selected]} statistic={statistic} height={172} />
          </div>
        </div>
      </div>
    </SurfaceCard>
  )
}

function VariantD() {
  const [statistic, setStatistic] = useState<MetricStatistic>('average')
  return (
    <SurfaceCard
      title="延迟拆分诊断"
      description="三项拆分并排展示，适合快速横向比较"
      actions={(
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={setStatistic}
        />
      )}
      bodyClassName="p-0"
    >
      <div className="grid divide-y divide-(--cf-line) md:grid-cols-3 md:divide-x md:divide-y-0">
        {DIAGNOSTIC_SERIES.map((item) => (
          <div key={item.key} className="min-w-0 px-4 py-4">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <h3 className="truncate text-ui-xs font-medium text-foreground" title={item.label}>
                {item.label}
              </h3>
            </div>
            <MetricSummary series={item} compact />
            <div className="mt-3">
              <TinyTrend series={item} statistic={statistic} height={92} />
            </div>
          </div>
        ))}
      </div>
    </SurfaceCard>
  )
}

function VariantE() {
  const [statistic, setStatistic] = useState<MetricStatistic>('average')
  const [expandedKey, setExpandedKey] = useState<DiagnosticKey | null>('empty')
  return (
    <SurfaceCard
      title="延迟拆分诊断"
      description="默认只看摘要，点击某一行再展开对应趋势"
      actions={(
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={setStatistic}
        />
      )}
      bodyClassName="p-0"
    >
      <div className="divide-y divide-(--cf-line)">
        {DIAGNOSTIC_SERIES.map((item) => {
          const expanded = item.key === expandedKey
          return (
            <div key={item.key}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpandedKey((current) => (
                  current === item.key ? null : item.key
                ))}
                className="grid w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-(--cf-surface-recessed) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:grid-cols-[minmax(260px,1fr)_minmax(250px,0.9fr)_auto]"
              >
                <SeriesIdentity series={item} />
                <MetricSummary series={item} compact />
                <span className="flex items-center justify-end gap-1 text-ui-2xs text-muted-foreground">
                  {expanded ? '收起趋势' : '展开趋势'}
                  {expanded
                    ? <ChevronDownIcon className="size-4" aria-hidden="true" />
                    : <ChevronRightIcon className="size-4" aria-hidden="true" />}
                </span>
              </button>
              {expanded ? (
                <div className="border-t border-(--cf-line) bg-(--cf-surface-recessed)/30 px-4 pb-4 pt-3">
                  <MainChart series={[item]} statistic={statistic} height={138} />
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </SurfaceCard>
  )
}

export function MonitorLatencyDiagnosticsPage() {
  const only = new URLSearchParams(window.location.search).get('variant')?.toUpperCase()
  const includes = (code: string) => only === undefined || only.includes(code)
  return (
    <ManageContent
      title="延迟拆分诊断方案候选"
      description="5 套展开态设计（A–E）。统一使用三项拆分、P50 / 均值 / P95 与同一组示例趋势，比较信息密度、扫视路径和交互方式。"
    >
      <div className="space-y-8">
        {includes('A') ? <Candidate
          code="A"
          title="统一诊断图卡"
          description="只保留一个统计工具栏；三项摘要分栏放在图上方，图例和趋势紧接其后，层级最接近现有页面但去掉重复说明。"
        >
          <VariantA />
        </Candidate> : null}
        {includes('B') ? <Candidate
          code="B"
          title="诊断三行"
          description="每项拆分独立成行，左侧名称、中间读数、右侧微趋势始终一一对应，不需要图例，也不再共享一张大图。"
        >
          <VariantB />
        </Candidate> : null}
        {includes('C') ? <Candidate
          code="C"
          title="主从聚焦"
          description="左侧三个可交互拆分项，右侧只展示当前选中项的趋势和读数；信息量最少，适合定位单项长尾。"
        >
          <VariantC />
        </Candidate> : null}
        {includes('D') ? <Candidate
          code="D"
          title="并排三分栏"
          description="三项拆分各占一列，每列拥有自己的摘要和趋势；最适合快速横向比较，页面高度也最稳定。"
        >
          <VariantD />
        </Candidate> : null}
        {includes('E') ? <Candidate
          code="E"
          title="按需展开清单"
          description="三行摘要默认只占很小高度，点击某行才展开趋势；最克制、最不容易显得杂乱，也保留完整的逐项诊断能力。"
        >
          <VariantE />
        </Candidate> : null}
      </div>
    </ManageContent>
  )
}
