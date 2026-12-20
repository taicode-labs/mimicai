import type { ChartConfig, ChartLegendSeries } from '@taicode/common-web/ui'
import { joinList, translate } from '@root/locale'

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
  return translate("{value0}：{value1}，当前展示{value2}", { value0: (props.title), value1: (props.scope), value2: (visibleSeries.length === 0 ? translate("无数据系列") : joinList(visibleSeries)) })
}
