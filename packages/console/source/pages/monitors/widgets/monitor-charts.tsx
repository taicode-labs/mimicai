import { useId, useState } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { Line, LineChart, XAxis, YAxis } from 'recharts'

import {
  ChartCard,
  SurfaceCardBody,
  SurfaceCardHeader,
  SurfaceCardShell,
} from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartEmpty,
  ChartGrid,
  ChartLegendContent,
  ChartProvider,
  ChartTooltip,
  ChartTooltipContent,
  chartAxisTick,
  useChartSeriesVisibility,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import {
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
  latencyLossChartConfig,
} from '@root/base/measurement-chart-config'
import {
  STATISTIC_LABELS,
  type MetricStatistic,
} from '@root/base/monitor-statistic'
import { MonitorStatisticToolbar } from '@root/base/monitor-statistic-toggle'
import {
  formatSignedMilliseconds,
  gatewayEmptyLossLabel,
  gatewayPayloadLossLabel,
} from '@root/measurement'

import { MonitorAvailabilityChart } from './monitor-availability-chart'

import type { MonitorDetail } from '@root/services/mimicai'

const LATENCY_DIAGNOSTIC_SERIES = LATENCY_LOSS_SERIES.filter((item) => (
  item.key !== 'gatewayLatencyMilliseconds'
))

interface LatencyChartDatum {
  readonly startTime: string
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

function formatBucketLabel(value: string, windowDays: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (windowDays <= 7) {
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  })
}

function formatBucketTooltip(value: string): string {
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

function ratioPercent(value: number | null): number | null {
  return value === null ? null : value * 100
}

interface DurationDistributionValues {
  readonly averageMilliseconds: number | null
  readonly p90Milliseconds: number | null
  readonly p95Milliseconds: number | null
  readonly p99Milliseconds: number | null
}

interface RatioDistributionValues {
  readonly average: number | null
  readonly p90: number | null
  readonly p95: number | null
  readonly p99: number | null
}

function durationValue(distribution: DurationDistributionValues, statistic: MetricStatistic): number | null {
  switch (statistic) {
    case 'average':
      return distribution.averageMilliseconds
    case 'p90':
      return distribution.p90Milliseconds
    case 'p95':
      return distribution.p95Milliseconds
    case 'p99':
      return distribution.p99Milliseconds
  }
}

function ratioValue(distribution: RatioDistributionValues, statistic: MetricStatistic): number | null {
  switch (statistic) {
    case 'average':
      return distribution.average
    case 'p90':
      return distribution.p90
    case 'p95':
      return distribution.p95
    case 'p99':
      return distribution.p99
  }
}

interface DiagnosticMetricProps {
  readonly label: string
  readonly p50: number | null
  readonly average: number | null
  readonly p95: number | null
}

function DiagnosticMetric(props: DiagnosticMetricProps) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-ui-2xs font-medium text-muted-foreground" title={props.label}>
        {props.label}
      </dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-mono text-ui-sm font-semibold text-foreground tabular-nums">
          P50 {formatSignedMilliseconds(props.p50)}
        </span>
        <span className="text-ui-2xs text-muted-foreground">
          均值 {formatSignedMilliseconds(props.average)}
        </span>
        <span className="text-ui-2xs text-muted-foreground">
          P95 {formatSignedMilliseconds(props.p95)}
        </span>
      </dd>
    </div>
  )
}

interface LatencyDiagnosticPanelProps {
  readonly detail: MonitorDetail
  readonly data: readonly LatencyChartDatum[]
  readonly statistic: MetricStatistic
  readonly onStatisticChange: (value: MetricStatistic) => void
}

