import { Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartEmpty,
  ChartGrid,
  ChartContainer,
  ChartLegendContent,
  ChartProvider,
  ChartTooltip,
  ChartTooltipContent,
  chartAxisTick,
  useChartSeriesVisibility,
  type ChartConfig,
  type ChartLegendSeries,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import type { MeasurementLabels } from '@root/measurement'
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

interface MonitorChartsProps {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
}

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail, labels } = props
  const latencyVisibility = useChartSeriesVisibility(['latencyMilliseconds'])
  const speedVisibility = useChartSeriesVisibility()
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
    baselineLatencyMilliseconds: bucket.baselineP50Milliseconds,
    latencyMilliseconds: bucket.latencyAverageMilliseconds,
    gatewayLatencyMilliseconds: bucket.attribution.gatewayLatency.averageMilliseconds,
    generationSpeedLossPercent: bucket.attribution.generationSpeedLoss.average === null
      ? null
      : bucket.attribution.generationSpeedLoss.average * 100,
    throughputSpeedLossPercent: bucket.attribution.throughputSpeedLoss.average === null
      ? null
      : bucket.attribution.throughputSpeedLoss.average * 100,
  }))

  const hasLatency = hasSeriesValues(data, 'latencyMilliseconds')
    || hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(data, 'baselineLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')

  const latencyConfig: ChartConfig = {
    gatewayLatencyMilliseconds: {
      label: '延迟损失',
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    latencyMilliseconds: {
      label: `实测${labels.latencyLabel}`,
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
    baselineLatencyMilliseconds: {
      label: '基础探测延迟',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
  const speedConfig: ChartConfig = {
    generationSpeedLossPercent: {
      label: '生成速度损失',
      color: 'var(--chart-cat-1)',
      unit: '%',
      fractionDigits: 2,
    },
    throughputSpeedLossPercent: {
      label: '吞吐速度损失',
      color: 'var(--chart-cat-5)',
      unit: '%',
      fractionDigits: 2,
    },
  }
  const latencySeries: readonly ChartLegendSeries[] = [
    { key: 'gatewayLatencyMilliseconds' },
    { key: 'latencyMilliseconds' },
    { key: 'baselineLatencyMilliseconds' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeedLossPercent' },
    { key: 'throughputSpeedLossPercent' },
  ]
  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0 ? String(value) : formatBucketTooltip(data[index]?.startTime ?? '', detail.analysisWindowDays)
  }
  const scope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope,
    series: latencySeries,
    config: latencyConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '速度损失图',
    scope,
    series: speedSeries,
    config: speedConfig,
    isVisible: speedVisibility.isVisible,
  })

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟损失"
        description={`最近 ${detail.analysisWindowDays} 天 · 已扣除模拟耗时与对应基础探测`}
        bodyClassName="p-4"
      >
        {hasLatency ? (
          <ChartProvider config={latencyConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={latencySeries}
              hiddenKeys={latencyVisibility.hiddenKeys}
              onToggle={latencyVisibility.toggle}
            />
            <ChartContainer
              config={latencyConfig}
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
                <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={44} />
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
                    strokeWidth={2}
                    dot={pointDotForSeries(
                      data,
                      'gatewayLatencyMilliseconds',
                      'var(--color-gatewayLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('latencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="latencyMilliseconds"
                    stroke="var(--color-latencyMilliseconds)"
                    strokeWidth={1.75}
                    dot={pointDotForSeries(
                      data,
                      'latencyMilliseconds',
                      'var(--color-latencyMilliseconds)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('baselineLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="baselineLatencyMilliseconds"
                    stroke="var(--color-baselineLatencyMilliseconds)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={pointDotForSeries(
                      data,
                      'baselineLatencyMilliseconds',
                      'var(--color-baselineLatencyMilliseconds)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label="当前窗口暂无延迟样本" />}
      </ChartCard>

      <ChartCard
        title="速度损失"
        description={`最近 ${detail.analysisWindowDays} 天 · 相对模拟基准；正值表示变慢`}
        bodyClassName="p-4"
      >
        {hasSpeed ? (
          <ChartProvider config={speedConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={speedSeries}
              hiddenKeys={speedVisibility.hiddenKeys}
              onToggle={speedVisibility.toggle}
            />
            <ChartContainer
              config={speedConfig}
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
                    strokeWidth={1.5}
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
