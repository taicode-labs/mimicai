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

function sparsePointDot(
  data: ReadonlyArray<Record<string, unknown>>,
  key: string,
  color: string,
): { readonly r: number; readonly fill: string; readonly strokeWidth: number } | false {
  const points = data.reduce((count, item) => (
    item[key] === null || item[key] === undefined ? count : count + 1
  ), 0)
  return points > 0 && points <= 1
    ? { r: 3, fill: color, strokeWidth: 0 }
    : false
}

export function MonitorCharts(props: {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
}) {
  const { detail, labels } = props
  const latencyVisibility = useChartSeriesVisibility()
  const speedVisibility = useChartSeriesVisibility()
  const successVisibility = useChartSeriesVisibility()
  const data = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    label: formatBucketLabel(bucket.startTime, detail.analysisWindowDays),
    baselineLatencyMs: bucket.baselineP50Ms,
    latencyMs: bucket.latencyAvgMs,
    gatewayLatencyMs: bucket.gatewayLatencyAvgMs,
    generationSpeed: bucket.generationSpeedAvg,
    throughputSpeed: bucket.throughputSpeedAvg,
    successRate: bucket.total === 0 ? null : Math.round(bucket.successRate * 10_000) / 100,
    total: bucket.total,
  }))

  const hasLatency = data.some((item) => (
    item.latencyMs !== null || item.gatewayLatencyMs !== null || item.baselineLatencyMs !== null
  ))
  const hasSpeed = data.some((item) => (
    item.generationSpeed !== null || item.throughputSpeed !== null
  ))
  const hasSuccess = data.some((item) => item.successRate !== null)

  const latencyConfig: ChartConfig = {
    baselineLatencyMs: {
      label: '基础延迟 P50',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
    latencyMs: {
      label: `${labels.latencyLabel}均值`,
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayLatencyMs: {
      label: '网关真实延迟均值',
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
  const speedConfig: ChartConfig = {
    generationSpeed: {
      label: '生成速度均值',
      color: 'var(--chart-cat-3)',
      unit: labels.speedUnit,
      fractionDigits: 1,
    },
    throughputSpeed: {
      label: '吞吐速度均值',
      color: 'var(--chart-cat-5)',
      unit: labels.speedUnit,
      fractionDigits: 1,
    },
  }
  const successConfig: ChartConfig = {
    successRate: {
      label: '采样成功率',
      color: 'var(--chart-cat-2)',
      unit: '%',
      fractionDigits: 1,
    },
  }
  const latencySeries: readonly ChartLegendSeries[] = [
    { key: 'baselineLatencyMs' },
    { key: 'latencyMs' },
    { key: 'gatewayLatencyMs' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeed' },
    { key: 'throughputSpeed' },
  ]
  const successSeries: readonly ChartLegendSeries[] = [
    { key: 'successRate' },
  ]
  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0 ? String(value) : formatBucketTooltip(data[index]?.startTime ?? '', detail.analysisWindowDays)
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟"
        description={`最近 ${detail.analysisWindowDays} 天 · 网关真实延迟 = max(0, ${labels.latencyLabel} - 模拟耗时 - 基础延迟)`}
        bodyClassName="p-4"
        className="xl:col-span-2"
      >
        {hasLatency ? (
          <ChartProvider config={latencyConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={latencySeries}
              hiddenKeys={latencyVisibility.hiddenKeys}
              onToggle={latencyVisibility.toggle}
            />
            <ChartContainer config={latencyConfig} className="aspect-auto h-[248px] w-full">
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
                {latencyVisibility.isVisible('gatewayLatencyMs') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMs"
                    stroke="var(--color-gatewayLatencyMs)"
                    strokeWidth={1.75}
                    dot={sparsePointDot(data, 'gatewayLatencyMs', 'var(--color-gatewayLatencyMs)')}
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
        title="生成速度与吞吐速度"
        description={`生成速度 = 输出 ${labels.usageLabel} / 生成耗时；吞吐速度 =（输入 + 输出 ${labels.usageLabel}）/ 生成耗时`}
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
            <ChartContainer config={speedConfig} className="aspect-auto h-[248px] w-full">
              <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={52} />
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
                    type="monotone"
                    dataKey="generationSpeed"
                    stroke="var(--color-generationSpeed)"
                    strokeWidth={1.75}
                    dot={sparsePointDot(data, 'generationSpeed', 'var(--color-generationSpeed)')}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeed') ? (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeed"
                    stroke="var(--color-throughputSpeed)"
                    strokeWidth={1.75}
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

      <ChartCard
        title="采样成功率"
        description="仅统计正式样本，基础探测单独计数"
        bodyClassName="p-4"
      >
        {hasSuccess ? (
          <ChartProvider config={successConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={successSeries}
              hiddenKeys={successVisibility.hiddenKeys}
              onToggle={successVisibility.toggle}
            />
            <ChartContainer config={successConfig} className="aspect-auto h-[248px] w-full">
              <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis
                  domain={[0, 100]}
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  width={44}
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
                {successVisibility.isVisible('successRate') ? (
                  <Line
                    type="monotone"
                    dataKey="successRate"
                    stroke="var(--color-successRate)"
                    strokeWidth={1.75}
                    dot={sparsePointDot(data, 'successRate', 'var(--color-successRate)')}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label="当前窗口暂无正式样本" />}
      </ChartCard>
    </div>
  )
}
