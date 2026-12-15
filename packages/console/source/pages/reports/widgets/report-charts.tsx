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
import type { RunSample } from '@root/services/mimicai'

const MAX_CHART_ROWS = 500

interface ReportChartsProps {
  readonly requests: readonly RunSample[]
  readonly formalRequestCount: number
  readonly baselineRequestCount: number
  readonly labels: MeasurementLabels
}

function sampleDescription(visible: number, total: number): string {
  if (total === 0) return '暂无请求记录'
  if (total <= MAX_CHART_ROWS) return `共 ${total} 条请求`
  return `共 ${total} 条请求，图表展示最近 ${visible} 条`
}

export function ReportSampleCharts(props: ReportChartsProps) {
  const latencyVisibility = useChartSeriesVisibility()
  const speedVisibility = useChartSeriesVisibility()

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
    baselineProbeMs: {
      label: '基础探测延迟',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
    latencyMs: {
      label: props.labels.latencyLabel,
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    gatewayLatencyMs: {
      label: '网关延迟',
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 1,
    },
    baselineLatencyMs: {
      label: '基础延迟参考',
      color: 'var(--chart-cat-4)',
      unit: 'ms',
      fractionDigits: 1,
    },
  }
  const speedConfig: ChartConfig = {
    generationSpeed: {
      label: '生成速度',
      color: 'var(--chart-cat-3)',
      unit: props.labels.speedUnit,
      fractionDigits: 1,
    },
    throughputSpeed: {
      label: '吞吐速度',
      color: 'var(--chart-cat-5)',
      unit: props.labels.speedUnit,
      fractionDigits: 1,
    },
  }
  const latencySeries: readonly ChartLegendSeries[] = [
    { key: 'baselineProbeMs' },
    { key: 'latencyMs' },
    { key: 'gatewayLatencyMs' },
    { key: 'baselineLatencyMs' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeed' },
    { key: 'throughputSpeed' },
  ]

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟"
        description={`${sampleDescription(
          latencyData.length,
          props.baselineRequestCount + props.formalRequestCount,
        )} · 基础探测为最小合法响应；网关延迟 = max(0, ${props.labels.latencyLabel} - 模拟耗时 - 基础延迟)`}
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
              <LineChart data={latencyData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={44} />
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={(value) => String(value)}
                    />
                  )}
                />
                {latencyVisibility.isVisible('baselineProbeMs') ? (
                  <Line
                    type="monotone"
                    dataKey="baselineProbeMs"
                    stroke="var(--color-baselineProbeMs)"
                    strokeWidth={1.75}
                    dot={false}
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
                    dot={false}
                    connectNulls={false}
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayLatencyMs') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMs"
                    stroke="var(--color-gatewayLatencyMs)"
                    strokeWidth={1.75}
                    dot={false}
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
                    dot={false}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label="暂无延迟样本" />}
      </ChartCard>

      <ChartCard
        title="生成速度与吞吐速度"
        description={`${sampleDescription(formalRows.length, props.formalRequestCount)} · 生成速度 = 输出 ${props.labels.usageLabel} / 生成耗时；吞吐速度 =（输入 + 输出 ${props.labels.usageLabel}）/ 生成耗时`}
        bodyClassName="p-4"
        className="xl:col-span-2"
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
              <LineChart data={speedData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis dataKey="label" tick={chartAxisTick} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
                <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={52} />
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={(value) => `正式请求 #${String(value)}`}
                    />
                  )}
                />
                {speedVisibility.isVisible('generationSpeed') ? (
                  <Line
                    type="monotone"
                    dataKey="generationSpeed"
                    stroke="var(--color-generationSpeed)"
                    strokeWidth={1.75}
                    dot={false}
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
                    dot={false}
                    connectNulls
                    activeDot={{ r: 2.5, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label="暂无速度样本" />}
      </ChartCard>
    </div>
  )
}
