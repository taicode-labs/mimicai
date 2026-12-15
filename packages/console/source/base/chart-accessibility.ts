import type { ChartConfig, ChartLegendSeries } from '@taicode/common-web/ui'

interface ChartDescriptionParams {
  readonly title: string
  readonly scope: string
  readonly series: readonly ChartLegendSeries[]
  readonly config: ChartConfig
  readonly isVisible: (key: string) => boolean
}

export function describeVisibleChartSeries(props: ChartDescriptionParams): string {
  const visibleSeries = props.series
    .filter((item) => props.isVisible(item.key))
    .map((item) => String(props.config[item.key]?.label ?? item.key))
  return `${props.title}：${props.scope}，当前展示${visibleSeries.length === 0 ? '无数据系列' : visibleSeries.join('、')}`
}
