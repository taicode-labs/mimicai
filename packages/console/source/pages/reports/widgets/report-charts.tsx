import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@taicode/common-web/ui'

import type { RunSample } from '@root/services/mimicai'

const MAX_CHART_SAMPLES = 500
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
  readonly samples: readonly RunSample[]
}

export function ReportSampleCharts(props: ReportChartsProps) {
  const visibleSamples = props.samples.slice(0, MAX_CHART_SAMPLES)
  const data = visibleSamples.map((sample, position) => ({
    label: String(sample.index),
    position: position + 1,
    ttftMs: sample.ttftMs,
    tps: sample.tps,
    ok: sample.ok,
  }))

  const hasTtft = visibleSamples.some((sample) => sample.ttftMs !== null)
  const hasTps = visibleSamples.some((sample) => sample.tps !== null)

  const ttftConfig: ChartConfig = {
    ttftMs: { label: 'TTFT', color: 'var(--chart-cat-1)' },
  }
  const tpsConfig: ChartConfig = {
    tps: { label: 'TPS', color: 'var(--chart-cat-3)' },
  }

  const description = `最多展示 ${MAX_CHART_SAMPLES} 条样本${props.samples.length > MAX_CHART_SAMPLES ? `（共 ${props.samples.length} 条）` : ''}`

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartCard title="TTFT 样本" description={description} bodyClassName="p-4">
        {hasTtft ? (
          <ChartContainer config={ttftConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(value) => `样本 #${String(value)}`}
                    formatter={(value) => `${Number(value).toFixed(1)} ms`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="ttftMs"
                stroke="var(--color-ttftMs)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="暂无 TTFT 样本" />}
      </ChartCard>

      <ChartCard title="TPS 样本" description={description} bodyClassName="p-4">
        {hasTps ? (
          <ChartContainer config={tpsConfig} className="aspect-auto h-[248px] w-full">
            <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="2 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip
                cursor={false}
                content={(
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(value) => `样本 #${String(value)}`}
                    formatter={(value) => `${Number(value).toFixed(1)} tokens/s`}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="tps"
                stroke="var(--color-tps)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
                activeDot={{ r: 2.5, strokeWidth: 0 }}
              />
            </LineChart>
          </ChartContainer>
        ) : <ChartEmpty label="暂无 TPS 样本" />}
      </ChartCard>
    </div>
  )
}