function LatencyDiagnosticPanel(props: LatencyDiagnosticPanelProps) {
  const { detail, data, statistic } = props
  const gatewayName = detail.experimentSpecification.gatewayEndpoint.gatewayName
  const chartConfig = latencyLossChartConfig(gatewayName)
  const visibility = useChartSeriesVisibility()
  const attribution = detail.summary.attribution
  const hasDiagnostics = hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const scope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶，${STATISTIC_LABELS[statistic]}`
  const chartLabel = describeVisibleChartSeries({
    title: '延迟拆分诊断图',
    scope,
    series: LATENCY_DIAGNOSTIC_SERIES,
    config: chartConfig,
    isVisible: visibility.isVisible,
  })

  return (
    <div className="space-y-4">
      <dl className="grid gap-3 border-b border-(--cf-line) pb-4 sm:grid-cols-3">
        <DiagnosticMetric
          label={gatewayEmptyLossLabel(gatewayName)}
          p50={attribution.gatewayEmptyLatency.p50Milliseconds}
          average={attribution.gatewayEmptyLatency.averageMilliseconds}
          p95={attribution.gatewayEmptyLatency.p95Milliseconds}
        />
        <DiagnosticMetric
          label={gatewayPayloadLossLabel(gatewayName)}
          p50={attribution.gatewayPayloadLatency.p50Milliseconds}
          average={attribution.gatewayPayloadLatency.averageMilliseconds}
          p95={attribution.gatewayPayloadLatency.p95Milliseconds}
        />
        <DiagnosticMetric
          label="MimicAI 探测服务损失"
          p50={attribution.mimicaiServiceLatency.p50Milliseconds}
          average={attribution.mimicaiServiceLatency.averageMilliseconds}
          p95={attribution.mimicaiServiceLatency.p95Milliseconds}
        />
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="text-ui-2xs text-muted-foreground"
          title="延迟拆分仅解释核心网关延迟损失的来源，用于定位空任务基础链路与请求载荷带来的增量。"
        >
          拆分趋势用于定位损耗来源，不替代上方核心结论
        </span>
        <MonitorStatisticToolbar
          label="延迟拆分诊断"
          value={statistic}
          onChange={props.onStatisticChange}
        />
      </div>

      {hasDiagnostics ? (
        <ChartProvider config={chartConfig}>
          <ChartLegendContent
            verticalAlign="top"
            series={LATENCY_DIAGNOSTIC_SERIES}
            hiddenKeys={visibility.hiddenKeys}
            onToggle={visibility.toggle}
          />
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-[220px] w-full"
            role="img"
            aria-label={chartLabel}
          >
            <LineChart data={[...data]} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <ChartGrid />
              <XAxis
                dataKey="startTime"
                tick={chartAxisTick}
                tickFormatter={(value: string) => formatBucketLabel(
                  value,
                  detail.analysisWindowDays,
                )}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={32}
                padding={{ left: 6, right: 6 }}
              />
              <YAxis
                tick={chartAxisTick}
                tickLine={false}
                axisLine={false}
                width={48}
                tickFormatter={(value: number) => `${value}ms`}
              />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(value) => formatBucketTooltip(String(value))}
                  />
                )}
              />
              {visibility.isVisible('gatewayEmptyLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="gatewayEmptyLatencyMilliseconds"
                  stroke="var(--color-gatewayEmptyLatencyMilliseconds)"
                  strokeWidth={1.7}
                  dot={pointDotForSeries(
                    data,
                    'gatewayEmptyLatencyMilliseconds',
                    'var(--color-gatewayEmptyLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
              {visibility.isVisible('gatewayPayloadLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="gatewayPayloadLatencyMilliseconds"
                  stroke="var(--color-gatewayPayloadLatencyMilliseconds)"
                  strokeWidth={1.7}
                  dot={pointDotForSeries(
                    data,
                    'gatewayPayloadLatencyMilliseconds',
                    'var(--color-gatewayPayloadLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
              {visibility.isVisible('mimicaiServiceLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="mimicaiServiceLatencyMilliseconds"
                  stroke="var(--color-mimicaiServiceLatencyMilliseconds)"
                  strokeWidth={1.6}
                  dot={pointDotForSeries(
                    data,
                    'mimicaiServiceLatencyMilliseconds',
                    'var(--color-mimicaiServiceLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
            </LineChart>
          </ChartContainer>
        </ChartProvider>
      ) : <ChartEmpty label="当前窗口暂无延迟拆分趋势" />}
    </div>
  )
}

function LatencyDiagnosticDisclosure(props: LatencyDiagnosticPanelProps) {
  const [open, setOpen] = useState(false)
  const contentId = useId()

  return (
    <SurfaceCardShell>
      <SurfaceCardHeader contentInset={open}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
          className="flex h-full w-full min-w-0 cursor-pointer items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="shrink-0 text-ui-sm font-medium text-muted-foreground">
            延迟拆分诊断
          </span>
          <span
            className="hidden min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground sm:block"
            title="查看网关空任务损失、额外载荷损失与 MimicAI 探测服务损失的时间趋势"
          >
            查看损耗构成与时间趋势
          </span>
          <span className="ml-auto shrink-0 text-ui-2xs text-muted-foreground">
            3 项拆分
          </span>
          <ChevronRightIcon
            className={`size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${
              open ? 'rotate-90' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      </SurfaceCardHeader>
      <SurfaceCardBody id={contentId} contentInset hidden={!open}>
        <LatencyDiagnosticPanel {...props} />
      </SurfaceCardBody>
    </SurfaceCardShell>
  )
}

