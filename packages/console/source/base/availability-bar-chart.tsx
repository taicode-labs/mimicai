import { formatPercent } from '@taicode/common-base/format'
import {
  ThresholdBarChart,
  type ThresholdBarChartDatum,
  type ThresholdBarChartLegendItem,
} from '@taicode/common-web/components'

import {
  availabilityLevelOf,
  availabilityRateOf,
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

const AVAILABILITY_LEGEND: readonly ThresholdBarChartLegendItem[] = [
  { tone: 'success', range: '≥ 99%', label: '正常' },
  { tone: 'warning', range: '90–99%', label: '关注' },
  { tone: 'danger', range: '< 90%', label: '异常' },
  { tone: 'empty', range: '—', label: '无数据' },
]

function formatCount(value: number): string {
  return value.toLocaleString('zh-CN')
}

function availabilityDomain(values: readonly number[]): readonly [number, number] {
  if (values.length === 0) return [0, 100]
  const minimum = Math.min(...values)
  return [Math.max(0, Math.min(80, Math.floor((minimum - 5) / 10) * 10)), 100]
}

export function AvailabilityBarChart(props: AvailabilityBarChartProps) {
  const data: ThresholdBarChartDatum[] = props.buckets.map((bucket) => {
    const rate = availabilityRateOf(bucket)
    const level = availabilityLevelOf(bucket)
    const timeLabel = props.formatBucketTooltip(bucket.startTime)
    return {
      key: bucket.label ?? bucket.startTime,
      axisLabel: bucket.label ?? props.formatBucketLabel(bucket.startTime),
      tooltipLabel: bucket.label === undefined
        ? timeLabel
        : `${bucket.label} · ${timeLabel}`,
      value: rate === null ? null : Math.round(rate * 1_000) / 10,
      tone: level,
      tooltipRows: [
        {
          label: '可用性',
          value: rate === null ? '无数据' : formatPercent(rate),
        },
        { label: '成功', value: formatCount(bucket.success) },
        { label: '失败', value: formatCount(bucket.failed) },
        {
          label: '有效评估',
          value: formatCount(bucket.evaluated ?? bucket.success + bucket.failed),
        },
        {
          label: '已排除',
          value: formatCount(bucket.excluded ?? 0),
        },
        { label: '目标网关请求', value: formatCount(bucket.total) },
      ],
    }
  })

  return (
    <ThresholdBarChart
      title={props.title}
      description={props.description}
      descriptionTitle={props.footerTitle ?? props.description}
      footerLabel={props.footerLabel}
      footerTitle={props.footerTitle ?? props.description}
      data={data}
      legend={AVAILABILITY_LEGEND}
      valueLabel="目标网关可用性"
      domain={availabilityDomain}
      yTickFormatter={(value) => `${value}%`}
      emptyLabel={props.emptyLabel}
      ariaLabel={props.ariaLabel}
    />
  )
}
