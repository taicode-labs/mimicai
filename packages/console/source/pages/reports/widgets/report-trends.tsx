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
  type ChartConfig,
  type ChartLegendSeries,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import type { MeasurementLabels } from '@root/measurement'
import type { RunSample } from '@root/services/mimicai'

interface TrendRow {
  readonly label: string
  readonly phaseLabel: string
  readonly latencyMilliseconds: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly baselineLatencyMilliseconds: number | null
  readonly generationSpeed: number | null
  readonly expectedGenerationSpeed: number | null
  readonly throughputSpeed: number | null
}

interface ReportTrendsProps {
  readonly requests: readonly RunSample[]
  readonly labels: MeasurementLabels
  readonly active: boolean
}

export function ReportTrends(props: ReportTrendsProps) {
  const latencyVisibility = useChartSeriesVisibility(['latencyMilliseconds'])
  const speedVisibility = useChartSeriesVisibility()
  const baselineRequests = props.requests.filter((sample) => sample.phase === 'baseline')
  const formalRequests = props.requests.filter((sample) => sample.phase === 'formal')
  const latencyData: TrendRow[] = [...baselineRequests, ...formalRequests]
    .sort((left, right) => left.sequence - right.sequence)
    .map((sample) => {
      const baseline = sample.phase === 'baseline'
      return {
        label: `#${sample.sequence + 1}`,
        phaseLabel: baseline ? '基础探测' : '正式请求',
        latencyMilliseconds: !baseline && sample.succeeded ? sample.latencyMilliseconds : null,
        gatewayLatencyMilliseconds: !baseline && sample.succeeded
          ? sample.attribution?.gatewayLatencyMilliseconds ?? null
          : null,
        baselineLatencyMilliseconds: baseline && sample.succeeded ? sample.latencyMilliseconds : null,
        generationSpeed: !baseline && sample.succeeded ? sample.generationSpeed : null,
        expectedGenerationSpeed: !baseline && sample.succeeded
          ? sample.attribution?.plannedGenerationSpeed ?? null
          : null,
        throughputSpeed: !baseline && sample.succeeded ? sample.throughputSpeed : null,
      }
    })
  const speedData: TrendRow[] = formalRequests
    .sort((left, right) => left.sequence - right.sequence)
    .map((sample) => ({
      label: `#${sample.sequence + 1}`,
      phaseLabel: '正式请求',
      latencyMilliseconds: null,
      gatewayLatencyMilliseconds: null,
      baselineLatencyMilliseconds: null,
      generationSpeed: sample.succeeded ? sample.generationSpeed : null,
      expectedGenerationSpeed: sample.succeeded
        ? sample.attribution?.plannedGenerationSpeed ?? null
        : null,
      throughputSpeed: sample.succeeded ? sample.throughputSpeed : null,
    }))

  const hasLatency = hasSeriesValues(latencyData, 'latencyMilliseconds')
    || hasSeriesValues(latencyData, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(latencyData, 'baselineLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(speedData, 'generationSpeed')
    || hasSeriesValues(speedData, 'throughputSpeed')
  const emptyLatencyLabel = props.active ? '等待基础探测或正式请求写入' : '本次没有可用的延迟样本'
  const emptySpeedLabel = props.active ? '等待正式请求写入' : '本次没有可用的正式请求样本'

  const latencyConfig: ChartConfig = {
    gatewayLatencyMilliseconds: {
      label: '网关额外延迟',
      color: 'var(--chart-cat-1)',
      unit: 'ms',
      fractionDigits: 1,
    },
    latencyMilliseconds: {
      label: `实测${props.labels.latencyLabel}`,
      color: 'var(--chart-cat-2)',
      unit: 'ms',
      fractionDigits: 0,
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
      unit: props.labels.speedUnit,
      fractionDigits: 1,
    },
    expectedGenerationSpeed: {
      label: '模拟基准速度',
      color: 'var(--chart-cat-4)',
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
    { key: 'gatewayLatencyMilliseconds' },
    { key: 'latencyMilliseconds' },
    { key: 'baselineLatencyMilliseconds' },
  ]
  const speedSeries: readonly ChartLegendSeries[] = [
    { key: 'generationSpeed' },
    { key: 'expectedGenerationSpeed' },
    { key: 'throughputSpeed' },
  ]
  const latencyScope = [
    baselineRequests.length === 0 ? null : `${baselineRequests.length} 条基础探测`,
    `${formalRequests.length} 条正式请求`,
  ].filter((item): item is string => item !== null).join('，')
  const speedScope = `${formalRequests.length} 条正式请求`
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟对比图',
    scope: latencyScope,
    series: latencySeries,
    config: latencyConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '生成与吞吐速度图',
    scope: speedScope,
    series: speedSeries,
    config: speedConfig,
    isVisible: speedVisibility.isVisible,
  })
  const latencyTooltipLabel = (value: unknown): string => {
    const row = latencyData.find((item) => item.label === String(value))
    return row === undefined ? String(value) : `${row.phaseLabel} ${row.label}`
  }
  const speedTooltipLabel = (value: unknown): string => {
    const row = speedData.find((item) => item.label === String(value))
    return row === undefined ? String(value) : `${row.phaseLabel} ${row.label}`
  }

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟对比"
        description="基础探测取自实际探测样本；网关额外延迟已扣除对应基础探测"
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
              <LineChart data={latencyData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis
                  dataKey="label"
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
                />
                <YAxis
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  width={46}
                />
                <ChartTooltip
                  cursor={false}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={latencyTooltipLabel}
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
                      latencyData,
                      'gatewayLatencyMilliseconds',
                      'var(--color-gatewayLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('latencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="latencyMilliseconds"
                    stroke="var(--color-latencyMilliseconds)"
                    strokeWidth={1.9}
                    dot={pointDotForSeries(
                      latencyData,
                      'latencyMilliseconds',
                      'var(--color-latencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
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
                      latencyData,
                      'baselineLatencyMilliseconds',
                      'var(--color-baselineLatencyMilliseconds)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label={emptyLatencyLabel} />}
      </ChartCard>

      <ChartCard
        title="生成与吞吐速度"
        description="对比实测生成速度、模拟基准与吞吐速度；点击图例切换曲线"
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
              <LineChart data={speedData} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                <ChartGrid />
                <XAxis
                  dataKey="label"
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
                />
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
                      labelFormatter={speedTooltipLabel}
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
                    dot={pointDotForSeries(
                      speedData,
                      'generationSpeed',
                      'var(--color-generationSpeed)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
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
                      speedData,
                      'expectedGenerationSpeed',
                      'var(--color-expectedGenerationSpeed)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeed') ? (
                  <Line
                    yAxisId="throughput"
                    type="monotone"
                    dataKey="throughputSpeed"
                    stroke="var(--color-throughputSpeed)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={pointDotForSeries(
                      speedData,
                      'throughputSpeed',
                      'var(--color-throughputSpeed)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label={emptySpeedLabel} />}
      </ChartCard>
    </div>
  )
}
