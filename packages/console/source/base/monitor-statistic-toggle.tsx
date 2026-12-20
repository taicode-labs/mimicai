import {
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import {
  STATISTIC_OPTIONS,
  isMetricStatistic,
  type MetricStatistic,
} from './monitor-statistic'
import { translate } from '@root/locale'

interface MonitorStatisticToolbarProps {
  readonly label: string
  readonly value: MetricStatistic
  readonly onChange: (value: MetricStatistic) => void
}

export function MonitorStatisticToolbar(props: MonitorStatisticToolbarProps) {
  return (
    <div className="inline-flex h-(--control-sm) items-center gap-2">
      <span className="text-ui-2xs font-medium text-muted-foreground">{translate("统计")}</span>
      <span className="h-3.5 w-px bg-(--cf-line)" aria-hidden="true" />
      <ToggleGroup
        type="single"
        value={props.value}
        spacing={1}
        variant="default"
        size="sm"
        aria-label={translate("{value0}统计口径", { value0: (props.label) })}
        className="shadow-none"
        onValueChange={(next) => {
          if (isMetricStatistic(next)) props.onChange(next)
        }}
      >
        {STATISTIC_OPTIONS.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            aria-label={`${props.label}${option.label}`}
            className="h-7 min-w-0 gap-1 rounded-(--radius-ui-xs) bg-transparent px-1.5 text-ui-xs text-muted-foreground shadow-none hover:bg-(--cf-surface-recessed) hover:text-foreground aria-pressed:bg-primary/8 aria-pressed:text-foreground data-[state=on]:bg-primary/8 data-[state=on]:text-foreground before:size-1 before:rounded-full before:bg-transparent aria-pressed:before:bg-primary data-[state=on]:before:bg-primary"
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
