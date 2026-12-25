import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'

import { formatSignedMilliseconds } from '@root/measurement'
import { translate } from '@root/locale'

import {
  MetricTooltip,
  type MetricTooltipDirection,
} from './metric-tooltip'

export interface DiagnosticSummaryEntry {
  readonly key: string
  readonly label: string
  readonly description?: string
  readonly direction?: MetricTooltipDirection
  readonly color: string
  readonly p50: number | null
  readonly average: number | null
  readonly p95: number | null
}

interface DiagnosticSummaryListProps {
  readonly items: readonly DiagnosticSummaryEntry[]
}

export function DiagnosticSummaryList(props: DiagnosticSummaryListProps) {
  const items: readonly DescriptionListItem[] = props.items.map((item) => ({
    key: item.key,
    mono: true,
    label: (
      <MetricTooltip
        title={item.label}
        description={item.description ?? item.label}
        direction={item.direction}
        color={item.color}
      >
        <span
          tabIndex={0}
          className="flex min-w-0 cursor-help items-center gap-2 rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: item.color }}
            aria-hidden="true"
          />
          <span className="truncate">{item.label}</span>
        </span>
      </MetricTooltip>
    ),
    value: (
      <>
        <span className="block font-mono text-ui-sm font-semibold tabular-nums text-foreground">
          {formatSignedMilliseconds(item.p50)}
        </span>
        <span className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-normal text-ui-2xs text-muted-foreground">
          <span className="inline-flex items-baseline gap-1">
            {' '}{translate("均值")}{' '}<span className="font-medium text-foreground tabular-nums">
              {formatSignedMilliseconds(item.average)}
            </span>
          </span>
          <span className="inline-flex items-baseline gap-1">
            P95
            <span className="font-medium text-foreground tabular-nums">
              {formatSignedMilliseconds(item.p95)}
            </span>
          </span>
        </span>
      </>
    ),
  }))

  return <DescriptionList variant="value-first" columns={3} items={items} />
}
