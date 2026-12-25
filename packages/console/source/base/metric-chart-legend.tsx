import type {
  ChartConfig,
  ChartLegendSeries,
} from '@taicode/common-web/ui'
import type { ReactNode } from 'react'

import { translate } from '@root/locale'

import {
  MetricTooltip,
  type MetricTooltipDirection,
} from './metric-tooltip'

export interface MetricChartLegendProps {
  readonly config: ChartConfig
  readonly series: readonly ChartLegendSeries[]
  readonly descriptions: Readonly<Record<string, string>>
  readonly directions?: Readonly<Record<string, MetricTooltipDirection>>
  readonly hiddenKeys?: ReadonlySet<string>
  readonly onToggle?: (key: string) => void
  readonly verticalAlign?: 'top' | 'bottom'
  readonly className?: string
}

function textOf(value: ReactNode): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export function MetricChartLegend(props: MetricChartLegendProps) {
  const onToggle = props.onToggle
  return (
    <div
      role={onToggle === undefined ? undefined : 'group'}
      aria-label={onToggle === undefined ? undefined : translate("切换图表数据系列")}
      className={[
        'flex flex-wrap items-center gap-x-4 gap-y-1 text-ui-2xs text-muted-foreground',
        onToggle === undefined ? 'justify-center' : '',
        props.verticalAlign === 'top' ? 'pb-2' : 'pt-3',
        props.className ?? '',
      ].filter(Boolean).join(' ')}
    >
      {props.series.map((series) => {
        const config = props.config[series.key]
        const label = series.label ?? config?.label ?? series.key
        const color = series.color ?? (config !== undefined && 'color' in config ? config.color : undefined)
        const description = props.descriptions[series.key]
        const direction = props.directions?.[series.key]
        const visible = !(props.hiddenKeys?.has(series.key) ?? false)
        const Icon = series.icon
        const content = (
          <>
            {Icon === undefined ? (
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: visible ? (color ?? 'var(--cf-ink-muted)') : 'var(--cf-line-strong)' }}
              />
            ) : (
              <Icon />
            )}
            <span className={visible ? undefined : 'line-through decoration-1'}>{label}</span>
          </>
        )
        const className = [
          '[&>svg]:h-3 [&>svg]:w-3 inline-flex cursor-pointer items-center gap-1.5 rounded-(--radius-ui-2xs) py-0.5 outline-none transition-opacity duration-(--motion-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
          visible ? 'opacity-100' : 'opacity-40',
        ].join(' ')
        if (onToggle === undefined) {
          return (
            <div key={series.key} className={className}>
              {content}
            </div>
          )
        }
        const button = (
          <button
            type="button"
            aria-pressed={visible}
            aria-label={`${visible ? translate("隐藏") : translate("显示")}${textOf(label)}`}
            onClick={() => onToggle(series.key)}
            className={className}
          >
            {content}
          </button>
        )
        return description === undefined ? (
          <span key={series.key} className="inline-flex">{button}</span>
        ) : (
          <MetricTooltip
            key={series.key}
            title={label}
            description={description}
            direction={direction}
            color={color}
          >
            {button}
          </MetricTooltip>
        )
      })}
    </div>
  )
}
