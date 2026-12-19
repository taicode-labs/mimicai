import type { ComponentType, CSSProperties, ReactNode } from 'react'
import { TimerIcon, ZapIcon } from 'lucide-react'

import { SurfaceCard } from '@taicode/common-web/components'

import { ManageContent } from '@root/base/layout/manage/layout'

interface MetricDetail {
  readonly label: string
  readonly value: string
}

interface MetricSample {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly accent: string
  readonly icon: ComponentType<{ className?: string; style?: CSSProperties }>
  readonly details: readonly MetricDetail[]
}

interface CandidateProps {
  readonly code: string
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}

interface MetricProps {
  readonly metric: MetricSample
}

interface MetricDetailsProps extends MetricProps {
  readonly className?: string
  readonly columnsClassName?: string
}

const LATENCY_COLOR = 'var(--chart-cat-1)'
const SPEED_COLOR = 'var(--chart-cat-5)'

const LATENCY_METRIC: MetricSample = {
  key: 'latency',
  label: 'OSW 本地代理损失',
  value: '+33.3ms',
  accent: LATENCY_COLOR,
  icon: TimerIcon,
  details: [
    { label: '平均', value: '+72.2ms' },
    { label: '95% CI', value: '+59.8ms–+84.6ms' },
    { label: 'P95', value: '+366ms' },
  ],
}

const SPEED_METRIC: MetricSample = {
  key: 'speed',
  label: '速度损失',
  value: '+0.08%',
  accent: SPEED_COLOR,
  icon: ZapIcon,
  details: [
    { label: '生成 P50', value: '+0.08%' },
    { label: '吞吐 P50', value: '+0.08%' },
  ],
}

const METRICS = [LATENCY_METRIC, SPEED_METRIC] as const

function accentStyle(metric: MetricSample) {
  return {
    color: metric.accent,
    backgroundColor: `color-mix(in srgb, ${metric.accent} 12%, transparent)`,
  }
}

function detailGridClass(metric: MetricSample): string {
  return metric.details.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
}

function MetricLabel(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-sm)"
        style={accentStyle(props.metric)}
      >
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 truncate text-ui-xs font-medium text-foreground">
        {props.metric.label}
      </span>
      <span className="shrink-0 rounded-(--radius-ui-2xs) border border-(--cf-line-overlay) px-1.5 py-0.5 font-mono text-ui-2xs text-muted-foreground">
        P50
      </span>
    </span>
  )
}