interface MonitorChartsProps {
  readonly detail: MonitorDetail
}

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail } = props
  const [latencyStatistic, setLatencyStatistic] = useState<MetricStatistic>('average')
  const [speedStatistic, setSpeedStatistic] = useState<MetricStatistic>('average')
  const gatewayName = detail.experimentSpecification.gatewayEndpoint.gatewayName
  const latencyChartConfig = latencyLossChartConfig(gatewayName)
  const speedVisibility = useChartSeriesVisibility(
    SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const data: LatencyChartDatum[] = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    gatewayLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayLatency,
      latencyStatistic,
    ),
    gatewayEmptyLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayEmptyLatency,
      latencyStatistic,
    ),
    gatewayPayloadLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayPayloadLatency,
      latencyStatistic,
    ),
    mimicaiServiceLatencyMilliseconds: durationValue(
      bucket.attribution.mimicaiServiceLatency,
      latencyStatistic,
    ),
    generationSpeedLossPercent: ratioPercent(ratioValue(
      bucket.attribution.generationSpeedLoss,
      speedStatistic,
    )),
    throughputSpeedLossPercent: ratioPercent(ratioValue(
      bucket.attribution.throughputSpeedLoss,
      speedStatistic,
    )),
  }))

  const hasLatency = hasSeriesValues(data, 'gatewayLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')
  const latencyScope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶，${STATISTIC_LABELS[latencyStatistic]}`
  const speedScope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶，${STATISTIC_LABELS[speedStatistic]}`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope: latencyScope,
    series: [LATENCY_LOSS_SERIES[0]],
    config: latencyChartConfig,
    isVisible: () => true,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '速度损失图',
    scope: speedScope,
    series: SPEED_LOSS_SERIES,
    config: SPEED_LOSS_CHART_CONFIG,
    isVisible: speedVisibility.isVisible,
  })
  const latencyDescription = `最近 ${detail.analysisWindowDays} 天 · 按时间桶汇总${STATISTIC_LABELS[latencyStatistic]}；正值表示增加延迟，负值表示快于同批参照`
  const speedDescription = `最近 ${detail.analysisWindowDays} 天 · 按时间桶汇总${STATISTIC_LABELS[speedStatistic]}；正值表示变慢，负值表示变快`

  return (
    <div className="space-y-4">
      <MonitorAvailabilityChart detail={detail} />

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="延迟损失"
          description={(
            <span title={latencyDescription}>最近 {detail.analysisWindowDays} 天</span>
          )}
          actions={(
            <MonitorStatisticToolbar
              label="延迟损失"
              value={latencyStatistic}
              onChange={setLatencyStatistic}
            />
          )}
          bodyClassName="p-4"
        >
          {hasLatency ? (
            <ChartProvider config={latencyChartConfig}>
              <ChartContainer
                config={latencyChartConfig}
                className="aspect-auto h-[248px] w-full"
                role="img"
                aria-label={latencyChartLabel}
              >
                <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                  <ChartGrid />
                  <XAxis
                    dataKey="startTime"
                    tick={chartAxisTick}
                    tickFormatter={(value: string) => formatBucketLabel(
                      value,
                      detail.analysisWindowDays,
                    )}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
                    padding={{ left: 6, right: 6 }}
                  />
                  <YAxis
                    tick={chartAxisTick}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    tickFormatter={(value: number) => `${value}ms`}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={(
                      <ChartTooltipContent
                        indicator="line"
                        labelFormatter={(value) => formatBucketTooltip(String(value))}
                      />
                    )}
                  />
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMilliseconds"
                    stroke="var(--color-gatewayLatencyMilliseconds)"
                    strokeWidth={2.1}
                    dot={pointDotForSeries(
                      data,
                      'gatewayLatencyMilliseconds',
                      'var(--color-gatewayLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                </LineChart>
              </ChartContainer>
            </ChartProvider>
          ) : <ChartEmpty label="当前窗口暂无延迟损失样本" />}
        </ChartCard>

        <ChartCard
          title="速度损失"
          description={(
            <span title={speedDescription}>最近 {detail.analysisWindowDays} 天</span>
          )}
          actions={(
            <MonitorStatisticToolbar
              label="速度损失"
              value={speedStatistic}
              onChange={setSpeedStatistic}
            />
          )}
          bodyClassName="p-4"
        >
          {hasSpeed ? (
            <ChartProvider config={SPEED_LOSS_CHART_CONFIG}>
              <ChartLegendContent
                verticalAlign="top"
                series={SPEED_LOSS_SERIES}
                hiddenKeys={speedVisibility.hiddenKeys}
                onToggle={speedVisibility.toggle}
              />
              <ChartContainer
                config={SPEED_LOSS_CHART_CONFIG}
                className="aspect-auto h-[224px] w-full"
                role="img"
                aria-label={speedChartLabel}
              >
                <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                  <ChartGrid />
                  <XAxis
                    dataKey="startTime"
                    tick={chartAxisTick}
                    tickFormatter={(value: string) => formatBucketLabel(
                      value,
                      detail.analysisWindowDays,
                    )}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
                    padding={{ left: 6, right: 6 }}
                  />
                  <YAxis
                    tick={chartAxisTick}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    tickFormatter={(value: number) => `${value}%`}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={(
                      <ChartTooltipContent
                        indicator="line"
                        labelFormatter={(value) => formatBucketTooltip(String(value))}
                      />
                    )}
                  />
                  {speedVisibility.isVisible('generationSpeedLossPercent') ? (
                    <Line
                      type="monotone"
                      dataKey="generationSpeedLossPercent"
                      stroke="var(--color-generationSpeedLossPercent)"
                      strokeWidth={2}
                      dot={pointDotForSeries(
                        data,
                        'generationSpeedLossPercent',
                        'var(--color-generationSpeedLossPercent)',
                      )}
                      connectNulls={false}
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                  {speedVisibility.isVisible('throughputSpeedLossPercent') ? (
                    <Line
                      type="monotone"
                      dataKey="throughputSpeedLossPercent"
                      stroke="var(--color-throughputSpeedLossPercent)"
                      strokeWidth={1.8}
                      dot={pointDotForSeries(
                        data,
                        'throughputSpeedLossPercent',
                        'var(--color-throughputSpeedLossPercent)',
                      )}
                      connectNulls={false}
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                </LineChart>
              </ChartContainer>
            </ChartProvider>
          ) : <ChartEmpty label="当前窗口暂无速度损失样本" />}
        </ChartCard>
      </div>

      <LatencyDiagnosticDisclosure
        detail={detail}
        data={data}
        statistic={latencyStatistic}
        onStatisticChange={setLatencyStatistic}
      />
    </div>
  )
}
