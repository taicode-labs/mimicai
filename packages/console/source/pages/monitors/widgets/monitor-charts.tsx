import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'

import type { MonitorDetail } from '@root/services/mimicai'

const AXIS_TICK = { fontSize: 10.5, fill: 'var(--cf-ink-muted)' } as const
const GRID_STROKE = 'var(--cf-line)'

function ChartEmpty(props: { readonly label: string }) {
  return (
    <div className="flex h-[248px] items-center justify-center text-ui-sm text-muted-foreground">
      {props.label}
    </div>
  )
}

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

export function MonitorCharts(props: { readonly detail: MonitorDetail }) {
  const { detail } = props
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

  const hasBaseline = data.some((item) => item.baselineLatencyMs !== null)
  const hasLatency = data.some((item) => (
    item.latencyMs !== null || item.gatewayLatencyMs !== null || item.baselineLatencyMs !== null
  ))
  const hasSpeed = data.some((item) => (
    item.generationSpeed !== null || item.throughputSpeed !== null
  ))
  const hasSuccess = data.some((item) => item.successRate !== null)

  const baselineConfig: ChartConfig = {
    baselineLatencyMs: { label: '基础延迟 P50', color: 'var(--chart-cat-4)' },
  }
  const latencyConfig: ChartConfig = {
    latencyMs: { label: '原始延迟均值', color: 'var(--chart-cat-1)' },
    gatewayLatencyMs: { label: '网关真实延迟均值', color: 'var(--chart-cat-2)' },
    baselineLatencyMs: { label: '基础延迟 P50', color: 'var(--chart-cat-4)' },
  }
  const speedConfig: ChartConfig = {
    generationSpeed: { label: '生成速度均值', color: 'var(--chart-cat-3)' },
    throughputSpeed: { label: '吞吐速度均值', color: 'var(--chart-cat-5)' },
  }
  const successConfig: ChartConfig = {
    successRate: { label: '成功率', color: 'var(--chart-cat-2)' },
  }
  const tooltipLabel = (value: unknown): string => {
    const index = data.findIndex((item) => item.label === String(value))
    return index < 0 ? String(value) : formatBucketTooltip(data[index]?.startTime ?? '', detail.analysisWindowDays)
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="基础延迟探测"
        description={`最近 ${detail.analysisWindowDays} 天 · 每个时间桶的成功基础探测 P50`}
        bodyClassName="p-4"
      >
        {hasBaseline ? (
          <ChartContainer config={baselineConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={tooltipLabel}
                    formatter={(value) => `${Number(value).toFixed(1)} ms`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="baselineLatencyMs"
                stroke="var(--color-baselineLatencyMs)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="当前窗口暂无基础延迟探测" />}
      </ChartCard>

      <ChartCard
        title="延迟校正曲线"
        description="网关真实延迟 = max(0, 原始延迟 - 模拟耗时 - 基础延迟 P50)"
        bodyClassName="p-4"
      >
        {hasLatency ? (
          <ChartContainer config={latencyConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={tooltipLabel}
                    formatter={(value) => `${Number(value).toFixed(1)} ms`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="latencyMs"
                stroke="var(--color-latencyMs)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
              <Line
                type="monotone"
                dataKey="gatewayLatencyMs"
                stroke="var(--color-gatewayLatencyMs)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
              <Line
                type="monotone"
                dataKey="baselineLatencyMs"
                stroke="var(--color-baselineLatencyMs)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="当前窗口暂无正式延迟样本" />}
      </ChartCard>

      <ChartCard
        title="生成速度与吞吐速度"
        description="生成速度仅计算生成阶段；吞吐速度按完整端到端耗时计算"
        bodyClassName="p-4"
      >
        {hasSpeed ? (
          <ChartContainer config={speedConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={52} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={tooltipLabel}
                    formatter={(value) => `${Number(value).toFixed(1)} tok/s`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="generationSpeed"
                stroke="var(--color-generationSpeed)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
              <Line
                type="monotone"
                dataKey="throughputSpeed"
                stroke="var(--color-throughputSpeed)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="当前窗口暂无速度样本" />}
      </ChartCard>

      <ChartCard
        title="采样成功率"
        description="仅统计正式样本，基础探测单独计数"
        bodyClassName="p-4"
      >
        {hasSuccess ? (
          <ChartContainer config={successConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis
                domain={[0, 100]}
                tick={AXIS_TICK}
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
                    formatter={(value) => `${Number(value).toFixed(1)}%`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="successRate"
                stroke="var(--color-successRate)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="当前窗口暂无正式样本" />}
      </ChartCard>
    </div>
  )
}