function MetricDetails(props: MetricDetailsProps) {
  return (
    <dl className={`grid min-w-0 ${props.columnsClassName ?? detailGridClass(props.metric)} ${props.className ?? ''}`}>
      {props.metric.details.map((detail) => (
        <div key={detail.label} className="min-w-0">
          <dt className="truncate text-ui-2xs text-muted-foreground">{detail.label}</dt>
          <dd className="mt-0.5 truncate font-mono text-ui-2xs font-medium text-foreground tabular-nums" title={detail.value}>
            {detail.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Candidate(props: CandidateProps) {
  return (
    <section className="min-w-0 space-y-2.5">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-ui-xs font-semibold text-primary">{props.code}</span>
          <h2 className="text-ui-sm font-semibold text-foreground">{props.title}</h2>
        </div>
        <p className="mt-0.5 text-ui-xs leading-5 text-muted-foreground">{props.description}</p>
      </div>
      {props.children}
    </section>
  )
}

function StructuredMetric(props: MetricProps) {
  return (
    <SurfaceCard bare className="overflow-hidden">
      <div className="px-4 py-3">
        <MetricLabel metric={props.metric} />
        <div className="mt-2 font-mono text-ui-xl font-semibold text-foreground tabular-nums">
          {props.metric.value}
        </div>
      </div>
      <MetricDetails
        metric={props.metric}
        className={`divide-x divide-(--cf-line) border-t border-(--cf-line) bg-(--cf-surface-recessed)/35 [&>div]:px-4 [&>div]:py-2`}
      />
    </SurfaceCard>
  )
}

function RailMetric(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <SurfaceCard bare>
      <div className="grid min-w-0 grid-cols-[auto_minmax(130px,0.7fr)_minmax(0,1.3fr)] items-center gap-3 px-3.5 py-3">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-(--radius-ui-md)"
          style={accentStyle(props.metric)}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 border-l border-(--cf-line) pl-3">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-ui-2xs text-muted-foreground">{props.metric.label}</span>
            <span className="font-mono text-ui-2xs text-muted-foreground">P50</span>
          </div>
          <div className="mt-0.5 font-mono text-ui-lg font-semibold text-foreground tabular-nums">
            {props.metric.value}
          </div>
        </div>
        <MetricDetails
          metric={props.metric}
          className={`gap-4 border-l border-(--cf-line) pl-4`}
        />
      </div>
    </SurfaceCard>
  )
}

function SplitMetric(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <SurfaceCard bare className="overflow-hidden">
      <div className="grid min-w-0 grid-cols-[minmax(150px,0.82fr)_minmax(0,1.18fr)]">
        <div
          className="min-w-0 border-r border-(--cf-line) px-4 py-3"
          style={{ backgroundColor: `color-mix(in srgb, ${props.metric.accent} 7%, var(--cf-surface))` }}
        >
          <div className="flex items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-full" style={accentStyle(props.metric)}>
              <Icon className="size-3.5" />
            </span>
            <span className="min-w-0 truncate text-ui-2xs font-medium text-muted-foreground">
              {props.metric.label}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-ui-xl font-semibold text-foreground tabular-nums">
              {props.metric.value}
            </span>
            <span className="font-mono text-ui-2xs text-muted-foreground">P50</span>
          </div>
        </div>
        <MetricDetails
          metric={props.metric}
          columnsClassName={props.metric.details.length === 3
            ? 'grid-cols-[minmax(56px,0.65fr)_minmax(122px,1.3fr)_minmax(74px,0.9fr)]'
            : 'grid-cols-2'}
          className={`items-center gap-3 self-center px-4 py-3 [&>div+div]:border-l [&>div+div]:border-(--cf-line) [&>div+div]:pl-3`}
        />
      </div>
    </SurfaceCard>
  )
}

function DialMetric(props: MetricProps) {
  return (
    <SurfaceCard bare className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-(--cf-line) px-4 py-2.5">
        <MetricLabel metric={props.metric} />
        <span className="text-ui-2xs text-muted-foreground">当天</span>
      </div>
      <div
        className={`grid min-w-0 divide-x divide-(--cf-line) ${
          props.metric.details.length === 3
            ? 'grid-cols-[1fr_0.85fr_1.45fr_0.85fr]'
            : 'grid-cols-[1.15fr_1fr_1fr]'
        }`}
      >
        <div className="min-w-0 px-3 py-2.5">
          <div className="text-ui-2xs text-muted-foreground">P50</div>
          <div className="mt-1 font-mono text-ui-lg font-semibold text-foreground tabular-nums">
            {props.metric.value}
          </div>
        </div>
        {props.metric.details.map((detail) => (
          <div key={detail.label} className="min-w-0 px-2.5 py-2.5">
            <div className="truncate text-ui-2xs text-muted-foreground">{detail.label}</div>
            <div className="mt-1 truncate font-mono text-ui-2xs font-medium text-foreground tabular-nums" title={detail.value}>
              {detail.value}
            </div>
          </div>
        ))}
      </div>
    </SurfaceCard>
  )
}

function PillMetric(props: MetricProps) {
  return (
    <div
      className="relative min-w-0 overflow-hidden rounded-(--radius-ui-lg) border border-(--cf-line-overlay) bg-card px-4 py-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)]"
    >
      <span
        className="absolute inset-y-0 left-0 w-[3px]"
        style={{ backgroundColor: props.metric.accent }}
        aria-hidden="true"
      />
      <MetricLabel metric={props.metric} />
      <div className="mt-2.5 font-mono text-ui-xl font-semibold text-foreground tabular-nums">
        {props.metric.value}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-(--cf-line) pt-2">
        {props.metric.details.map((detail) => (
          <span
            key={detail.label}
            className="inline-flex items-center gap-1 rounded-full bg-(--cf-surface-recessed) px-2 py-1 text-ui-2xs text-muted-foreground"
            title={`${detail.label} ${detail.value}`}
          >
            <span>{detail.label}</span>
            <span className="font-mono font-medium text-foreground tabular-nums">{detail.value}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function BoardMetricRow(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <div className="grid min-w-0 grid-cols-[minmax(170px,0.8fr)_minmax(110px,0.45fr)_minmax(0,1.35fr)] items-center gap-4 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-(--radius-ui-md)" style={accentStyle(props.metric)}>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-ui-xs font-medium text-foreground">{props.metric.label}</div>
          <div className="mt-0.5 text-ui-2xs text-muted-foreground">P50 读数</div>
        </div>
      </div>
      <div className="border-l border-(--cf-line) pl-4 font-mono text-ui-lg font-semibold text-foreground tabular-nums">
        {props.metric.value}
      </div>
      <MetricDetails
        metric={props.metric}
        className="gap-4 border-l border-(--cf-line) pl-4"
      />
    </div>
  )
}

function DualColumnMetric(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <Icon className="size-3.5 shrink-0" style={{ color: props.metric.accent }} />
          <span className="truncate text-ui-xs font-medium text-foreground">{props.metric.label}</span>
        </span>
        <span className="font-mono text-ui-2xs text-muted-foreground">P50</span>
      </div>
      <div className="mt-2 font-mono text-ui-xl font-semibold text-foreground tabular-nums">
        {props.metric.value}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-(--cf-line) pt-2">
        {props.metric.details.map((detail) => (
          <span key={detail.label} className="whitespace-nowrap text-ui-2xs text-muted-foreground">
            {detail.label}{' '}
            <span className="font-mono font-medium text-foreground tabular-nums">{detail.value}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function HeaderStripMetric(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <SurfaceCard bare className="overflow-hidden">
      <div
        className="flex h-8 items-center justify-between border-b border-(--cf-line) px-3"
        style={{ backgroundColor: `color-mix(in srgb, ${props.metric.accent} 7%, var(--cf-surface-elevated))` }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" style={{ color: props.metric.accent }} />
          <span className="truncate text-ui-2xs font-medium text-foreground">{props.metric.label}</span>
        </span>
        <span className="font-mono text-ui-2xs text-muted-foreground">P50</span>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(120px,0.55fr)_minmax(0,1.45fr)] items-center gap-3 px-4 py-3">
        <div className="border-r border-(--cf-line) pr-3 font-mono text-ui-xl font-semibold text-foreground tabular-nums">
          {props.metric.value}
        </div>
        <MetricDetails
          metric={props.metric}
          columnsClassName={props.metric.details.length === 3
            ? 'grid-cols-[minmax(54px,0.65fr)_minmax(122px,1.35fr)_minmax(68px,0.8fr)]'
            : 'grid-cols-2'}
          className="gap-3 [&>div+div]:border-l [&>div+div]:border-(--cf-line) [&>div+div]:pl-3"
        />
      </div>
    </SurfaceCard>
  )
}

function OutlineMetric(props: MetricProps) {
  const Icon = props.metric.icon
  return (
    <div className="min-w-0 rounded-(--radius-ui-lg) border border-(--cf-line-strong) bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-2 border-b border-(--cf-line) pb-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded border border-(--cf-line-strong)" style={{ color: props.metric.accent }}>
            <Icon className="size-3" />
          </span>
          <span className="truncate text-ui-xs font-semibold text-foreground">{props.metric.label}</span>
        </span>
        <span className="font-mono text-ui-2xs text-muted-foreground">P50</span>
      </div>
      <div className="mt-3 flex min-w-0 items-end justify-between gap-4">
        <div className="shrink-0 font-mono text-ui-xl font-semibold text-foreground tabular-nums">
          {props.metric.value}
        </div>
        <dl className="flex min-w-0 flex-wrap justify-end gap-x-3 gap-y-1">
          {props.metric.details.map((detail) => (
            <div key={detail.label} className="text-right">
              <dt className="text-ui-2xs text-muted-foreground">{detail.label}</dt>
              <dd className="font-mono text-ui-xs font-medium text-foreground tabular-nums">{detail.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}

function AccentTopMetric(props: MetricProps) {
  return (
    <SurfaceCard bare className="overflow-hidden">
      <div className="h-[3px] w-full" style={{ backgroundColor: props.metric.accent }} aria-hidden="true" />
      <div className="px-4 py-3">
        <MetricLabel metric={props.metric} />
        <div className="mt-2.5 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-end gap-5">
          <div className="font-mono text-ui-xl font-semibold text-foreground tabular-nums">
            {props.metric.value}
          </div>
          <MetricDetails
            metric={props.metric}
            columnsClassName={props.metric.details.length === 3
              ? 'grid-cols-[minmax(56px,0.65fr)_minmax(122px,1.35fr)_minmax(70px,0.8fr)]'
              : 'grid-cols-2'}
            className={`gap-3 border-l border-(--cf-line) pl-4 [&>div+div]:border-l [&>div+div]:border-(--cf-line) [&>div+div]:pl-3`}
          />
        </div>
      </div>
    </SurfaceCard>
  )
}

export function MonitorMetricCardsPage() {
  return (
    <ManageContent
      title="监控指标卡片方案候选"
      description="10 套实时监控详情指标卡布局。使用同一组延迟与速度示例数值，比较信息层级、密度与扫视效率。"
    >
      <div className="space-y-8">
        <Candidate
          code="A"
          title="分栏口径"
          description="主值独立成行，均值、置信区间和 P95 放进底部等宽分栏，所有数字都能完整展示。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <StructuredMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="B"
          title="三栏读数轨"
          description="图标、主读数、次要读数沿一条横向基线排列，密度高且扫视路径最短。"
        >
          <div className="grid gap-3">
            {METRICS.map((metric) => <RailMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="C"
          title="主次双区"
          description="左侧用指标色淡底突出 P50，右侧保持白底展示次要统计，主次关系最明确。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <SplitMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="D"
          title="数字表盘"
          description="把 P50 和其余统计做成统一数字列，像一块紧凑的指标表盘，比较感强。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <DialMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="E"
          title="主值加统计标签"
          description="大号 P50 保持主导，均值、区间和 P95 收进可换行的小标签，适合信息量多的指标。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <PillMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="F"
          title="双指标合板"
          description="延迟与速度共用一张白卡，上下两行以细线分隔，比两张灰块更安静、更整体。"
        >
          <SurfaceCard bare className="overflow-hidden divide-y divide-(--cf-line)">
            {METRICS.map((metric) => <BoardMetricRow key={metric.key} metric={metric} />)}
          </SurfaceCard>
        </Candidate>

        <Candidate
          code="G"
          title="单卡双栏"
          description="一个容器左右对照延迟与速度，数字和补充口径全部留在各自列内。"
        >
          <SurfaceCard bare className="overflow-hidden">
            <div className="grid divide-x divide-(--cf-line) lg:grid-cols-2">
              {METRICS.map((metric) => <DualColumnMetric key={metric.key} metric={metric} />)}
            </div>
          </SurfaceCard>
        </Candidate>

        <Candidate
          code="H"
          title="顶栏标题式"
          description="沿用 common 的浅色标题条语言，标题下直接放主值与统计明细，和页面其他分区最统一。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <HeaderStripMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="I"
          title="线框仪表"
          description="去掉灰底，仅用细边框、指标色图标和清晰数字分区，整体更轻、更专业。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <OutlineMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>

        <Candidate
          code="J"
          title="顶饰摘要"
          description="顶部只放一条指标色细线，主值与次要在同一区块内对齐，兼顾轻量感和识别度。"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            {METRICS.map((metric) => <AccentTopMetric key={metric.key} metric={metric} />)}
          </div>
        </Candidate>
      </div>
    </ManageContent>
  )
}
