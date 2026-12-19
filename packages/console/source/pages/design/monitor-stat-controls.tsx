import { useState } from 'react'
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SlidersHorizontalIcon,
} from 'lucide-react'

import { ChartCard } from '@taicode/common-web/components'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'

const STATISTIC_OPTIONS = [
  { value: 'average', label: '均值' },
  { value: 'p90', label: 'P90' },
  { value: 'p95', label: 'P95' },
  { value: 'p99', label: 'P99' },
] as const

type MetricStatistic = (typeof STATISTIC_OPTIONS)[number]['value']

const STATISTIC_VALUES = new Set<string>(
  STATISTIC_OPTIONS.map((option) => option.value),
)

const STATISTIC_LABELS: Record<MetricStatistic, string> = {
  average: '均值',
  p90: 'P90',
  p95: 'P95',
  p99: 'P99',
}

const STATISTIC_FACTORS: Record<MetricStatistic, number> = {
  average: 0.72,
  p90: 0.86,
  p95: 0.95,
  p99: 1,
}

const STATISTIC_VALUES_MS: Record<MetricStatistic, string> = {
  average: '+42.6ms',
  p90: '+51.8ms',
  p95: '+58.4ms',
  p99: '+67.2ms',
}

const PREVIEW_BARS = [42, 57, 46, 74, 62, 84, 58, 77, 69, 89, 72, 94] as const

function isMetricStatistic(value: string): value is MetricStatistic {
  return STATISTIC_VALUES.has(value)
}

function nextStatistic(current: MetricStatistic, direction: -1 | 1): MetricStatistic {
  const currentIndex = STATISTIC_OPTIONS.findIndex((option) => option.value === current)
  const nextIndex = (
    currentIndex + direction + STATISTIC_OPTIONS.length
  ) % STATISTIC_OPTIONS.length
  return STATISTIC_OPTIONS[nextIndex]?.value ?? 'average'
}

interface StatisticControlProps {
  readonly label: string
  readonly value: MetricStatistic
  readonly onChange: (value: MetricStatistic) => void
}

