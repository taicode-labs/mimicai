import { useState, type Dispatch, type SetStateAction } from 'react'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'
import {
  InteractiveChartLegend,
  type ChartLegendSeries,
} from '@root/base/interactive-chart-legend'

import type { RunSample } from '@root/services/mimicai'

const MAX_CHART_ROWS = 500
const AXIS_TICK = { fontSize: 10.5, fill: 'var(--cf-ink-muted)' } as const
const GRID_STROKE = 'var(--cf-line)'

function ChartEmpty(props: { readonly label: string }) {
  return (
    <div className="flex h-[248px] items-center justify-center text-ui-sm text-muted-foreground">
      {props.label}
    </div>
  )
}

interface ReportChartsProps {
  readonly requests: readonly RunSample[]
  readonly formalRequestCount: number
  readonly baselineRequestCount: number
}

function sampleDescription(visible: number, total: number): string {
  if (total === 0) return '暂无请求记录'
  if (total <= MAX_CHART_ROWS) return `共 ${total} 条请求`
  return `共 ${total} 条请求，图表展示最近 ${visible} 条`
}

export function ReportSampleCharts(props: ReportChartsProps) {
  const [hiddenLatencySeries, setHiddenLatencySeries] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [hiddenSpeedSeries, setHiddenSpeedSeries] = useState<ReadonlySet<string>>(
    () => new Set(),
  )

  const baselineRows = props.requests
    .filter((sample) => sample.phase === 'baseline')
    .slice(0, MAX_CHART_ROWS)
  const formalRows = props.requests
    .filter((sample) => sample.phase === 'test')
    .slice(0, MAX_CHART_ROWS)

  const latencyData = [
    ...baselineRows.map((sample) => ({
      label: `探测 ${sample.sequence + 1}`,
      baselineProbeMs: sample.ok ? sample.totalMs : null,
      latencyMs: null,
      gatewayLatencyMs: null,
      baselineLatencyMs: null,
    })),
    ...formalRows.map((sample) => ({
      label: `请求 ${sample.sequence + 1}`,
      baselineProbeMs: null,
      latencyMs: sample.ok ? sample.latencyMs : null,
      gatewayLatencyMs: sample.ok ? sample.gatewayLatencyMs : null,
      baselineLatencyMs: sample.ok ? sample.baselineLatencyMs : null,
    })),
  ]
  const speedData = formalRows.map((sample) => ({
    label: String(sample.sequence + 1),
    generationSpeed: sample.ok ? sample.generationSpeed : null,
    throughputSpeed: sample.ok ? sample.throughputSpeed : null,
  }))

  const hasLatency = latencyData.some((sample) => (
    sample.baselineProbeMs !== null
    || sample.latencyMs !== null
    || sample.gatewayLatencyMs !== null
    || sample.baselineLatencyMs !== null
  ))
  const hasSpeed = speedData.some((sample) => (
    sample.generationSpeed !== null || sample.throughputSpeed !== null
  ))

  const latencyConfig: ChartConfig = {
    baselineProbeMs: { label: '基础探测', color: 'var(--chart-cat-4)' },
    latencyMs: { label: '原始延迟', color: 'var(--chart-cat-1)' },
    gatewayLatencyMs: { label: '网关延迟', color: 'var(--chart-cat-2)' },
    baselineLatencyMs: { label: '基础参考', color: 'var(--chart-cat-4)' },
  }
  const speedConfig: ChartConfig = {
    generationSpeed: { label: '生成速度', color: 'var(--chart-cat-3)' },
    throughputSpeed: { label: '吞吐速度', color: 'var(--chart-cat-5)' },
  }
  const latencySeries: readonly ChartLegendSeries[] = [
    { key: 'baselineProbeMs', label: '基础探测', color: 'var(--chart-cat-4)' },
    { key: 'latencyMs', label: '原始延迟', color: 'var(--chart-cat-1)' },
    { key: 'gatewayLatencyMs', label: '网关延迟', color: 'var(--chart-cat-2)' },
    { key: 'baselineLatencyMs', label: '基础参考', color: 'var(--chart-cat-4)' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeed', label: '生成速度', color: 'var(--chart-cat-3)' },
    { key: 'throughputSpeed', label: '吞吐速度', color: 'var(--chart-cat-5)' },
  ]

  function toggleSeries(
    key: string,
    update: Dispatch<SetStateAction<ReadonlySet<string>>>,
  ) {
    update((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟"
        description={`${sampleDescription(
          latencyData.length,
          props.baselineRequestCount + props.formalRequestCount,
        )} · 基础探测为最小合法响应；网关延迟 = max(0, 原始延迟 - 模拟耗时 - 基础延迟 P50)`}
        bodyClassName="p-4"
        className="xl:col-span-2"
      >
        {hasLatency ? (
          <>
            <InteractiveChartLegend
              series={latencySeries}
              hidden={hiddenLatencySeries}
              onToggle={(key) => toggleSeries(key, setHiddenLatencySeries)}
            />
            <ChartContainer config={latencyConfig} className="aspect-auto h-[248px] w-full">
              <LineChart data={latencyData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={(value) => String(value)}
                      formatter={(value) => `${Number(value).toFixed(1)} ms`}
                    />
                  )}
                />
                {hiddenLatencySeries.has('baselineProbeMs') ? null : (
                  <Line
                    type="monotone"
                    dataKey="baselineProbeMs"
                    stroke="var(--color-baselineProbeMs)"
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                )}
                {hiddenLatencySeries.has('latencyMs') ? null : (
                  <Line
                    type="monotone"
                    dataKey="latencyMs"
                    stroke="var(--color-latencyMs)"
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                )}
                {hiddenLatencySeries.has('gatewayLatencyMs') ? null : (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMs"
                    stroke="var(--color-gatewayLatencyMs)"
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                )}
                {hiddenLatencySeries.has('baselineLatencyMs') ? null : (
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
                )}
              </LineChart>
            </ChartContainer>
          </>
        ) : <ChartEmpty label="暂无延迟样本" />}
      </ChartCard>

      <ChartCard
        title="生成速度与吞吐速度"
        description={`${sampleDescription(formalRows.length, props.formalRequestCount)} · 生成速度按输出 Tokens 计算；吞吐速度按输入 + 输出 Tokens 与生成阶段耗时计算`}
        bodyClassName="p-4"
        className="xl:col-span-2"
      >
        {hasSpeed ? (
          <>
            <InteractiveChartLegend
              series={speedSeries}
              hidden={hiddenSpeedSeries}
              onToggle={(key) => toggleSeries(key, setHiddenSpeedSeries)}
            />
            <ChartContainer config={speedConfig} className="aspect-auto h-[248px] w-full">
              <LineChart data={speedData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={52} />
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={(value) => `正式请求 #${String(value)}`}
                      formatter={(value) => `${Number(value).toFixed(1)} tok/s`}
                    />
                  )}
                />
                {hiddenSpeedSeries.has('generationSpeed') ? null : (
                  <Line
                    type="monotone"
                    dataKey="generationSpeed"
                    stroke="var(--color-generationSpeed)"
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                )}
                {hiddenSpeedSeries.has('throughputSpeed') ? null : (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeed"
                    stroke="var(--color-throughputSpeed)"
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                )}
              </LineChart>
            </ChartContainer>
          </>
        ) : <ChartEmpty label="暂无速度样本" />}
      </ChartCard>
    </div>
  )
}
