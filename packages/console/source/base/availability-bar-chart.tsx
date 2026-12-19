import { Bar, BarChart, Cell, XAxis, YAxis } from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
  ChartEmpty,
  ChartGrid,
  ChartProvider,
  ChartTooltip,
  ChartTooltipContent,
  chartAxisTick,
  type ChartConfig,
} from '@taicode/common-web/ui'
import { formatPercent } from '@taicode/common-base/format'

import {
  AVAILABILITY_CHART_COLORS,
  availabilityLevelOf,
  availabilityRateOf,
  type AvailabilityLevel,
  type MonitorAvailabilityValue,
} from './monitor-availability'

export interface AvailabilityBucket extends MonitorAvailabilityValue {
  readonly startTime: string
  readonly label?: string
}

export interface AvailabilityBarChartProps {
  readonly title: string
  readonly description: string
  readonly footerLabel: string
  readonly footerTitle?: string
  readonly buckets: readonly AvailabilityBucket[]
  readonly formatBucketLabel: (value: string) => string
  readonly formatBucketTooltip: (value: string) => string
  readonly emptyLabel: string
  readonly ariaLabel: string
}

interface AvailabilityChartDatum {
  readonly bucketKey: string
  readonly axisLabel: string
  readonly tooltipLabel: string
  readonly startTime: string
  readonly availabilityPercent: number
  readonly availabilityRate: number | null
  readonly success: number
  readonly failed: number
  readonly evaluated: number
  readonly excluded: number
  readonly total: number
  readonly level: AvailabilityLevel
}

const AVAILABILITY_CHART_CONFIG = {
  availabilityPercent: {
    label: '目标网关可用性',
    color: 'var(--success)',
    unit: '%',
    fractionDigits: 1,
  },
} as const satisfies ChartConfig

const AVAILABILITY_LEGEND = [
  { level: 'success', range: '≥ 99%', label: '正常' },
  { level: 'warning', range: '90–99%', label: '关注' },
  { level: 'danger', range: '< 90%', label: '异常' },
  { level: 'empty', range: '—', label: '无数据' },
] as const

function formatCount(value: number): string {
  return value.toLocaleString('zh-CN')
}

function availabilityDomain(data: readonly AvailabilityChartDatum[]): [number, number] {
  const values = data
    .map((item) => item.availabilityRate)
    .filter((rate): rate is number => rate !== null)
    .map((rate) => rate * 100)
  if (values.length === 0) return [0, 100]
  const minimum = Math.min(...values)
  return [Math.max(0, Math.min(80, Math.floor((minimum - 5) / 10) * 10)), 100]
}

interface TooltipValueProps {
  readonly label: string
  readonly value: string
}

function TooltipValue(props: TooltipValueProps) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="font-mono font-medium text-foreground tabular-nums">{props.value}</dd>
    </div>
  )
}

export function AvailabilityBarChart(props: AvailabilityBarChartProps) {
  const data: AvailabilityChartDatum[] = props.buckets.map((bucket) => {
    const rate = availabilityRateOf(bucket)
    const timeLabel = props.formatBucketTooltip(bucket.startTime)
    return {
      bucketKey: bucket.label ?? bucket.startTime,
      axisLabel: bucket.label ?? props.formatBucketLabel(bucket.startTime),
      tooltipLabel: bucket.label === undefined
        ? timeLabel
        : `${bucket.label} · ${timeLabel}`,
      startTime: bucket.startTime,
      availabilityPercent: rate === null ? 100 : Math.round(rate * 1_000) / 10,
      availabilityRate: rate,
      success: bucket.success,
      failed: bucket.failed,
      evaluated: bucket.evaluated ?? bucket.success + bucket.failed,
      excluded: bucket.excluded ?? 0,
      total: bucket.total,
      level: availabilityLevelOf(bucket),
    }
  })

  return (
    <ChartCard
      title={props.title}
      description={(
        <span title={props.footerTitle ?? props.description}>
          {props.description}
        </span>
      )}
      bodyClassName="p-4"
    >
      {data.length === 0 ? (
        <ChartEmpty label={props.emptyLabel} />
      ) : (
        <>
          <ChartProvider config={AVAILABILITY_CHART_CONFIG}>
            <ChartContainer
              config={AVAILABILITY_CHART_CONFIG}
              className="aspect-auto h-[156px] w-full overflow-visible"
              role="img"
              aria-label={props.ariaLabel}
            >
              <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <ChartGrid vertical={false} />
                <XAxis
                  dataKey="bucketKey"
                  tick={chartAxisTick}
                  tickFormatter={(value: string) => (
                    data.find((point) => point.bucketKey === value)?.axisLabel ?? value
                  )}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={9}
                  minTickGap={36}
                  padding={{ left: 4, right: 4 }}
                />
                <YAxis
                  domain={availabilityDomain(data)}
                  tick={chartAxisTick}
                  tickLine={false}
                  axisLine={false}
                  tickCount={5}
                  width={42}
                  tickFormatter={(value: number) => `${value}%`}
                />
                <ChartTooltip
                  allowEscapeViewBox={{ x: false, y: false }}
                  offset={14}
                  wrapperStyle={{ zIndex: 60, pointerEvents: 'none' }}
                  cursor={{ fill: 'var(--cf-surface-hover)' }}
                  content={(
                    <ChartTooltipContent
                      indicator="line"
                      labelFormatter={(value) => (
                        data.find((point) => point.bucketKey === String(value))?.tooltipLabel
                        ?? props.formatBucketTooltip(String(value))
                      )}
                      formatter={(_value, _name, item) => {
                        const point = (item as { payload?: AvailabilityChartDatum }).payload
                        if (point === undefined) return null
                        return (
                          <div className="grid min-w-40 gap-1.5">
                            <div className="font-medium text-foreground">
                              {point.tooltipLabel}
                            </div>
                            <dl className="grid gap-1">
                              <TooltipValue
                                label="可用性"
                                value={point.availabilityRate === null
                                  ? '无数据'
                                  : formatPercent(point.availabilityRate)}
                              />
                              <TooltipValue label="成功" value={formatCount(point.success)} />
                              <TooltipValue label="失败" value={formatCount(point.failed)} />
                              <TooltipValue label="有效评估" value={formatCount(point.evaluated)} />
                              <TooltipValue label="已排除" value={formatCount(point.excluded)} />
                              <TooltipValue label="目标网关请求" value={formatCount(point.total)} />
                            </dl>
                          </div>
                        )
                      }}
                    />
                  )}
                />
                <Bar
                  dataKey="availabilityPercent"
                  name="目标网关可用性"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={40}
                  isAnimationActive={false}
                >
                  {data.map((point) => (
                    <Cell
                      key={point.bucketKey}
                      fill={AVAILABILITY_CHART_COLORS[point.level]}
                      fillOpacity={point.level === 'empty' ? 0.72 : 0.9}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </ChartProvider>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-(--cf-line) pt-2.5 text-ui-2xs text-muted-foreground">
            {AVAILABILITY_LEGEND.map((item) => (
              <span key={item.level} className="inline-flex items-center gap-1.5">
                <span
                  className="size-2 rounded-(--radius-ui-2xs)"
                  style={{ backgroundColor: AVAILABILITY_CHART_COLORS[item.level] }}
                  aria-hidden="true"
                />
                <span>{item.range}</span>
                <span>{item.label}</span>
              </span>
            ))}
            <span
              className="min-w-0 truncate sm:ml-auto"
              title={props.footerTitle ?? props.description}
            >
              {props.footerLabel}
            </span>
          </div>
        </>
      )}
    </ChartCard>
  )
}
