import { useState } from 'react'
import { Line, LineChart, XAxis, YAxis } from 'recharts'

import {
  ChartCard,
  CollapsibleSurface,
} from '@taicode/common-web/components'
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
import { DiagnosticSummaryList } from '@root/base/diagnostic-summary'
import {
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
  latencyLossChartConfig,
} from '@root/base/measurement-chart-config'
import {
  STATISTIC_LABELS,
  type MetricStatistic,
} from '@root/base/monitor-statistic'
import { MonitorStatisticToolbar } from '@root/base/monitor-statistic-toggle'
import {
  mimicaiSelfBenchmarkLabel,
  gatewayEmptyLossLabel,
  gatewayPayloadLossLabel,
} from '@root/measurement'

import { MonitorAvailabilityChart } from './monitor-availability-chart'

import type { MonitorDetail } from '@root/services/mimicai'
import { getActiveLocale, translate } from '@root/locale'

const LATENCY_DIAGNOSTIC_SERIES = LATENCY_LOSS_SERIES.filter((item) => (
  item.key !== 'gatewayLatencyMilliseconds'
  && item.key !== 'gatewayDurationMilliseconds'
))
const PRIMARY_LATENCY_SERIES = LATENCY_LOSS_SERIES.slice(0, 2)

interface LatencyChartDatum {
  readonly startTime: string
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

function formatBucketLabel(value: string, windowDays: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (windowDays <= 7) {
    return date.toLocaleString(getActiveLocale(), {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  return date.toLocaleDateString(getActiveLocale(), {
    month: '2-digit',
    day: '2-digit',
  })
}

function formatBucketTooltip(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(getActiveLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function ratioPercent(value: number | null): number | null {
  return value === null ? null : value * 100
}

interface DurationDistributionValues {
  readonly averageMilliseconds: number | null
  readonly p90Milliseconds: number | null
  readonly p95Milliseconds: number | null
  readonly p99Milliseconds: number | null
}

interface RatioDistributionValues {
  readonly average: number | null
  readonly p90: number | null
  readonly p95: number | null
  readonly p99: number | null
}

function durationValue(distribution: DurationDistributionValues, statistic: MetricStatistic): number | null {
  switch (statistic) {
    case 'average':
      return distribution.averageMilliseconds
    case 'p90':
      return distribution.p90Milliseconds
    case 'p95':
      return distribution.p95Milliseconds
    case 'p99':
      return distribution.p99Milliseconds
  }
}

function ratioValue(distribution: RatioDistributionValues, statistic: MetricStatistic): number | null {
  switch (statistic) {
    case 'average':
      return distribution.average
    case 'p90':
      return distribution.p90
    case 'p95':
      return distribution.p95
    case 'p99':
      return distribution.p99
  }
}

interface LatencyDiagnosticPanelProps {
  readonly detail: MonitorDetail
  readonly data: readonly LatencyChartDatum[]
  readonly statistic: MetricStatistic
}

function LatencyDiagnosticPanel(props: LatencyDiagnosticPanelProps) {
  const { detail, data, statistic } = props
  const gatewayName = detail.experimentSpecification.gatewayEndpoint.gatewayName
  const chartConfig = latencyLossChartConfig(gatewayName)
  const visibility = useChartSeriesVisibility()
  const attribution = detail.summary.attribution
  const hasDiagnostics = hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const scope = translate("最近 {value0} 天，{value1} 个时间桶，{value2}", { value0: (detail.analysisWindowDays), value1: (data.length), value2: (STATISTIC_LABELS[statistic]) })
  const chartLabel = describeVisibleChartSeries({
    title: translate("延迟拆分诊断图"),
    scope,
    series: LATENCY_DIAGNOSTIC_SERIES,
    config: chartConfig,
    isVisible: visibility.isVisible,
  })

  return (
    <div className="space-y-3">
      <DiagnosticSummaryList
        items={[
          {
            key: 'gateway-empty',
            label: gatewayEmptyLossLabel(gatewayName),
            description: translate("经目标网关的空任务探测耗时，减去同批 MimicAI 自测探测耗时"),
            color: 'var(--chart-cat-2)',
            p50: attribution.gatewayEmptyLatency.p50Milliseconds,
            average: attribution.gatewayEmptyLatency.averageMilliseconds,
            p95: attribution.gatewayEmptyLatency.p95Milliseconds,
          },
          {
            key: 'gateway-payload',
            label: gatewayPayloadLossLabel(gatewayName),
            description: translate("正式请求延迟，减去模拟耗时和同批经目标网关空任务探测耗时；正值表示增加延迟，负值表示更快"),
            color: 'var(--chart-cat-3)',
            p50: attribution.gatewayPayloadLatency.p50Milliseconds,
            average: attribution.gatewayPayloadLatency.averageMilliseconds,
            p95: attribution.gatewayPayloadLatency.p95Milliseconds,
          },
          {
            key: 'mimicai-baseline',
            label: mimicaiSelfBenchmarkLabel(),
            description: translate("MimicAI 直接访问模拟上游的总耗时，作为同批延迟测算的扣除基线"),
            color: 'var(--chart-cat-4)',
            p50: attribution.mimicaiServiceLatency.p50Milliseconds,
            average: attribution.mimicaiServiceLatency.averageMilliseconds,
            p95: attribution.mimicaiServiceLatency.p95Milliseconds,
          },
        ]}
      />

      {hasDiagnostics ? (
        <ChartProvider config={chartConfig}>
          <ChartLegendContent
            verticalAlign="top"
            series={LATENCY_DIAGNOSTIC_SERIES}
            hiddenKeys={visibility.hiddenKeys}
            onToggle={visibility.toggle}
          />
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-[188px] w-full"
            role="img"
            aria-label={chartLabel}
          >
            <LineChart data={[...data]} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
              <ChartGrid />
              <XAxis
                dataKey="startTime"
                tick={chartAxisTick}
                tickFormatter={(value: string) => formatBucketLabel(
                  value,
                  detail.analysisWindowDays,
                )}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={32}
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
                    labelFormatter={(value) => formatBucketTooltip(String(value))}
                  />
                )}
              />
              {visibility.isVisible('gatewayEmptyLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="gatewayEmptyLatencyMilliseconds"
                  stroke="var(--color-gatewayEmptyLatencyMilliseconds)"
                  strokeWidth={1.7}
                  dot={pointDotForSeries(
                    data,
                    'gatewayEmptyLatencyMilliseconds',
                    'var(--color-gatewayEmptyLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
              {visibility.isVisible('gatewayPayloadLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="gatewayPayloadLatencyMilliseconds"
                  stroke="var(--color-gatewayPayloadLatencyMilliseconds)"
                  strokeWidth={1.7}
                  dot={pointDotForSeries(
                    data,
                    'gatewayPayloadLatencyMilliseconds',
                    'var(--color-gatewayPayloadLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
              {visibility.isVisible('mimicaiServiceLatencyMilliseconds') ? (
                <Line
                  type="monotone"
                  dataKey="mimicaiServiceLatencyMilliseconds"
                  stroke="var(--color-mimicaiServiceLatencyMilliseconds)"
                  strokeWidth={1.6}
                  dot={pointDotForSeries(
                    data,
                    'mimicaiServiceLatencyMilliseconds',
                    'var(--color-mimicaiServiceLatencyMilliseconds)',
                  )}
                  connectNulls
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                />
              ) : null}
            </LineChart>
          </ChartContainer>
        </ChartProvider>
      ) : <ChartEmpty label={translate("当前窗口暂无延迟拆分趋势")} />}
    </div>
  )
}

interface LatencyDiagnosticDisclosureProps extends LatencyDiagnosticPanelProps {
  readonly onStatisticChange: (value: MetricStatistic) => void
}

function LatencyDiagnosticDisclosure(props: LatencyDiagnosticDisclosureProps) {
  return (
    <CollapsibleSurface
      title={translate("延迟拆分诊断")}
      description={(
        <span title={translate("当前窗口的拆分口径、统计值与时间趋势")}>
          {' '}{translate("当前窗口拆分口径与趋势")}{' '}</span>
      )}
      toolbar={(
        <MonitorStatisticToolbar
          label={translate("延迟拆分诊断")}
          value={props.statistic}
          onChange={props.onStatisticChange}
        />
      )}
    >
      <LatencyDiagnosticPanel
        detail={props.detail}
        data={props.data}
        statistic={props.statistic}
      />
    </CollapsibleSurface>
  )
}

interface MonitorChartsProps {
  readonly detail: MonitorDetail
}

export function MonitorCharts(props: MonitorChartsProps) {
  const { detail } = props
  const [latencyStatistic, setLatencyStatistic] = useState<MetricStatistic>('average')
  const [speedStatistic, setSpeedStatistic] = useState<MetricStatistic>('average')
  const gatewayName = detail.experimentSpecification.gatewayEndpoint.gatewayName
  const latencyChartConfig = latencyLossChartConfig(gatewayName)
  const latencyVisibility = useChartSeriesVisibility()
  const speedVisibility = useChartSeriesVisibility(
    SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  )
  const data: LatencyChartDatum[] = detail.buckets.map((bucket) => ({
    startTime: bucket.startTime,
    gatewayLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayLatency,
      latencyStatistic,
    ),
    gatewayDurationMilliseconds: durationValue(
      bucket.attribution.gatewayDuration,
      latencyStatistic,
    ),
    gatewayEmptyLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayEmptyLatency,
      latencyStatistic,
    ),
    gatewayPayloadLatencyMilliseconds: durationValue(
      bucket.attribution.gatewayPayloadLatency,
      latencyStatistic,
    ),
    mimicaiServiceLatencyMilliseconds: durationValue(
      bucket.attribution.mimicaiServiceLatency,
      latencyStatistic,
    ),
    generationSpeedLossPercent: ratioPercent(ratioValue(
      bucket.attribution.generationSpeedLoss,
      speedStatistic,
    )),
    throughputSpeedLossPercent: ratioPercent(ratioValue(
      bucket.attribution.throughputSpeedLoss,
      speedStatistic,
    )),
  }))

  const hasLatency = hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayDurationMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')
  const latencyScope = translate("最近 {value0} 天，{value1} 个时间桶，{value2}", { value0: (detail.analysisWindowDays), value1: (data.length), value2: (STATISTIC_LABELS[latencyStatistic]) })
  const speedScope = translate("最近 {value0} 天，{value1} 个时间桶，{value2}", { value0: (detail.analysisWindowDays), value1: (data.length), value2: (STATISTIC_LABELS[speedStatistic]) })
  const latencyChartLabel = describeVisibleChartSeries({
    title: translate("延迟与耗时损失图"),
    scope: latencyScope,
    series: PRIMARY_LATENCY_SERIES,
    config: latencyChartConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: translate("速度损失图"),
    scope: speedScope,
    series: SPEED_LOSS_SERIES,
    config: SPEED_LOSS_CHART_CONFIG,
    isVisible: speedVisibility.isVisible,
  })
  const latencyDescription = translate("最近 {value0} 天 · 按时间桶汇总{value1}；延迟损失按首内容计算，耗时损失按完整请求计算，速度也按完整请求耗时计算", { value0: (detail.analysisWindowDays), value1: (STATISTIC_LABELS[latencyStatistic]) })
  const speedDescription = translate("最近 {value0} 天 · 按时间桶汇总{value1}；正值表示变慢，负值表示变快", { value0: (detail.analysisWindowDays), value1: (STATISTIC_LABELS[speedStatistic]) })

  return (
    <div className="space-y-4">
      <MonitorAvailabilityChart detail={detail} />

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title={translate("延迟与耗时损失")}
          description={(
            <span title={latencyDescription}>{translate("最近")}{' '}{detail.analysisWindowDays} {' '}{translate("天")}</span>
          )}
          actions={(
            <MonitorStatisticToolbar
              label={translate("延迟损失")}
              value={latencyStatistic}
              onChange={setLatencyStatistic}
            />
          )}
          bodyClassName="p-4"
        >
          {hasLatency ? (
            <ChartProvider config={latencyChartConfig}>
              <ChartLegendContent
                verticalAlign="top"
                series={PRIMARY_LATENCY_SERIES}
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
                    dataKey="startTime"
                    tick={chartAxisTick}
                    tickFormatter={(value: string) => formatBucketLabel(
                      value,
                      detail.analysisWindowDays,
                    )}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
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
                        labelFormatter={(value) => formatBucketTooltip(String(value))}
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
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                  {latencyVisibility.isVisible('gatewayDurationMilliseconds') ? (
                    <Line
                      type="monotone"
                      dataKey="gatewayDurationMilliseconds"
                      stroke="var(--color-gatewayDurationMilliseconds)"
                      strokeWidth={1.9}
                      dot={pointDotForSeries(
                        data,
                        'gatewayDurationMilliseconds',
                        'var(--color-gatewayDurationMilliseconds)',
                      )}
                      connectNulls={false}
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                </LineChart>
              </ChartContainer>
            </ChartProvider>
          ) : <ChartEmpty label={translate("当前窗口暂无延迟与耗时损失样本")} />}
        </ChartCard>

        <ChartCard
          title={translate("速度损失")}
          description={(
            <span title={speedDescription}>{translate("最近")}{' '}{detail.analysisWindowDays} {' '}{translate("天")}</span>
          )}
          actions={(
            <MonitorStatisticToolbar
              label={translate("速度损失")}
              value={speedStatistic}
              onChange={setSpeedStatistic}
            />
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
                className="aspect-auto h-[224px] w-full"
                role="img"
                aria-label={speedChartLabel}
              >
                <LineChart data={data} margin={{ left: -2, right: 6, top: 6, bottom: 0 }}>
                  <ChartGrid />
                  <XAxis
                    dataKey="startTime"
                    tick={chartAxisTick}
                    tickFormatter={(value: string) => formatBucketLabel(
                      value,
                      detail.analysisWindowDays,
                    )}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={32}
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
                        labelFormatter={(value) => formatBucketTooltip(String(value))}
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
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                  {speedVisibility.isVisible('throughputSpeedLossPercent') ? (
                    <Line
                      type="monotone"
                      dataKey="throughputSpeedLossPercent"
                      stroke="var(--color-throughputSpeedLossPercent)"
                      strokeWidth={1.8}
                      dot={pointDotForSeries(
                        data,
                        'throughputSpeedLossPercent',
                        'var(--color-throughputSpeedLossPercent)',
                      )}
                      connectNulls={false}
                      activeDot={{ r: 2.5, strokeWidth: 0 }}
                    />
                  ) : null}
                </LineChart>
              </ChartContainer>
            </ChartProvider>
          ) : <ChartEmpty label={translate("当前窗口暂无速度损失样本")} />}
        </ChartCard>
      </div>

      <LatencyDiagnosticDisclosure
        detail={detail}
        data={data}
        statistic={latencyStatistic}
        onStatisticChange={setLatencyStatistic}
      />
    </div>
  )
}
