import { SlidersHorizontalIcon } from 'lucide-react'

import { Badge } from '@taicode/common-web/ui'
import {
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import type { TimingPreset } from '@root/services/mimicai'

interface TimingPresetSummaryProps {
  readonly preset: TimingPreset | undefined
  readonly speedUnit: string
}

export function TimingPresetSummary(props: TimingPresetSummaryProps) {
  const { preset } = props
  if (preset === undefined) return null

  return (
    <div
      aria-label={`已应用模拟时延预设 ${preset.name}`}
      className="grid gap-2 rounded-(--radius-ui-md) border border-dashed border-(--cf-line-overlay-strong) bg-(--cf-surface-recessed)/35 px-3.5 py-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-x-4"
    >
      <div className="flex items-center gap-2">
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <Badge variant="outline">{preset.name}</Badge>
        <span className="text-ui-2xs text-muted-foreground">已应用到模拟基准</span>
      </div>

      <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 sm:justify-end">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-ui-2xs text-muted-foreground">延迟</dt>
          <dd className="font-mono text-ui-xs font-medium text-foreground">
            {formatMs(preset.latencyMilliseconds)}
            <span className="text-muted-foreground">
              {' ± '}{formatPercent(preset.latencyJitter)}
            </span>
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-ui-2xs text-muted-foreground">速度</dt>
          <dd className="font-mono text-ui-xs font-medium text-foreground">
            {formatSpeed(preset.generationSpeed, props.speedUnit)}
            <span className="text-muted-foreground">
              {' ± '}{formatPercent(preset.generationSpeedJitter)}
            </span>
          </dd>
        </div>
      </dl>
    </div>
  )
}