function SegmentedControl(props: StatisticControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={1}
      variant="outline"
      size="sm"
      aria-label={`${props.label}统计口径`}
      className="rounded-(--radius-ui-md) bg-(--cf-surface-recessed) p-1 shadow-none"
      onValueChange={(next) => {
        if (isMetricStatistic(next)) props.onChange(next)
      }}
    >
      {STATISTIC_OPTIONS.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={`${props.label}${option.label}`}
          className="h-7 min-w-10 rounded-(--radius-ui-sm) border-0 bg-transparent px-2 text-ui-xs text-muted-foreground shadow-none hover:bg-card/70 hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.06)] data-[state=on]:bg-card data-[state=on]:text-foreground"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function PillControl(props: StatisticControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={2}
      variant="outline"
      size="sm"
      aria-label={`${props.label}统计口径`}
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
          className="h-7 min-w-11 rounded-full border-0 bg-card px-2.5 text-ui-xs text-muted-foreground shadow-[0_0_0_1px_var(--cf-line-overlay)] hover:bg-(--cf-surface-recessed) hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary aria-pressed:shadow-[0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)] data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function UnderlineControl(props: StatisticControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={3}
      variant="default"
      size="sm"
      aria-label={`${props.label}统计口径`}
      className="rounded-none shadow-none"
      onValueChange={(next) => {
        if (isMetricStatistic(next)) props.onChange(next)
      }}
    >
      {STATISTIC_OPTIONS.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={`${props.label}${option.label}`}
          className="relative h-8 min-w-0 rounded-none bg-transparent px-1.5 text-ui-xs text-muted-foreground shadow-none after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:origin-left after:scale-x-0 after:bg-primary after:transition-transform after:content-[''] hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:after:scale-x-100 data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:after:scale-x-100"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function MenuControl(props: StatisticControlProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`${props.label}统计口径：${STATISTIC_LABELS[props.value]}`}
        >
          <SlidersHorizontalIcon className="text-muted-foreground" aria-hidden="true" />
          {STATISTIC_LABELS[props.value]}
          <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        <DropdownMenuRadioGroup
          value={props.value}
          onValueChange={(next) => {
            if (isMetricStatistic(next)) props.onChange(next)
          }}
        >
          {STATISTIC_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StepperControl(props: StatisticControlProps) {
  const previous = STATISTIC_LABELS[nextStatistic(props.value, -1)]
  const next = STATISTIC_LABELS[nextStatistic(props.value, 1)]

  return (
    <div
      role="group"
      aria-label={`${props.label}统计口径`}
      className="inline-flex h-(--control-sm) items-center rounded-(--radius-ui-md) bg-card shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.05)]"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="rounded-r-none"
        aria-label={`切换到${previous}`}
        title={`切换到${previous}`}
        onClick={() => props.onChange(nextStatistic(props.value, -1))}
      >
        <ChevronLeftIcon aria-hidden="true" />
      </Button>
      <span
        aria-live="polite"
        className="grid min-w-14 place-items-center border-x border-(--cf-line) px-2 text-ui-xs font-medium text-foreground"
      >
        {STATISTIC_LABELS[props.value]}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="rounded-l-none"
        aria-label={`切换到${next}`}
        title={`切换到${next}`}
        onClick={() => props.onChange(nextStatistic(props.value, 1))}
      >
        <ChevronRightIcon aria-hidden="true" />
      </Button>
    </div>
  )
}

interface PreviewPlotProps {
  readonly statistic: MetricStatistic
}

function PreviewPlot(props: PreviewPlotProps) {
  const factor = STATISTIC_FACTORS[props.statistic]

  return (
    <div className="space-y-4" aria-label={`当前示意数据为${STATISTIC_LABELS[props.statistic]}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-ui-2xs text-muted-foreground">网关延迟损失</div>
          <div className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
            {STATISTIC_VALUES_MS[props.statistic]}
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 text-ui-2xs text-muted-foreground">
          <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
          网关 · {STATISTIC_LABELS[props.statistic]}
        </div>
      </div>
      <div className="relative h-24 overflow-hidden rounded-(--radius-ui-sm) bg-(--cf-surface-recessed)/55 px-3 pt-3">
        <div className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-dashed border-(--cf-line)" />
        <div className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-dashed border-(--cf-line)" />
        <div className="relative grid h-full grid-cols-12 items-end gap-1.5">
          {PREVIEW_BARS.map((height, index) => (
            <span
              key={`${height}-${String(index)}`}
              className="min-h-1 rounded-t-[2px] bg-primary/70 transition-[height,opacity] duration-300"
              style={{ height: `${Math.round(height * factor)}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

interface DemoCardProps {
  readonly number: string
  readonly description: string
  readonly children: (props: StatisticControlProps) => React.ReactNode
}

function DemoCard(props: DemoCardProps) {
  const [statistic, setStatistic] = useState<MetricStatistic>('p95')

  return (
    <ChartCard
      title={`${props.number} · 延迟损失`}
      description={props.description}
      actions={props.children({
        label: '延迟损失',
        value: statistic,
        onChange: setStatistic,
      })}
      bodyClassName="p-4"
    >
      <PreviewPlot statistic={statistic} />
    </ChartCard>
  )
}

export function MonitorStatControlsPage() {
  return (
    <ManageContent
      title="统计口径控件候选"
      description="5 套监控图表头部控件，点击可切换口径并观察图形变化。"
    >
      <div className="grid gap-4 xl:grid-cols-2">
        <DemoCard
          number="01"
          description="分段内嵌 · 最近 7 天"
        >
          {(props) => <SegmentedControl {...props} />}
        </DemoCard>
        <DemoCard
          number="02"
          description="独立胶囊 · 最近 7 天"
        >
          {(props) => <PillControl {...props} />}
        </DemoCard>
        <DemoCard
          number="03"
          description="下划线标签 · 最近 7 天"
        >
          {(props) => <UnderlineControl {...props} />}
        </DemoCard>
        <DemoCard
          number="04"
          description="单选菜单 · 最近 7 天"
        >
          {(props) => <MenuControl {...props} />}
        </DemoCard>
        <DemoCard
          number="05"
          description="步进切换 · 最近 7 天"
        >
          {(props) => <StepperControl {...props} />}
        </DemoCard>
      </div>
    </ManageContent>
  )
}
