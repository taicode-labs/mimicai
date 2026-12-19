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
  ToggleGroup,
  ToggleGroupItem,
  useChartSeriesVisibility,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import {
  LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
  latencyLossChartConfig,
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

const STATISTIC_OPTIONS = [
  { value: 'average', label: '均值' },
  { value: 'p90', label: 'P90' },
  { value: 'p95', label: 'P95' },
  { value: 'p99', label: 'P99' },
] as const

type MetricStatistic = (typeof STATISTIC_OPTIONS)[number]['value']

const STATISTIC_LABELS: Record<MetricStatistic, string> = {
  average: '均值',
  p90: 'P90',
  p95: 'P95',
  p99: 'P99',
}

const STATISTIC_VALUES = new Set<string>(
  STATISTIC_OPTIONS.map((option) => option.value),
)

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

interface StatisticToggleProps {
  readonly label: string
  readonly value: MetricStatistic
  readonly onChange: (value: MetricStatistic) => void
}

function StatisticToggle(props: StatisticToggleProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={0}
      variant="outline"
      size="sm"
      aria-label={`${props.label}统计口径`}
      onValueChange={(next) => {
        if (STATISTIC_VALUES.has(next)) {
          props.onChange(next as MetricStatistic)
        }
      }}
    >
      {STATISTIC_OPTIONS.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={`${props.label}${option.label}`}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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
  const latencyVisibility = useChartSeriesVisibility(
    LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const speedVisibility = useChartSeriesVisibility(
    SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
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
    || hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')

  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0
      ? String(value)
      : formatBucketTooltip(
          data[index]?.startTime ?? '',
          detail.analysisWindowDays,
        )
  }
  const latencyScope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶，${STATISTIC_LABELS[latencyStatistic]}`
  const speedScope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶，${STATISTIC_LABELS[speedStatistic]}`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope: latencyScope,
    series: LATENCY_LOSS_SERIES,
    config: latencyChartConfig,
    isVisible: latencyVisibility.isVisible,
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
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟损失"
        description={(
          <span title={latencyDescription}>最近 {detail.analysisWindowDays} 天</span>
        )}
        actions={(
          <StatisticToggle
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
              series={LATENCY_LOSS_SERIES}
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
                {latencyVisibility.isVisible('gatewayLatencyMilliseconds') ? (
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
          <StatisticToggle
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
  )
}
