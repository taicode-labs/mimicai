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

function sparsePointDot(data: ReadonlyArray<Record<string, unknown>>, key: string, color: string): { readonly r: number; readonly fill: string; readonly strokeWidth: number } | false {
  const points = data.reduce((count, item) => (
    item[key] === null || item[key] === undefined ? count : count + 1
  ), 0)
  return points > 0 && points <= 1
    ? { r: 3, fill: color, strokeWidth: 0 }
    : false
}

interface MonitorChartsProps {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
}

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail, labels } = props
  const latencyVisibility = useChartSeriesVisibility(['latencyMs'])
  const speedVisibility = useChartSeriesVisibility()
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
    baselineLatencyMs: bucket.baselineP50Ms,
    latencyMs: bucket.latencyAvgMs,
    gatewayLatencyMs: bucket.gatewayLatencyAvgMs,
    generationSpeed: bucket.generationSpeedAvg,
    expectedGenerationSpeed: detail.expectedGenerationSpeed,
    throughputSpeed: bucket.throughputSpeedAvg,
  }))

  const hasLatency = data.some((item) => (
    item.latencyMs !== null || item.gatewayLatencyMs !== null || item.baselineLatencyMs !== null
  ))
  const hasSpeed = data.some((item) => (
    item.generationSpeed !== null || item.throughputSpeed !== null
  ))

  const latencyConfig: ChartConfig = {
    gatewayLatencyMs: {
      label: '网关额外延迟',
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    latencyMs: {
      label: `实测${labels.latencyLabel}`,
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
    baselineLatencyMs: {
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
    { key: 'gatewayLatencyMs' },
    { key: 'latencyMs' },
    { key: 'baselineLatencyMs' },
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
                {latencyVisibility.isVisible('gatewayLatencyMs') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMs"
                    stroke="var(--color-gatewayLatencyMs)"
                    strokeWidth={2}
                    dot={sparsePointDot(data, 'gatewayLatencyMs', 'var(--color-gatewayLatencyMs)')}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('latencyMs') ? (
                  <Line
                    type="monotone"
                    dataKey="latencyMs"
                    stroke="var(--color-latencyMs)"
                    strokeWidth={1.75}
                    dot={sparsePointDot(data, 'latencyMs', 'var(--color-latencyMs)')}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('baselineLatencyMs') ? (
                  <Line
                    type="monotone"
                    dataKey="baselineLatencyMs"
                    stroke="var(--color-baselineLatencyMs)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={sparsePointDot(data, 'baselineLatencyMs', 'var(--color-baselineLatencyMs)')}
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
                    dot={sparsePointDot(data, 'generationSpeed', 'var(--color-generationSpeed)')}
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
                    dot={sparsePointDot(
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
                    dot={sparsePointDot(data, 'throughputSpeed', 'var(--color-throughputSpeed)')}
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
