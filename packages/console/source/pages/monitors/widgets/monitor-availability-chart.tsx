import { AvailabilityBarChart } from '@root/base/availability-bar-chart'

import type { MonitorDetail } from '@root/services/mimicai'

interface MonitorAvailabilityChartProps {
  readonly detail: MonitorDetail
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

export function MonitorAvailabilityChart(props: MonitorAvailabilityChartProps) {
  const { detail } = props
  const description = `最近 ${detail.analysisWindowDays} 天，覆盖所有经过目标网关的正式请求与批前探测`
  return (
    <AvailabilityBarChart
      title="目标网关可用性"
      description={`最近 ${detail.analysisWindowDays} 天 · 全部目标网关请求`}
      footerLabel="全部目标网关请求的成功率"
      footerTitle="可用性统计所有真正走到目标网关的请求，包括正式监控请求和经目标网关的批前探测；不包含直连 MimicAI 的自测探测。"
      buckets={detail.buckets.map((bucket) => ({
        startTime: bucket.startTime,
        ...bucket.availability,
      }))}
      formatBucketLabel={(value) => formatBucketLabel(value, detail.analysisWindowDays)}
      formatBucketTooltip={formatBucketTooltip}
      emptyLabel="当前窗口暂无目标网关请求"
      ariaLabel={`${description}，共 ${detail.buckets.length} 个时间桶；绿色为 99% 以上，黄色为 90% 至 99%，红色为 90% 以下，灰色为无数据`}
    />
  )
}
