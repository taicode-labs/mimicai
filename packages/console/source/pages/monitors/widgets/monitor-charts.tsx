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
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import {
  LATENCY_LOSS_CHART_CONFIG,
  LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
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

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail } = props
  const latencyVisibility = useChartSeriesVisibility(
    LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const speedVisibility = useChartSeriesVisibility(
    SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
    gatewayLatencyMilliseconds: bucket.attribution.gatewayLatency.averageMilliseconds,
    gatewayEmptyLatencyMilliseconds: bucket.attribution.gatewayEmptyLatency.averageMilliseconds,
    gatewayPayloadLatencyMilliseconds: bucket.attribution.gatewayPayloadLatency.averageMilliseconds,
    mimicaiServiceLatencyMilliseconds: bucket.attribution.mimicaiServiceLatency.averageMilliseconds,
    generationSpeedLossPercent: ratioPercent(bucket.attribution.generationSpeedLoss.average),
    throughputSpeedLossPercent: ratioPercent(bucket.attribution.throughputSpeedLoss.average),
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
  const scope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope,
    series: LATENCY_LOSS_SERIES,
    config: LATENCY_LOSS_CHART_CONFIG,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '速度损失图',
    scope,
    series: SPEED_LOSS_SERIES,
    config: SPEED_LOSS_CHART_CONFIG,
    isVisible: speedVisibility.isVisible,
  })

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟损失"
        description={`最近 ${detail.analysisWindowDays} 天 · 同一对照组内并发测量；正值表示增加延迟`}
        bodyClassName="p-4"
      >
        {hasLatency ? (
          <ChartProvider config={LATENCY_LOSS_CHART_CONFIG}>
            <ChartLegendContent
              verticalAlign="top"
              series={LATENCY_LOSS_SERIES}
              hiddenKeys={latencyVisibility.hiddenKeys}
              onToggle={latencyVisibility.toggle}
            />
            <ChartContainer
              config={LATENCY_LOSS_CHART_CONFIG}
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
        description={`最近 ${detail.analysisWindowDays} 天 · 相对模拟基准；正值表示变慢`}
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
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeedLossPercent') ? (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeedLossPercent"
                    stroke="var(--color-throughputSpeedLossPercent)"
                    strokeWidth={1.6}
                    dot={pointDotForSeries(
                      data,
                      'throughputSpeedLossPercent',
                      'var(--color-throughputSpeedLossPercent)',
                    )}
                    connectNulls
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
