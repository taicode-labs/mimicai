import {
  Bar,
  BarChart,
  Cell,
  XAxis,
  YAxis,
} from 'recharts'

import { ChartCard } from '@taicode/common-web/components'
import {
  ChartContainer,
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
} from '@root/base/monitor-availability'

import type { MonitorDetail } from '@root/services/mimicai'

interface AvailabilityChartDatum {
  readonly startTime: string
  readonly availabilityPercent: number
  readonly availabilityRate: number | null
  readonly availabilitySuccess: number
  readonly availabilityFailed: number
  readonly availabilityTotal: number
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

function formatBucketLabel(value: string, windowDays: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (windowDays <= 7) {
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  })
}

function formatBucketTooltip(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function availabilityDomain(data: readonly AvailabilityChartDatum[]): [number, number] {
  const values = data
    .map((item) => item.availabilityRate)
    .filter((rate): rate is number => rate !== null)
    .map((rate) => rate * 100)
  if (values.length === 0) return [0, 100]
  const minimum = Math.min(...values)
  const lower = Math.max(0, Math.min(80, Math.floor((minimum - 5) / 10) * 10))
  return [lower, 100]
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

export interface MonitorAvailabilityChartProps {
  readonly detail: MonitorDetail
}

export function MonitorAvailabilityChart(props: MonitorAvailabilityChartProps) {
  const { detail } = props
  const data: AvailabilityChartDatum[] = detail.buckets.map((bucket) => {
    const rate = availabilityRateOf(bucket.availability)
    return {
      startTime: bucket.startTime,
      availabilityPercent: rate === null ? 100 : Math.round(rate * 1_000) / 10,
      availabilityRate: rate,
      availabilitySuccess: bucket.availability.success,
      availabilityFailed: bucket.availability.failed,
      availabilityTotal: bucket.availability.total,
      level: availabilityLevelOf(bucket.availability),
    }
  })
  const description = `最近 ${detail.analysisWindowDays} 天目标网关可用性，覆盖所有经过目标网关的正式请求与批前探测`
  const chartLabel = `${description}，共 ${data.length} 个时间桶；绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下，灰色为无数据`

  return (
    <ChartCard
      title="目标网关可用性"
      description={(
        <span title={description}>最近 {detail.analysisWindowDays} 天 · 全部目标网关请求</span>
      )}
      bodyClassName="p-4"
    >
      <ChartProvider config={AVAILABILITY_CHART_CONFIG}>
        <ChartContainer
          config={AVAILABILITY_CHART_CONFIG}
          className="aspect-auto h-[224px] w-full overflow-visible"
          role="img"
          aria-label={chartLabel}
        >
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <ChartGrid vertical={false} />
            <XAxis
              dataKey="startTime"
              tick={chartAxisTick}
              tickFormatter={(value: string) => formatBucketLabel(
                value,
                detail.analysisWindowDays,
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
                  labelFormatter={(value) => formatBucketTooltip(String(value))}
                  formatter={(_value, _name, item) => {
                    const point = (item as { payload?: AvailabilityChartDatum }).payload
                    if (point === undefined) return null
                    return (
                      <div className="grid min-w-40 gap-1.5">
                        <div className="font-medium text-foreground">
                          {formatBucketTooltip(point.startTime)}
                        </div>
                        <dl className="grid gap-1">
                          <TooltipValue
                            label="可用性"
                            value={point.availabilityRate === null
                              ? '无数据'
                              : formatPercent(point.availabilityRate)}
                          />
                          <TooltipValue
                            label="成功"
                            value={formatCount(point.availabilitySuccess)}
                          />
                          <TooltipValue
                            label="失败"
                            value={formatCount(point.availabilityFailed)}
                          />
                          <TooltipValue
                            label="目标网关请求"
                            value={formatCount(point.availabilityTotal)}
                          />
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
              maxBarSize={22}
              isAnimationActive={false}
            >
              {data.map((point) => (
                <Cell
                  key={point.startTime}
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
          title="可用性统计所有真正走到目标网关的请求，包括正式监控请求和经目标网关的批前探测；不包含直连 MimicAI 的自测探测。"
        >
          全部目标网关请求的成功率
        </span>
      </div>
    </ChartCard>
  )
}
