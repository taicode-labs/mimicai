import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'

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
  return `共 ${total} 条请求，图表展示前 ${visible} 条`
}

export function ReportSampleCharts(props: ReportChartsProps) {
  const baselineRows = props.requests
    .filter((sample) => sample.phase === 'baseline')
    .slice(0, MAX_CHART_ROWS)
  const formalRows = props.requests
    .filter((sample) => sample.phase === 'test')
    .slice(0, MAX_CHART_ROWS)

  const baselineData = baselineRows.map((sample) => ({
    label: String(sample.sequence + 1),
    latencyMs: sample.ok ? sample.totalMs : null,
  }))
  const latencyData = formalRows.map((sample) => ({
    label: String(sample.sequence + 1),
    latencyMs: sample.ok ? sample.latencyMs : null,
    gatewayLatencyMs: sample.ok ? sample.gatewayLatencyMs : null,
    baselineLatencyMs: sample.ok ? sample.baselineLatencyMs : null,
  }))
  const speedData = formalRows.map((sample) => ({
    label: String(sample.sequence + 1),
    generationSpeed: sample.ok ? sample.generationSpeed : null,
    throughputSpeed: sample.ok ? sample.throughputSpeed : null,
  }))

  const hasBaseline = baselineData.some((sample) => sample.latencyMs !== null)
  const hasLatency = latencyData.some((sample) => (
    sample.latencyMs !== null
    || sample.gatewayLatencyMs !== null
    || sample.baselineLatencyMs !== null
  ))
  const hasSpeed = speedData.some((sample) => (
    sample.generationSpeed !== null || sample.throughputSpeed !== null
  ))

  const baselineConfig: ChartConfig = {
    latencyMs: { label: '基础延迟', color: 'var(--chart-cat-4)' },
  }
  const latencyConfig: ChartConfig = {
    latencyMs: { label: '原始延迟', color: 'var(--chart-cat-1)' },
    gatewayLatencyMs: { label: '网关真实延迟', color: 'var(--chart-cat-2)' },
    baselineLatencyMs: { label: '基础延迟参考', color: 'var(--chart-cat-4)' },
  }
  const speedConfig: ChartConfig = {
    generationSpeed: { label: '生成速度', color: 'var(--chart-cat-3)' },
    throughputSpeed: { label: '吞吐速度', color: 'var(--chart-cat-5)' },
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard
        title="基础延迟探测"
        description={`${sampleDescription(baselineRows.length, props.baselineRequestCount)} · 同协议路径立即返回最小合法响应`}
        bodyClassName="p-4"
      >
        {hasBaseline ? (
          <ChartContainer config={baselineConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={baselineData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(value) => `基础探测 #${String(value)}`}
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
                connectNulls={false}
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="暂无基础延迟探测" />}
      </ChartCard>

      <ChartCard
        title="延迟校正曲线"
        description={`${sampleDescription(formalRows.length, props.formalRequestCount)} · 网关真实延迟 = max(0, 原始延迟 - MimicAI 模拟耗时 - 基础延迟 P50)`}
        bodyClassName="p-4"
      >
        {hasLatency ? (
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
                    labelFormatter={(value) => `正式请求 #${String(value)}`}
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
        ) : <ChartEmpty label="暂无正式请求延迟样本" />}
      </ChartCard>

      <ChartCard
        title="生成速度与吞吐速度"
        description={`${sampleDescription(formalRows.length, props.formalRequestCount)} · 生成速度仅计算生成阶段，吞吐速度按端到端耗时计算`}
        bodyClassName="p-4"
        className="xl:col-span-2"
      >
        {hasSpeed ? (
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
        ) : <ChartEmpty label="暂无速度样本" />}
      </ChartCard>
    </div>
  )
}
