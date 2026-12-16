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
    generationSpeed: bucket.generationSpeedAverage,
    expectedGenerationSpeed: bucket.attribution.plan.generationSpeedAverage,
    throughputSpeed: bucket.throughputSpeedAverage,
  }))

  const hasLatency = hasSeriesValues(data, 'latencyMilliseconds')
    || hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(data, 'baselineLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeed')
    || hasSeriesValues(data, 'throughputSpeed')

  const latencyConfig: ChartConfig = {
    gatewayLatencyMilliseconds: {
      label: '网关额外延迟',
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
    generationSpeed: {
      label: '实测生成速度',
      color: 'var(--chart-cat-1)',
      unit: labels.speedUnit,
      fractionDigits: 1,
    },
    expectedGenerationSpeed: {
      label: '模拟基准速度',
      color: 'var(--chart-cat-4)',
      unit: labels.speedUnit,
      fractionDigits: 1,
    },
    throughputSpeed: {
      label: '吞吐速度',
      color: 'var(--chart-cat-5)',
      unit: labels.speedUnit,
      fractionDigits: 1,
    },
  }
  const latencySeries: readonly ChartLegendSeries[] = [
    { key: 'gatewayLatencyMilliseconds' },
    { key: 'latencyMilliseconds' },
    { key: 'baselineLatencyMilliseconds' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeed' },
    { key: 'expectedGenerationSpeed' },
    { key: 'throughputSpeed' },
  ]
  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0 ? String(value) : formatBucketTooltip(data[index]?.startTime ?? '', detail.analysisWindowDays)
  }
  const scope = `最近 ${detail.analysisWindowDays} 天，${data.length} 个时间桶`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟对比图',
    scope,
    series: latencySeries,
    config: latencyConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '生成与吞吐速度图',
    scope,
    series: speedSeries,
    config: speedConfig,
    isVisible: speedVisibility.isVisible,
  })

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟对比"
        description={`最近 ${detail.analysisWindowDays} 天 · 网关额外延迟已扣除对应基础探测`}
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
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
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
        title="生成与吞吐速度"
        description={`最近 ${detail.analysisWindowDays} 天 · 生成速度、模拟基准与吞吐速度`}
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
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis
                  yAxisId="generation"
                  tick={{ ...chartAxisTick, fill: 'var(--color-generationSpeed)' }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                {speedVisibility.isVisible('throughputSpeed') ? (
                  <YAxis
                    yAxisId="throughput"
                    orientation="right"
                    tick={chartAxisTick}
                    tickLine={false}
                    axisLine={false}
                    width={58}
                  />
                ) : null}
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={tooltipLabel}
                    />
                  )}
                />
                {speedVisibility.isVisible('generationSpeed') ? (
                  <Line
                    yAxisId="generation"
                    type="monotone"
                    dataKey="generationSpeed"
                    stroke="var(--color-generationSpeed)"
                    strokeWidth={2}
                    dot={pointDotForSeries(data, 'generationSpeed', 'var(--color-generationSpeed)')}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('expectedGenerationSpeed') ? (
                  <Line
                    yAxisId="generation"
                    type="monotone"
                    dataKey="expectedGenerationSpeed"
                    stroke="var(--color-expectedGenerationSpeed)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={pointDotForSeries(
                      data,
                      'expectedGenerationSpeed',
                      'var(--color-expectedGenerationSpeed)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeed') ? (
                  <Line
                    yAxisId="throughput"
                    type="monotone"
                    dataKey="throughputSpeed"
                    stroke="var(--color-throughputSpeed)"
                    strokeWidth={1.5}
                    dot={pointDotForSeries(data, 'throughputSpeed', 'var(--color-throughputSpeed)')}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label="当前窗口暂无速度样本" />}
      </ChartCard>
    </div>
  )
}
