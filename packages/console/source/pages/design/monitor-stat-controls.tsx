import { useState } from 'react'
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RefreshCwIcon,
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
  NativeSelect,
  NativeSelectOption,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  STATISTIC_LABELS,
  STATISTIC_OPTIONS,
  isMetricStatistic,
  type MetricStatistic,
} from '@root/base/monitor-statistic'
import { MonitorStatisticToolbar } from '@root/base/monitor-statistic-toggle'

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

function ConnectedSegmentedControl(props: StatisticControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={0}
      variant="outline"
      size="sm"
      aria-label={`${props.label}统计口径`}
      className="h-8 rounded-(--radius-ui-md) bg-(--cf-surface-recessed) p-0.5 shadow-[0_0_0_1px_var(--cf-line-overlay)]"
      onValueChange={(next) => {
        if (isMetricStatistic(next)) props.onChange(next)
      }}
    >
      {STATISTIC_OPTIONS.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={`${props.label}${option.label}`}
          className="h-7 min-w-11 rounded-none border-0 bg-transparent px-2 text-ui-xs text-muted-foreground shadow-none hover:bg-card/60 hover:text-foreground aria-pressed:bg-(--cf-primary-fill) aria-pressed:text-primary-foreground aria-pressed:shadow-none data-[state=on]:bg-(--cf-primary-fill) data-[state=on]:text-primary-foreground"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function CycleControl(props: StatisticControlProps) {
  const next = nextStatistic(props.value, 1)

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="bg-card px-2 shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.05)] hover:bg-(--cf-surface-recessed)"
      aria-label={`${props.label}当前${STATISTIC_LABELS[props.value]}，点击切换到${STATISTIC_LABELS[next]}`}
      title={`点击切换到${STATISTIC_LABELS[next]}`}
      onClick={() => props.onChange(next)}
    >
      <RefreshCwIcon className="text-muted-foreground" aria-hidden="true" />
      <span className="text-muted-foreground">口径</span>
      <span className="font-semibold text-foreground">{STATISTIC_LABELS[props.value]}</span>
    </Button>
  )
}

function KeycapControl(props: StatisticControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={props.value}
      spacing={1}
      variant="default"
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
          className="h-8 min-w-10 rounded-(--radius-ui-sm) border-0 bg-card px-2 text-ui-xs text-muted-foreground shadow-[0_2px_0_var(--cf-line-overlay),0_0_0_1px_var(--cf-line-overlay)] hover:bg-(--cf-surface-recessed) hover:text-foreground aria-pressed:translate-y-0.5 aria-pressed:bg-primary/10 aria-pressed:text-primary aria-pressed:shadow-[0_1px_0_var(--cf-line-overlay),0_0_0_1px_color-mix(in_oklab,var(--primary)_30%,transparent)] data-[state=on]:translate-y-0.5 data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

function RangeControl(props: StatisticControlProps) {
  const activeIndex = STATISTIC_OPTIONS.findIndex((option) => option.value === props.value)

  return (
    <div className="w-44 px-1">
      <input
        type="range"
        min={0}
        max={STATISTIC_OPTIONS.length - 1}
        step={1}
        value={activeIndex}
        aria-label={`${props.label}统计口径：${STATISTIC_LABELS[props.value]}`}
        className="block h-1.5 w-full cursor-pointer accent-primary"
        onChange={(event) => {
          const option = STATISTIC_OPTIONS[Number(event.currentTarget.value)]
          if (option !== undefined) props.onChange(option.value)
        }}
      />
      <div className="mt-1 grid grid-cols-4 text-center text-[9px] leading-none text-muted-foreground">
        {STATISTIC_OPTIONS.map((option) => (
          <span
            key={option.value}
            className={option.value === props.value
              ? 'font-semibold text-foreground'
              : undefined}
          >
            {option.label}
          </span>
        ))}
      </div>
    </div>
  )
}

function SelectControl(props: StatisticControlProps) {
  return (
    <Select
      value={props.value}
      onValueChange={(next) => {
        if (isMetricStatistic(next)) props.onChange(next)
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-32 gap-1 pl-2 text-ui-xs"
        aria-label={`${props.label}统计口径`}
      >
        <span className="text-muted-foreground">统计</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="min-w-28">
        {STATISTIC_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function NativeSelectControl(props: StatisticControlProps) {
  return (
    <NativeSelect
      size="sm"
      value={props.value}
      aria-label={`${props.label}统计口径`}
      className="w-24"
      onChange={(event) => {
        if (isMetricStatistic(event.currentTarget.value)) {
          props.onChange(event.currentTarget.value)
        }
      }}
    >
      {STATISTIC_OPTIONS.map((option) => (
        <NativeSelectOption key={option.value} value={option.value}>
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

function PopoverGridControl(props: StatisticControlProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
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
      </PopoverTrigger>
      <PopoverContent align="end" className="w-40 p-2">
        <div
          role="group"
          aria-label={`${props.label}统计口径`}
          className="grid grid-cols-2 gap-1.5"
        >
          {STATISTIC_OPTIONS.map((option) => {
            const selected = option.value === props.value
            return (
              <Button
                key={option.value}
                type="button"
                variant={selected ? 'default' : 'ghost'}
                size="sm"
                aria-pressed={selected}
                aria-label={`${props.label}${option.label}`}
                onClick={() => props.onChange(option.value)}
              >
                {option.label}
              </Button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function RadioDotControl(props: StatisticControlProps) {
  return (
    <RadioGroup
      value={props.value}
      aria-label={`${props.label}统计口径`}
      className="flex w-auto items-center gap-0.5 rounded-(--radius-ui-md) bg-card p-1 shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.05)]"
      onValueChange={(next) => {
        if (isMetricStatistic(next)) props.onChange(next)
      }}
    >
      {STATISTIC_OPTIONS.map((option) => {
        const selected = option.value === props.value
        return (
          <label
            key={option.value}
            className={selected
              ? 'inline-flex h-6 cursor-pointer items-center gap-1 rounded-(--radius-ui-xs) bg-primary/8 px-1.5 text-ui-xs text-foreground'
              : 'inline-flex h-6 cursor-pointer items-center gap-1 rounded-(--radius-ui-xs) px-1.5 text-ui-xs text-muted-foreground transition-colors hover:bg-(--cf-surface-recessed) hover:text-foreground'}
          >
            <RadioGroupItem
              value={option.value}
              className="size-3"
              aria-label={`${props.label}${option.label}`}
            />
            {option.label}
          </label>
        )
      })}
    </RadioGroup>
  )
}

function SlidingIndicatorControl(props: StatisticControlProps) {
  const activeIndex = Math.max(
    0,
    STATISTIC_OPTIONS.findIndex((option) => option.value === props.value),
  )

  return (
    <div
      role="group"
      aria-label={`${props.label}统计口径`}
      className="relative inline-grid h-8 w-[176px] grid-cols-4 rounded-full bg-(--cf-surface-recessed) p-0.5 shadow-[inset_0_0_0_1px_var(--cf-line)]"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(25%-1px)] rounded-full bg-card shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.06)] transition-transform duration-200"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />
      {STATISTIC_OPTIONS.map((option) => {
        const selected = option.value === props.value
        return (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={selected}
            aria-label={`${props.label}${option.label}`}
            className={selected
              ? 'relative z-10 h-7 min-w-0 rounded-full bg-transparent px-0 text-ui-xs text-foreground hover:bg-transparent'
              : 'relative z-10 h-7 min-w-0 rounded-full bg-transparent px-0 text-ui-xs text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent'}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </Button>
        )
      })}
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
      description="15 套监控图表头部控件，点击可切换口径并观察图形变化。"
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
        <DemoCard
          number="06"
          description="高对比分段 · 最近 7 天"
        >
          {(props) => <ConnectedSegmentedControl {...props} />}
        </DemoCard>
        <DemoCard
          number="07"
          description="文字工具栏 · 最近 7 天"
        >
          {(props) => <MonitorStatisticToolbar {...props} />}
        </DemoCard>
        <DemoCard
          number="08"
          description="单击循环 · 最近 7 天"
        >
          {(props) => <CycleControl {...props} />}
        </DemoCard>
        <DemoCard
          number="09"
          description="实体键帽 · 最近 7 天"
        >
          {(props) => <KeycapControl {...props} />}
        </DemoCard>
        <DemoCard
          number="10"
          description="滑轨档位 · 最近 7 天"
        >
          {(props) => <RangeControl {...props} />}
        </DemoCard>
        <DemoCard
          number="11"
          description="组合选择框 · 最近 7 天"
        >
          {(props) => <SelectControl {...props} />}
        </DemoCard>
        <DemoCard
          number="12"
          description="原生下拉 · 最近 7 天"
        >
          {(props) => <NativeSelectControl {...props} />}
        </DemoCard>
        <DemoCard
          number="13"
          description="2×2 弹出面板 · 最近 7 天"
        >
          {(props) => <PopoverGridControl {...props} />}
        </DemoCard>
        <DemoCard
          number="14"
          description="单选圆点 · 最近 7 天"
        >
          {(props) => <RadioDotControl {...props} />}
        </DemoCard>
        <DemoCard
          number="15"
          description="滑动指示器 · 最近 7 天"
        >
          {(props) => <SlidingIndicatorControl {...props} />}
        </DemoCard>
      </div>
    </ManageContent>
  )
}
