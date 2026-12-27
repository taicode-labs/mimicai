import {
  Line,
  LineChart,
  XAxis,
  YAxis,
} from 'recharts'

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

import { AvailabilityBarChart } from '@root/base/availability-bar-chart'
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
  mimicaiSelfBenchmarkLabel,
  gatewayDurationLossExplanation,
  gatewayEmptyLossDirection,
  gatewayEmptyLossLabel,
  gatewayLatencyLossExplanation,
  gatewayPayloadLossDirection,
  gatewayPayloadLossLabel,
} from '@root/measurement'

import type { TestExecutionDetail } from '@root/services/mimicai'
import type { ReportFormalRequest } from './use-report-formal-requests'
import { getActiveLocale, translate } from '@root/locale'

interface TrendRow {
  readonly label: string
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly generationSpeedLossPercent: number | null
  readonly throughputSpeedLossPercent: number | null
}

interface ReportTrendsProps {
  readonly availabilityBuckets: TestExecutionDetail['availabilityBuckets']
  readonly attribution: TestExecutionDetail['summary']['attribution']
  readonly requests: readonly ReportFormalRequest[]
  readonly active: boolean
  readonly gatewayName: string
}

const DIAGNOSTIC_SERIES = LATENCY_LOSS_SERIES.filter((item) => (
  item.key !== 'gatewayLatencyMilliseconds'
  && item.key !== 'gatewayDurationMilliseconds'
))
const PRIMARY_LATENCY_SERIES = LATENCY_LOSS_SERIES.slice(0, 2)

function ratioPercent(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : value * 100
}

