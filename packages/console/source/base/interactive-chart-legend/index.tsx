export interface ChartLegendSeries {
  readonly key: string
  readonly label: string
  readonly color: string
}

interface InteractiveChartLegendProps {
  readonly series: readonly ChartLegendSeries[]
  readonly hidden: ReadonlySet<string>
  readonly onToggle: (key: string) => void
}

export function InteractiveChartLegend(props: InteractiveChartLegendProps) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1" role="group" aria-label="切换图表数据系列">
      {props.series.map((item) => {
        const visible = !props.hidden.has(item.key)
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={visible}
            aria-label={`${visible ? '隐藏' : '显示'}${item.label}`}
            title={`${visible ? '隐藏' : '显示'}${item.label}`}
            onClick={() => props.onToggle(item.key)}
            className={[
              'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-ui-xs outline-none transition-colors duration-(--motion-fast) focus-visible:ring-2 focus-visible:ring-ring',
              visible
                ? 'border-border bg-muted/55 text-foreground hover:bg-muted'
                : 'border-dashed border-border bg-transparent text-muted-foreground opacity-65 hover:bg-muted hover:opacity-90',
            ].join(' ')}
          >
            <span
              className="size-2 shrink-0 rounded-full border"
              aria-hidden="true"
              style={{
                backgroundColor: visible ? item.color : 'transparent',
                borderColor: item.color,
              }}
            />
            <span className={visible ? undefined : 'line-through'}>{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}
