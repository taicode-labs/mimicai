import { SlidersHorizontalIcon } from 'lucide-react'

import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import { Badge } from '@taicode/common-web/ui'
import {
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import type { TimingPreset } from '@root/services/mimicai'
import { translate } from '@root/locale'

interface TimingPresetSummaryProps {
  readonly preset: TimingPreset | undefined
  readonly speedUnit: string
}

export function TimingPresetSummary(props: TimingPresetSummaryProps) {
  const { preset } = props
  if (preset === undefined) return null
  const items: readonly DescriptionListItem[] = [
    {
      key: 'latency',
      label: translate("模拟基准延迟"),
      mono: true,
      value: (
        <>
          {formatMs(preset.latencyMilliseconds)}
          <span className="ml-1 text-ui-2xs font-normal text-muted-foreground">
            ± {formatPercent(preset.latencyJitter)}
          </span>
        </>
      ),
    },
    {
      key: 'speed',
      label: translate("模拟基准生成速度"),
      mono: true,
      value: (
        <>
          {formatSpeed(preset.generationSpeed, props.speedUnit)}
          <span className="ml-1 text-ui-2xs font-normal text-muted-foreground">
            ± {formatPercent(preset.generationSpeedJitter)}
          </span>
        </>
      ),
    },
  ]

  return (
    <div
      aria-label={translate("已应用模拟时延预设 {value0}", { value0: (preset.name) })}
      className="grid gap-2 rounded-(--radius-ui-md) border border-dashed border-(--cf-line-overlay-strong) bg-(--cf-surface-recessed)/35 px-3.5 py-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-x-4"
    >
      <div className="flex items-center gap-2">
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <Badge variant="outline">{preset.name}</Badge>
        <span className="text-ui-2xs text-muted-foreground">{translate("已应用到模拟基准")}</span>
      </div>

      <DescriptionList
        variant="value-first"
        columns={2}
        items={items}
        className="min-w-0 sm:max-w-md"
      />
    </div>
  )
}
