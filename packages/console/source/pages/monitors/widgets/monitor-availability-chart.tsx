import { AvailabilityBarChart } from '@root/base/availability-bar-chart'

import type { MonitorDetail } from '@root/services/mimicai'
import { getActiveLocale, translate } from '@root/locale'

interface MonitorAvailabilityChartProps {
  readonly detail: MonitorDetail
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
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function MonitorAvailabilityChart(props: MonitorAvailabilityChartProps) {
  const { detail } = props
  const description = translate("最近 {value0} 天，覆盖经过目标网关的测试请求与探测", { value0: (detail.analysisWindowDays) })
  return (
    <AvailabilityBarChart
      title={translate("目标网关可用性")}
      description={translate("最近 {value0} 天 · 全部目标网关请求", { value0: (detail.analysisWindowDays) })}
      footerLabel={translate("全部目标网关请求的成功率")}
      footerTitle={translate("只统计发往目标网关的请求；MimicAI 异常或无效样本不计入")}
      buckets={detail.buckets.map((bucket) => ({
        startTime: bucket.startTime,
        ...bucket.availability,
      }))}
      formatBucketLabel={(value) => formatBucketLabel(value, detail.analysisWindowDays)}
      formatBucketTooltip={formatBucketTooltip}
      emptyLabel={translate("暂无目标网关请求")}
      ariaLabel={translate("{value0}，共 {value1} 个时间桶；绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下，灰色为无数据", { value0: (description), value1: (detail.buckets.length) })}
    />
  )
}
