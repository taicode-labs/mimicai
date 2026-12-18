import { useState } from 'react'
import { Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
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
  ToggleGroup,
  ToggleGroupItem,
  type ChartConfig,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import {
  MONITOR_LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  MONITOR_LATENCY_LOSS_SERIES,
  MONITOR_SPEED_LOSS_CHART_CONFIG,
  MONITOR_SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  MONITOR_SPEED_LOSS_SERIES,
  monitorLatencyLossChartConfig,
} from '@root/base/measurement-chart-config'
import type { MonitorDetail } from '@root/services/mimicai'

function formatBucketLabel(value: string, windowDays: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (windowDays <= 3) {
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

function formatBucketTooltip(value: string, windowDays: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(windowDays > 3 ? { second: '2-digit' } : {}),
  })
}

function ratioPercent(value: number | null): number | null {
  return value === null ? null : value * 100
}

interface MonitorChartsProps {
  readonly detail: MonitorDetail
}

type PercentileStatistic = 'p50' | 'p95'

const LATENCY_P50_SERIES = MONITOR_LATENCY_LOSS_SERIES.filter(
  (series) => series.key !== 'gatewayLatencyP95Milliseconds',
)
const LATENCY_P95_SERIES = [
  { key: 'gatewayLatencyP95Milliseconds' },
] as const
const SPEED_P50_SERIES = MONITOR_SPEED_LOSS_SERIES.filter(
  (series) => !series.key.endsWith('P95Percent'),
)
const SPEED_P95_SERIES = MONITOR_SPEED_LOSS_SERIES.filter(
  (series) => series.key.endsWith('P95Percent'),
)

function withoutPercentileSuffix(config: ChartConfig): ChartConfig {
  return Object.fromEntries(
    Object.entries(config).map(([key, value]) => [
      key,
      {
        ...value,
        label: typeof value.label === 'string'
          ? value.label.replace(/ P(?:50|95)$/, '')
          : value.label,
      },
    ]),
  ) as ChartConfig
}

interface PercentileToggleProps {
  readonly label: string
  readonly value: PercentileStatistic
  readonly onChange: (value: PercentileStatistic) => void
}

function PercentileToggle(props: PercentileToggleProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={0}
      variant="outline"
      size="sm"
      aria-label={`${props.label}统计口径`}
      onValueChange={(next) => {
        if (next === 'p50' || next === 'p95') props.onChange(next)
      }}
    >
      <ToggleGroupItem value="p50" aria-label={`${props.label} P50`}>P50</ToggleGroupItem>
      <ToggleGroupItem value="p95" aria-label={`${props.label} P95`}>P95</ToggleGroupItem>
    </ToggleGroup>
  )
}

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail } = props
  const [latencyStatistic, setLatencyStatistic] = useState<PercentileStatistic>('p50')
  const [speedStatistic, setSpeedStatistic] = useState<PercentileStatistic>('p50')
  const gatewayName = detail.experimentSpecification.gatewayEndpoint.gatewayName
  const latencyChartConfig = withoutPercentileSuffix(
    monitorLatencyLossChartConfig(gatewayName),
  )
  const speedChartConfig = withoutPercentileSuffix(MONITOR_SPEED_LOSS_CHART_CONFIG)
  const latencySeries = latencyStatistic === 'p50'
    ? LATENCY_P50_SERIES
    : LATENCY_P95_SERIES
  const speedSeries = speedStatistic === 'p50'
    ? SPEED_P50_SERIES
    : SPEED_P95_SERIES
  const latencyVisibility = useChartSeriesVisibility(
    MONITOR_LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const speedVisibility = useChartSeriesVisibility(
    MONITOR_SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
    gatewayLatencyP50Milliseconds: bucket.attribution.gatewayLatency.p50Milliseconds,
    gatewayLatencyP95Milliseconds: bucket.attribution.gatewayLatency.p95Milliseconds,
    gatewayEmptyLatencyMilliseconds: bucket.attribution.gatewayEmptyLatency.p50Milliseconds,
    gatewayPayloadLatencyMilliseconds: bucket.attribution.gatewayPayloadLatency.p50Milliseconds,
    mimicaiServiceLatencyMilliseconds: bucket.attribution.mimicaiServiceLatency.p50Milliseconds,
    generationSpeedLossP50Percent: ratioPercent(bucket.attribution.generationSpeedLoss.p50),
    generationSpeedLossP95Percent: ratioPercent(bucket.attribution.generationSpeedLoss.p95),
    throughputSpeedLossP50Percent: ratioPercent(bucket.attribution.throughputSpeedLoss.p50),
    throughputSpeedLossP95Percent: ratioPercent(bucket.attribution.throughputSpeedLoss.p95),
  }))

  const hasLatency = hasSeriesValues(data, 'gatewayLatencyP50Milliseconds')
    || hasSeriesValues(data, 'gatewayLatencyP95Milliseconds')
    || hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossP50Percent')
    || hasSeriesValues(data, 'generationSpeedLossP95Percent')
    || hasSeriesValues(data, 'throughputSpeedLossP50Percent')
    || hasSeriesValues(data, 'throughputSpeedLossP95Percent')

  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0
      ? String(value)
      : formatBucketTooltip(
          data[index]?.startTime ?? '',
          detail.analysisWindowDays,
        )
  }
  const scope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope,
    series: latencySeries,
    config: latencyChartConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '速度损失图',
    scope,
    series: speedSeries,
    config: speedChartConfig,
    isVisible: speedVisibility.isVisible,
  })
  const latencyDescription = `最近 ${detail.analysisWindowDays} 天 · 按时间桶汇总 P50/P95；正值表示增加延迟，负值表示快于同批参照`
  const speedDescription = `最近 ${detail.analysisWindowDays} 天 · 按时间桶汇总 P50/P95；正值表示变慢，负值表示变快`

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟损失"
        description={(
          <span title={latencyDescription}>最近 {detail.analysisWindowDays} 天</span>
        )}
        actions={(
          <PercentileToggle
            label="延迟损失"
            value={latencyStatistic}
            onChange={setLatencyStatistic}
          />
        )}
        bodyClassName="p-4"
      >
        {hasLatency ? (
          <ChartProvider config={latencyChartConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={latencySeries}
              hiddenKeys={latencyVisibility.hiddenKeys}
              onToggle={latencyVisibility.toggle}
            />
            <ChartContainer
              config={latencyChartConfig}
              className="aspect-auto h-[248px] w-full"
              role="img"
              aria-label={latencyChartLabel}
            >
              <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis
                  dataKey="label"
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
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
                      labelFormatter={tooltipLabel}
                    />
                  )}
                />
                {latencyVisibility.isVisible('gatewayLatencyP95Milliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyP95Milliseconds"
                    stroke="var(--color-gatewayLatencyP95Milliseconds)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                    dot={pointDotForSeries(
                      data,
                      'gatewayLatencyP95Milliseconds',
                      'var(--color-gatewayLatencyP95Milliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayLatencyP50Milliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyP50Milliseconds"
                    stroke="var(--color-gatewayLatencyP50Milliseconds)"
                    strokeWidth={2.1}
                    dot={pointDotForSeries(
                      data,
                      'gatewayLatencyP50Milliseconds',
                      'var(--color-gatewayLatencyP50Milliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayEmptyLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayEmptyLatencyMilliseconds"
                    stroke="var(--color-gatewayEmptyLatencyMilliseconds)"
                    strokeWidth={1.6}
                    strokeDasharray="4 4"
                    dot={pointDotForSeries(
                      data,
                      'gatewayEmptyLatencyMilliseconds',
                      'var(--color-gatewayEmptyLatencyMilliseconds)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayPayloadLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayPayloadLatencyMilliseconds"
                    stroke="var(--color-gatewayPayloadLatencyMilliseconds)"
                    strokeWidth={1.6}
                    strokeDasharray="2 3"
                    dot={pointDotForSeries(
                      data,
                      'gatewayPayloadLatencyMilliseconds',
                      'var(--color-gatewayPayloadLatencyMilliseconds)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('mimicaiServiceLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="mimicaiServiceLatencyMilliseconds"
                    stroke="var(--color-mimicaiServiceLatencyMilliseconds)"
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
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
        ) : <ChartEmpty label="当前窗口暂无延迟损失样本" />}
      </ChartCard>

      <ChartCard
        title="速度损失"
        description={(
          <span title={speedDescription}>最近 {detail.analysisWindowDays} 天</span>
        )}
        actions={(
          <PercentileToggle
            label="速度损失"
            value={speedStatistic}
            onChange={setSpeedStatistic}
          />
        )}
        bodyClassName="p-4"
      >
        {hasSpeed ? (
          <ChartProvider config={speedChartConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={speedSeries}
              hiddenKeys={speedVisibility.hiddenKeys}
              onToggle={speedVisibility.toggle}
            />
            <ChartContainer
              config={speedChartConfig}
              className="aspect-auto h-[248px] w-full"
              role="img"
              aria-label={speedChartLabel}
            >
              <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis
                  dataKey="label"
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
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
                      labelFormatter={tooltipLabel}
                    />
                  )}
                />
                {speedVisibility.isVisible('generationSpeedLossP95Percent') ? (
                  <Line
                    type="monotone"
                    dataKey="generationSpeedLossP95Percent"
                    stroke="var(--color-generationSpeedLossP95Percent)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                    dot={pointDotForSeries(
                      data,
                      'generationSpeedLossP95Percent',
                      'var(--color-generationSpeedLossP95Percent)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeedLossP95Percent') ? (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeedLossP95Percent"
                    stroke="var(--color-throughputSpeedLossP95Percent)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                    dot={pointDotForSeries(
                      data,
                      'throughputSpeedLossP95Percent',
                      'var(--color-throughputSpeedLossP95Percent)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('generationSpeedLossP50Percent') ? (
                  <Line
                    type="monotone"
                    dataKey="generationSpeedLossP50Percent"
                    stroke="var(--color-generationSpeedLossP50Percent)"
                    strokeWidth={2}
                    dot={pointDotForSeries(
                      data,
                      'generationSpeedLossP50Percent',
                      'var(--color-generationSpeedLossP50Percent)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeedLossP50Percent') ? (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeedLossP50Percent"
                    stroke="var(--color-throughputSpeedLossP50Percent)"
                    strokeWidth={1.8}
                    dot={pointDotForSeries(
                      data,
                      'throughputSpeedLossP50Percent',
                      'var(--color-throughputSpeedLossP50Percent)',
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
  )
}
