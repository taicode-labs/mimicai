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
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import {
  LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
  latencyLossChartConfig,
} from '@root/base/measurement-chart-config'
import {
  gatewayEmptyLossLabel,
  gatewayLossLabel,
  gatewayPayloadLossLabel,
} from '@root/measurement'

import type { ReportFormalRequest } from './use-report-formal-requests'

interface TrendRow {
  readonly label: string
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

interface ReportTrendsProps {
  readonly requests: readonly ReportFormalRequest[]
  readonly active: boolean
  readonly gatewayName: string
}

function ratioPercent(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : value * 100
}

export function ReportTrends(props: ReportTrendsProps) {
  const latencyChartConfig = latencyLossChartConfig(props.gatewayName)
  const latencyVisibility = useChartSeriesVisibility(
    LATENCY_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const speedVisibility = useChartSeriesVisibility(
    SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const formalRequests = props.requests
    .filter((sample) => sample.phase === 'formal')
    .sort((left, right) => left.sequence - right.sequence)
  const data: TrendRow[] = formalRequests.map((sample) => {
    const attributed = sample.succeeded
    return {
      label: `#${sample.sequence + 1}`,
      gatewayLatencyMilliseconds: attributed ? sample.gatewayLatencyMilliseconds : null,
      gatewayEmptyLatencyMilliseconds: attributed ? sample.gatewayEmptyLatencyMilliseconds : null,
      gatewayPayloadLatencyMilliseconds: attributed ? sample.gatewayPayloadLatencyMilliseconds : null,
      mimicaiServiceLatencyMilliseconds: attributed ? sample.mimicaiServiceLatencyMilliseconds : null,
      generationSpeedLossPercent: attributed ? ratioPercent(sample.generationSpeedLoss) : null,
      throughputSpeedLossPercent: attributed ? ratioPercent(sample.throughputSpeedLoss) : null,
    }
  })

  const hasLatency = hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')
  const scope = `${formalRequests.length} 条正式请求`
  const emptyLabel = props.active ? '等待正式请求写入' : '暂无可计算的延迟损失'
  const latencyChartLabel = describeVisibleChartSeries({
    title: '延迟损失图',
    scope,
    series: LATENCY_LOSS_SERIES,
    config: latencyChartConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: '速度损失图',
    scope,
    series: SPEED_LOSS_SERIES,
    config: SPEED_LOSS_CHART_CONFIG,
    isVisible: speedVisibility.isVisible,
  })
  const tooltipLabel = (value: unknown): string => `正式请求 ${String(value)}`
  const latencyDescription = `每条正式请求按同批批前双探测测算；${gatewayLossLabel(props.gatewayName)} = ${gatewayEmptyLossLabel(props.gatewayName)} + ${gatewayPayloadLossLabel(props.gatewayName)}；正值表示增加延迟，负值表示快于同批参照`
  const speedDescription = '相对不可变模拟基准计算；正值表示变慢，负值表示快于模拟基准'

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <ChartCard
        title="延迟损失"
        description={(
          <span title={latencyDescription}>按同批批前双探测测算</span>
        )}
        bodyClassName="p-4"
      >
        {hasLatency ? (
          <ChartProvider config={latencyChartConfig}>
            <ChartLegendContent
              verticalAlign="top"
              series={LATENCY_LOSS_SERIES}
              hiddenKeys={latencyVisibility.hiddenKeys}
              onToggle={latencyVisibility.toggle}
            />
            <ChartContainer
              config={latencyChartConfig}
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
                <YAxis
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                  tickFormatter={(value: number) => `${value}ms`}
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
                {latencyVisibility.isVisible('gatewayLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayLatencyMilliseconds"
                    stroke="var(--color-gatewayLatencyMilliseconds)"
                    strokeWidth={2.1}
                    dot={pointDotForSeries(
                      data,
                      'gatewayLatencyMilliseconds',
                      'var(--color-gatewayLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayEmptyLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayEmptyLatencyMilliseconds"
                    stroke="var(--color-gatewayEmptyLatencyMilliseconds)"
                    strokeWidth={1.6}
                    strokeDasharray="4 4"
                    dot={pointDotForSeries(
                      data,
                      'gatewayEmptyLatencyMilliseconds',
                      'var(--color-gatewayEmptyLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('gatewayPayloadLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="gatewayPayloadLatencyMilliseconds"
                    stroke="var(--color-gatewayPayloadLatencyMilliseconds)"
                    strokeWidth={1.6}
                    strokeDasharray="2 3"
                    dot={pointDotForSeries(
                      data,
                      'gatewayPayloadLatencyMilliseconds',
                      'var(--color-gatewayPayloadLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {latencyVisibility.isVisible('mimicaiServiceLatencyMilliseconds') ? (
                  <Line
                    type="monotone"
                    dataKey="mimicaiServiceLatencyMilliseconds"
                    stroke="var(--color-mimicaiServiceLatencyMilliseconds)"
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                    dot={pointDotForSeries(
                      data,
                      'mimicaiServiceLatencyMilliseconds',
                      'var(--color-mimicaiServiceLatencyMilliseconds)',
                    )}
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label={emptyLabel} />}
      </ChartCard>

      <ChartCard
        title="速度损失"
        description={(
          <span title={speedDescription}>相对模拟基准</span>
        )}
        bodyClassName="p-4"
      >
        {hasSpeed ? (
          <ChartProvider config={SPEED_LOSS_CHART_CONFIG}>
            <ChartLegendContent
              verticalAlign="top"
              series={SPEED_LOSS_SERIES}
              hiddenKeys={speedVisibility.hiddenKeys}
              onToggle={speedVisibility.toggle}
            />
            <ChartContainer
              config={SPEED_LOSS_CHART_CONFIG}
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
                    connectNulls={false}
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
                {speedVisibility.isVisible('throughputSpeedLossPercent') ? (
                  <Line
                    type="monotone"
                    dataKey="throughputSpeedLossPercent"
                    stroke="var(--color-throughputSpeedLossPercent)"
                    strokeWidth={1.6}
                    dot={pointDotForSeries(
                      data,
                      'throughputSpeedLossPercent',
                      'var(--color-throughputSpeedLossPercent)',
                    )}
                    connectNulls
                    activeDot={{ r: 2.75, strokeWidth: 0 }}
                  />
                ) : null}
              </LineChart>
            </ChartContainer>
          </ChartProvider>
        ) : <ChartEmpty label={emptyLabel} />}
      </ChartCard>
    </div>
  )
}
