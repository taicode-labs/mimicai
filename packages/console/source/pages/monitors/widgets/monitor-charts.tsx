import { useState } from 'react'
import { Line, LineChart, XAxis, YAxis } from 'recharts'

import {
  CollapsibleSurface,
  SurfaceCard,
} from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartEmpty,
  ChartGrid,
  ChartProvider,
  ChartTooltip,
  ChartTooltipContent,
  chartAxisTick,
  useChartSeriesVisibility,
} from '@taicode/common-web/ui'

import { describeVisibleChartSeries } from '@root/base/chart-accessibility'
import {
  DURATION_AXIS_WIDTH,
  PERCENT_AXIS_WIDTH,
  formatDurationAxisTick,
  formatPercentAxisTick,
} from '@root/base/chart-axis'
import { hasSeriesValues, pointDotForSeries } from '@root/base/chart-series'
import { DiagnosticSummaryList } from '@root/base/diagnostic-summary'
import { MetricChartLegend } from '@root/base/metric-chart-legend'
import { MetricTooltip } from '@root/base/metric-tooltip'
import {
  LATENCY_LOSS_SERIES,
  SPEED_LOSS_DIRECTIONS,
  SPEED_LOSS_DESCRIPTIONS,
  SPEED_LOSS_CHART_CONFIG,
  SPEED_LOSS_DEFAULT_HIDDEN_KEYS,
  SPEED_LOSS_SERIES,
  latencyMetricDirections,
  latencyMetricDescriptions,
  latencyLossChartConfig,
} from '@root/base/measurement-chart-config'
import {
  STATISTIC_LABELS,
  type MetricStatistic,
} from '@root/base/monitor-statistic'
import { MonitorStatisticToolbar } from '@root/base/monitor-statistic-toggle'
import {
  mimicaiSelfBenchmarkLabel,
  gatewayEmptyLossDirection,
  gatewayEmptyLossLabel,
  gatewayPayloadLossDirection,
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
  const gatewayName = detail.testSpecification.gatewayEndpoint.gatewayName
  const chartConfig = latencyLossChartConfig(gatewayName)
  const descriptions = latencyMetricDescriptions(gatewayName)
  const directions = latencyMetricDirections(gatewayName)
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
            description: translate("同批空请求经网关比 MimicAI 直连多出的耗时"),
            direction: gatewayEmptyLossDirection(),
            color: 'var(--chart-cat-2)',
            p50: attribution.gatewayEmptyLatency.p50Milliseconds,
            average: attribution.gatewayEmptyLatency.averageMilliseconds,
            p95: attribution.gatewayEmptyLatency.p95Milliseconds,
          },
          {
            key: 'gateway-payload',
            label: gatewayPayloadLossLabel(gatewayName),
            description: translate("测试请求比同批空请求和模拟请求多出的延迟"),
            direction: gatewayPayloadLossDirection(),
            color: 'var(--chart-cat-3)',
            p50: attribution.gatewayPayloadLatency.p50Milliseconds,
            average: attribution.gatewayPayloadLatency.averageMilliseconds,
            p95: attribution.gatewayPayloadLatency.p95Milliseconds,
          },
          {
            key: 'mimicai-baseline',
            label: mimicaiSelfBenchmarkLabel(),
            description: translate("MimicAI 直接访问模拟上游的耗时"),
            color: 'var(--chart-cat-4)',
            p50: attribution.mimicaiServiceLatency.p50Milliseconds,
            average: attribution.mimicaiServiceLatency.averageMilliseconds,
            p95: attribution.mimicaiServiceLatency.p95Milliseconds,
          },
        ]}
      />

      {hasDiagnostics ? (
        <ChartProvider config={chartConfig}>
          <MetricChartLegend
            verticalAlign="top"
            config={chartConfig}
            series={LATENCY_DIAGNOSTIC_SERIES}
            descriptions={descriptions}
            directions={directions}
            hiddenKeys={visibility.hiddenKeys}
            onToggle={visibility.toggle}
          />
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-[188px] w-full"
            role="img"
            aria-label={chartLabel}
          >
            <LineChart data={[...data]} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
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
                width={DURATION_AXIS_WIDTH}
                tickFormatter={formatDurationAxisTick}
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
      ) : <ChartEmpty label={translate("暂无延迟拆分数据")} />}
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
      description={translate("拆分空请求、实际请求与 MimicAI 耗时")}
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
  const gatewayName = detail.testSpecification.gatewayEndpoint.gatewayName
  const latencyChartConfig = latencyLossChartConfig(gatewayName)
  const latencyDescriptions = latencyMetricDescriptions(gatewayName)
  const latencyDirections = latencyMetricDirections(gatewayName)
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
  const latencyDescription = [
    latencyDescriptions.gatewayLatencyMilliseconds,
    latencyDescriptions.gatewayDurationMilliseconds,
  ].join(' ')
  const speedDescription = [
    SPEED_LOSS_DESCRIPTIONS.generationSpeedLossPercent,
    SPEED_LOSS_DESCRIPTIONS.throughputSpeedLossPercent,
  ].join(' ')

  return (
    <div className="space-y-4">
      <MonitorAvailabilityChart detail={detail} />

      <div className="grid gap-4 xl:grid-cols-2">
        <SurfaceCard
          title={translate("延迟与耗时损失")}
          description={(
            <MetricTooltip
              title={translate("延迟与耗时损失")}
              description={latencyDescription}
              direction={{
                positive: translate("网关增加首内容延迟或完成耗时"),
                negative: translate("快于同批模拟基准"),
              }}
              color="var(--chart-cat-1)"
            >
              <span
                tabIndex={0}
                className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {translate("最近")}{' '}{detail.analysisWindowDays} {' '}{translate("天")}
              </span>
            </MetricTooltip>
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
              <MetricChartLegend
                verticalAlign="top"
                config={latencyChartConfig}
                series={PRIMARY_LATENCY_SERIES}
                descriptions={latencyDescriptions}
                directions={latencyDirections}
                hiddenKeys={latencyVisibility.hiddenKeys}
                onToggle={latencyVisibility.toggle}
              />
              <ChartContainer
                config={latencyChartConfig}
                className="aspect-auto h-[248px] w-full"
                role="img"
                aria-label={latencyChartLabel}
              >
                <LineChart data={data} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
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
                    width={DURATION_AXIS_WIDTH}
                    tickFormatter={formatDurationAxisTick}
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
          ) : <ChartEmpty label={translate("暂无延迟与耗时数据")} />}
        </SurfaceCard>

        <SurfaceCard
          title={translate("速度损失")}
          description={(
            <MetricTooltip
              title={translate("速度损失")}
              description={speedDescription}
              direction={{
                positive: translate("生成或吞吐速度变慢"),
                negative: translate("生成或吞吐速度变快"),
              }}
              color="var(--chart-cat-1)"
            >
              <span
                tabIndex={0}
                className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {translate("最近")}{' '}{detail.analysisWindowDays} {' '}{translate("天")}
              </span>
            </MetricTooltip>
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
              <MetricChartLegend
                verticalAlign="top"
                config={SPEED_LOSS_CHART_CONFIG}
                series={SPEED_LOSS_SERIES}
                descriptions={SPEED_LOSS_DESCRIPTIONS}
                directions={SPEED_LOSS_DIRECTIONS}
                hiddenKeys={speedVisibility.hiddenKeys}
                onToggle={speedVisibility.toggle}
              />
              <ChartContainer
                config={SPEED_LOSS_CHART_CONFIG}
                className="aspect-auto h-[224px] w-full"
                role="img"
                aria-label={speedChartLabel}
              >
                <LineChart data={data} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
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
                    width={PERCENT_AXIS_WIDTH}
                    tickFormatter={formatPercentAxisTick}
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
          ) : <ChartEmpty label={translate("暂无速度损失数据")} />}
        </SurfaceCard>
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