function formatBucketLabel(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleTimeString(getActiveLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function formatBucketTooltip(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(getActiveLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

export function ReportTrends(props: ReportTrendsProps) {
  const latencyChartConfig = latencyLossChartConfig(props.gatewayName)
  const latencyDescriptions = latencyMetricDescriptions(props.gatewayName)
  const latencyDirections = latencyMetricDirections(props.gatewayName)
  const latencyVisibility = useChartSeriesVisibility()
  const diagnosticVisibility = useChartSeriesVisibility()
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
      gatewayDurationMilliseconds: attributed ? sample.gatewayDurationMilliseconds : null,
      gatewayEmptyLatencyMilliseconds: attributed ? sample.gatewayEmptyLatencyMilliseconds : null,
      gatewayPayloadLatencyMilliseconds: attributed ? sample.gatewayPayloadLatencyMilliseconds : null,
      mimicaiServiceLatencyMilliseconds: attributed ? sample.mimicaiServiceLatencyMilliseconds : null,
      generationSpeedLossPercent: attributed ? ratioPercent(sample.generationSpeedLoss) : null,
      throughputSpeedLossPercent: attributed ? ratioPercent(sample.throughputSpeedLoss) : null,
    }
  })
  const { attribution } = props
  const hasLatency = hasSeriesValues(data, 'gatewayLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayDurationMilliseconds')
  const hasSpeed = hasSeriesValues(data, 'generationSpeedLossPercent')
    || hasSeriesValues(data, 'throughputSpeedLossPercent')
  const hasDiagnostics = hasSeriesValues(data, 'gatewayEmptyLatencyMilliseconds')
    || hasSeriesValues(data, 'gatewayPayloadLatencyMilliseconds')
    || hasSeriesValues(data, 'mimicaiServiceLatencyMilliseconds')
  const scope = translate("{value0} 条测试请求", { value0: (formalRequests.length) })
  const emptyLabel = props.active ? translate("等待测试请求写入") : translate("暂无可计算的损失")
  const latencyChartLabel = describeVisibleChartSeries({
    title: translate("延迟与耗时损失图"),
    scope,
    series: PRIMARY_LATENCY_SERIES,
    config: latencyChartConfig,
    isVisible: latencyVisibility.isVisible,
  })
  const speedChartLabel = describeVisibleChartSeries({
    title: translate("速度损失图"),
    scope,
    series: SPEED_LOSS_SERIES,
    config: SPEED_LOSS_CHART_CONFIG,
    isVisible: speedVisibility.isVisible,
  })
  const diagnosticChartLabel = describeVisibleChartSeries({
    title: translate("延迟拆分诊断图"),
    scope,
    series: DIAGNOSTIC_SERIES,
    config: latencyChartConfig,
    isVisible: diagnosticVisibility.isVisible,
  })
  const tooltipLabel = (value: unknown): string => translate("测试请求 {value0}", { value0: (String(value)) })
  const latencyDescription = [
    gatewayLatencyLossExplanation(props.gatewayName),
    gatewayDurationLossExplanation(props.gatewayName),
  ].join(' ')
  const speedDescription = [
    SPEED_LOSS_DESCRIPTIONS.generationSpeedLossPercent,
    SPEED_LOSS_DESCRIPTIONS.throughputSpeedLossPercent,
  ].join(' ')

  return (
    <div className="space-y-4">
      <AvailabilityBarChart
        title={translate("目标网关可用性")}
        description={translate("本次运行 · 按目标网关请求分段")}
        footerLabel={translate("全部目标网关请求的成功率")}
        buckets={props.availabilityBuckets}
        formatBucketLabel={formatBucketLabel}
        formatBucketTooltip={formatBucketTooltip}
        emptyLabel={props.active ? translate("等待目标网关请求") : translate("暂无目标网关请求")}
        ariaLabel={translate("本次运行目标网关可用性柱状趋势，共 {value0} 个分段；绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下，灰色为无数据", { value0: (props.availabilityBuckets.length) })}
      />

      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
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
                {' '}{translate("逐请求 · 同批探测")}{' '}
              </span>
            </MetricTooltip>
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
                    width={DURATION_AXIS_WIDTH}
                    tickFormatter={formatDurationAxisTick}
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
                      activeDot={{ r: 2.75, strokeWidth: 0 }}
                    />
                  ) : null}
                </LineChart>
              </ChartContainer>
            </ChartProvider>
          ) : <ChartEmpty label={emptyLabel} />}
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
                {' '}{translate("逐请求 · 相对模拟基准")}{' '}
              </span>
            </MetricTooltip>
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
                    width={PERCENT_AXIS_WIDTH}
                    tickFormatter={formatPercentAxisTick}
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
                      strokeWidth={1.8}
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
        </SurfaceCard>
      </div>

      <CollapsibleSurface
        title={translate("延迟拆分诊断")}
        description={translate("拆分空请求、实际请求与 MimicAI 耗时")}
      >
          <div className="space-y-3">
            <DiagnosticSummaryList
              items={[
                {
                  key: 'gateway-empty',
                  label: gatewayEmptyLossLabel(props.gatewayName),
                  description: translate("同批空请求经网关比 MimicAI 直连多出的耗时"),
                  direction: gatewayEmptyLossDirection(),
                  color: 'var(--chart-cat-2)',
                  p50: attribution.gatewayEmptyLatency.p50Milliseconds,
                  average: attribution.gatewayEmptyLatency.averageMilliseconds,
                  p95: attribution.gatewayEmptyLatency.p95Milliseconds,
                },
                {
                  key: 'gateway-payload',
                  label: gatewayPayloadLossLabel(props.gatewayName),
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
              <ChartProvider config={latencyChartConfig}>
                <MetricChartLegend
                  verticalAlign="top"
                  config={latencyChartConfig}
                  series={DIAGNOSTIC_SERIES}
                  descriptions={latencyDescriptions}
                  directions={latencyDirections}
                  hiddenKeys={diagnosticVisibility.hiddenKeys}
                  onToggle={diagnosticVisibility.toggle}
                />
                <ChartContainer
                  config={latencyChartConfig}
                  className="aspect-auto h-[188px] w-full"
                  role="img"
                  aria-label={diagnosticChartLabel}
                >
                  <LineChart data={data} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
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
                      width={DURATION_AXIS_WIDTH}
                      tickFormatter={formatDurationAxisTick}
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
                    {diagnosticVisibility.isVisible('gatewayEmptyLatencyMilliseconds') ? (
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
                    {diagnosticVisibility.isVisible('gatewayPayloadLatencyMilliseconds') ? (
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
                    {diagnosticVisibility.isVisible('mimicaiServiceLatencyMilliseconds') ? (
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
            ) : <ChartEmpty label={translate("暂无可用的延迟拆分趋势")} />}
          </div>
      </CollapsibleSurface>
    </div>
  )
}
