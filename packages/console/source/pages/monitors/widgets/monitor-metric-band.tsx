import type { ComponentType } from 'react'

import {
  SurfaceCard,
} from '@taicode/common-web/components'

export interface MonitorMetricBandDetail {
  readonly label: string
  readonly value: string
}

export interface MonitorMetricBandItem {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly badge?: string
  readonly accent: string
  readonly tone?: 'neutral' | 'success' | 'warning' | 'danger'
  readonly icon: ComponentType<{ className?: string }>
  readonly details: readonly MonitorMetricBandDetail[]
}

export interface MonitorMetricBandProps {
  readonly items: readonly MonitorMetricBandItem[]
}

function iconStyle(item: MonitorMetricBandItem) {
  return {
    color: item.accent,
    backgroundColor: `color-mix(in srgb, ${item.accent} 12%, transparent)`,
  }
}

function detailColumns(count: number): string {
  if (count === 3) {
    return 'grid-cols-[minmax(60px,0.72fr)_minmax(136px,1.45fr)_minmax(72px,0.8fr)]'
  }
  if (count === 2) return 'grid-cols-2'
  return 'grid-cols-1'
}

function valueToneClass(item: MonitorMetricBandItem): string {
  switch (item.tone) {
    case 'success':
      return 'text-success'
    case 'warning':
      return 'text-warning'
    case 'danger':
      return 'text-destructive'
    default:
      return 'text-foreground'
  }
}

function bandColumns(count: number): string {
  if (count >= 4) return '@4xl:grid-cols-2 @7xl:grid-cols-4'
  if (count === 3) return '@4xl:grid-cols-3'
  if (count === 2) return '@2xl:grid-cols-2'
  return ''
}

export function MonitorMetricBand(props: MonitorMetricBandProps) {
  return (
    <div className="@container">
      <div className={`grid gap-3 ${bandColumns(props.items.length)}`}>
        {props.items.map((item) => {
          const Icon = item.icon
          return (
            <SurfaceCard key={item.key} bare className="overflow-hidden">
              <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm)"
                    style={iconStyle(item)}
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 truncate text-ui-xs font-medium text-foreground">
                    {item.label}
                  </span>
                  {item.badge === undefined ? null : (
                    <span className="shrink-0 rounded-(--radius-ui-2xs) border border-(--cf-line-overlay) px-1.5 py-0.5 font-mono text-ui-2xs text-muted-foreground">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span
                  className={`shrink-0 font-mono text-ui-xl font-semibold tabular-nums ${valueToneClass(item)}`}
                  title={`${item.label} ${item.value}`}
                >
                  {item.value}
                </span>
              </div>
              <dl
                className={`grid min-w-0 divide-x divide-(--cf-line) border-t border-(--cf-line) bg-(--cf-surface-recessed)/45 ${detailColumns(item.details.length)}`}
              >
                {item.details.map((detail) => (
                  <div key={detail.label} className="min-w-0 px-4 py-2">
                    <dt
                      className="truncate text-ui-2xs text-muted-foreground"
                      title={`${detail.label} ${detail.value}`}
                    >
                      {detail.label}
                    </dt>
                    <dd
                      className="mt-0.5 truncate font-mono text-ui-2xs font-medium text-foreground tabular-nums"
                      title={`${detail.label} ${detail.value}`}
                    >
                      {detail.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </SurfaceCard>
          )
        })}
      </div>
    </div>
  )
}
