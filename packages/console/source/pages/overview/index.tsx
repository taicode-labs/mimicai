import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  PlayIcon,
  PlusIcon,
  RadioTowerIcon,
  RefreshCwIcon,
  ServerIcon,
} from 'lucide-react'

import { useServiceState } from '@taicode/common-web/core'
import { StatusText, SurfaceCard } from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'
import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  formatSpeed,
  isRunActive,
  monitorStatusLabel,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { speedLossRatio } from '@root/gateway-loss'
import { measurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import type { DatasetProtocol, MonitorView, TestRunView } from '@root/services/mimicai'

const FLOW_NODE_CLASS = [
  'group relative flex h-10 w-full min-w-0 shrink-0 items-center gap-1.5 rounded-lg',
  'bg-card px-3 text-left text-[14px] leading-5 font-medium text-foreground outline-none',
  'shadow-[0_0_0_1px_var(--cf-line-overlay-strong),0_4px_6px_-1px_rgb(0_0_0/0.07),0_2px_4px_-2px_rgb(0_0_0/0.07)]',
  'transition-colors hover:bg-(--cf-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-2',
  'dark:shadow-[0_0_0_1px_var(--cf-line-overlay-strong),0_4px_6px_-1px_rgb(0_0_0/0.28),0_2px_4px_-2px_rgb(0_0_0/0.24)]',
].join(' ')

const FLOW_NODE_FRAME_CLASS = [
  'w-full rounded-xl border border-(--cf-line-overlay-strong)',
  'bg-(--cf-canvas-elevated) p-1',
].join(' ')

const FLOW_SERVICE_CLASS = [
  'relative block w-full min-w-0 overflow-hidden rounded-lg bg-card outline-none',
  'shadow-[0_0_0_1px_var(--cf-line-overlay),0_10px_15px_-3px_rgb(0_0_0/0.07),0_4px_6px_-4px_rgb(0_0_0/0.07)]',
  'transition-colors focus-visible:outline-2 focus-visible:outline-offset-2',
  'dark:shadow-[0_0_0_1px_var(--cf-line-overlay),0_10px_15px_-3px_rgb(0_0_0/0.3),0_4px_6px_-4px_rgb(0_0_0/0.24)]',
].join(' ')

const FLOW_CANVAS_WIDTH = 958
const FLOW_CANVAS_HEIGHT = 182

function weightedAverage(monitors: readonly MonitorView[], value: (monitor: MonitorView) => number | null, weight: (monitor: MonitorView) => number): number | null {
  let sum = 0
  let totalWeight = 0
  for (const monitor of monitors) {
    const current = value(monitor)
    const currentWeight = weight(monitor)
    if (current === null || currentWeight <= 0) continue
    sum += current * currentWeight
    totalWeight += currentWeight
  }
  return totalWeight === 0 ? null : sum / totalWeight
}

interface FlowCountBadgeProps {
  readonly value: ReactNode
  readonly emphasized?: boolean
}

function FlowCountBadge(props: FlowCountBadgeProps) {
  return (
    <span
      className={`flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded px-1 text-xs leading-none font-medium tabular-nums ${
        props.emphasized
          ? 'bg-neutral-500 text-white dark:bg-neutral-600 dark:text-neutral-50'
          : 'bg-neutral-200 text-muted-foreground dark:bg-neutral-800'
      }`}
    >
      {props.value}
    </span>
  )
}

interface FlowInputNodeProps {
  readonly to: string
  readonly title: string
  readonly count: ReactNode
  readonly emphasized?: boolean
  readonly className?: string
}

function FlowInputNode(props: FlowInputNodeProps) {
  return (
    <div className={`${FLOW_NODE_FRAME_CLASS}${props.className ? ` ${props.className}` : ''}`}>
      <RouterNavigationLink to={props.to} className={FLOW_NODE_CLASS}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{props.title}</span>
          <FlowCountBadge value={props.count} emphasized={props.emphasized} />
        </span>
        <ChevronDownIcon
          className="ml-auto size-4 shrink-0 text-muted-foreground/75"
          aria-hidden="true"
        />
      </RouterNavigationLink>
    </div>
  )
}

interface FlowStatusPillProps {
  readonly ready: boolean
  readonly children: ReactNode
}

function FlowStatusPill(props: FlowStatusPillProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full bg-card px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap shadow-[0_0_0_1px_var(--cf-line-overlay)] ${
        props.ready ? 'text-foreground' : 'text-muted-foreground'
      }`}
    >
      {props.ready ? (
        <span className="size-[7px] shrink-0 rounded-full bg-(--cf-success)" aria-hidden="true" />
      ) : null}
      {props.children}
    </span>
  )
}

interface FlowGatewayNodeProps {
  readonly loaded: boolean
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly configuredCount: number
  readonly className?: string
}

function FlowGatewayNode(props: FlowGatewayNodeProps) {
  const hasEndpoints = props.loaded && props.endpointCount > 0
  const hasCredentials = props.loaded
    && props.gatewayCount > 0
    && props.configuredCount === props.gatewayCount
  const ready = hasEndpoints

  return (
    <div
      className={`w-full rounded-xl border border-(--cf-line-overlay) bg-(--cf-canvas-elevated) p-1${
        props.className ? ` ${props.className}` : ''
      }`}
    >
      <RouterNavigationLink
        to="/gateways"
        aria-label="查看被测网关"
        className={FLOW_SERVICE_CLASS}
      >
        <header className="flex h-10 items-center gap-1.5 px-2.5">
          <ServerIcon className="size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium text-foreground">
            被测网关
          </p>
          <span
            className={`size-3.5 shrink-0 rounded-full border-[3px] ${
              ready
                ? 'border-[#dbeafe] bg-[#3b82f6] dark:border-[#1e3a8a]'
                : 'border-neutral-200 bg-neutral-400 dark:border-neutral-700 dark:bg-neutral-600'
            }`}
            title={ready ? '网关已就绪' : '网关尚未就绪'}
            aria-label={ready ? '网关已就绪' : '网关尚未就绪'}
          />
        </header>

        <div className="overflow-hidden rounded-b-lg border-t border-(--cf-line)">
          <section className="m-0 px-3 py-2.5">
            <h3 className="mb-1 text-[14px] leading-[21px] font-medium text-muted-foreground">
              配置状态
            </h3>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[14px] leading-5 text-foreground">已配置接口</p>
                <span className="h-px min-w-2 flex-1 bg-(--cf-line)" aria-hidden="true" />
                <FlowStatusPill ready={hasEndpoints}>
                  {props.loaded ? props.endpointCount : '—'}
                </FlowStatusPill>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[14px] leading-5 text-foreground">API Key（可选）</p>
                <span className="h-px min-w-2 flex-1 bg-(--cf-line)" aria-hidden="true" />
                <FlowStatusPill ready={hasCredentials}>
                  {props.loaded
                    ? `${props.configuredCount}/${props.gatewayCount}`
                    : '—'}
                </FlowStatusPill>
              </div>
            </div>
          </section>
        </div>
      </RouterNavigationLink>
    </div>
  )
}

interface FlowOutputNodeProps {
  readonly loaded: boolean
  readonly reportCount: number
  readonly latestReport: TestRunView | null
  readonly className?: string
}

function FlowOutputNode(props: FlowOutputNodeProps) {
  return (
    <div
      className={`w-full rounded-xl border border-(--cf-line-overlay-strong) bg-(--cf-canvas-elevated) p-1 pb-0${
        props.className ? ` ${props.className}` : ''
      }`}
    >
      <RouterNavigationLink to="/reports" className={FLOW_NODE_CLASS}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">MimicAI 模拟上游</span>
          <FlowCountBadge
            value={props.loaded ? props.reportCount : '—'}
            emphasized={props.loaded && props.reportCount > 0}
          />
        </span>
        <ChevronDownIcon
          className="ml-auto size-4 shrink-0 rotate-180 text-muted-foreground/75"
          aria-hidden="true"
        />
      </RouterNavigationLink>

      <div className="-mx-1 -mb-0.5 divide-y divide-(--cf-line) pt-0.5">
        <section className="m-0 px-3 py-2.5">
          <RouterNavigationLink
            to="/tasks"
            className="flex h-[22px] items-center justify-between gap-2 text-[15px] leading-[22px] text-muted-foreground no-underline hover:text-foreground hover:underline"
          >
            <span>新建测试任务</span>
            <PlusIcon className="size-4 shrink-0" aria-hidden="true" />
          </RouterNavigationLink>
        </section>

        <section className="m-0 px-3 py-2.5">
          <h3 className="mb-1 text-[14px] leading-[21px] font-medium text-muted-foreground">
            最近报告
          </h3>
          <div className="flex py-1">
            {props.latestReport ? (
              <RouterNavigationLink
                to="/reports/detail"
                search={{ runId: props.latestReport.id }}
                className="block min-w-0 max-w-full truncate text-[14px] leading-5 font-medium text-foreground no-underline hover:underline"
              >
                {props.latestReport.taskName}
              </RouterNavigationLink>
            ) : (
              <span className="truncate text-[14px] leading-5 text-muted-foreground">
                {props.loaded ? '暂无测试报告' : '正在读取报告'}
              </span>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function FlowCompactArrow() {
  return (
    <div className="flex justify-center py-0.5" aria-hidden="true">
      <ArrowDownIcon className="size-4 text-(--cf-neutral-400)" />
    </div>
  )
}

function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return '尚未运行'
  return formatRelativeTimeLabel(value, { locale: 'zh-CN' })
}

interface SectionLinkProps {
  readonly to: string
  readonly children: ReactNode
}

function SectionLink(props: SectionLinkProps) {
  return (
    <RouterNavigationLink
      to={props.to}
      className="inline-flex shrink-0 items-center gap-1 rounded-sm text-ui-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {props.children}
      <ArrowUpRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
    </RouterNavigationLink>
  )
}

interface PrimaryLinkProps {
  readonly to: string
  readonly children: ReactNode
}

function PrimaryLink(props: PrimaryLinkProps) {
  return (
    <RouterNavigationLink
      to={props.to}
      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-(--radius-ui-md) bg-foreground px-3 text-ui-xs font-medium text-background outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {props.children}
      <ArrowUpRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
    </RouterNavigationLink>
  )
}

interface OverviewMetricProps {
  readonly label: string
  readonly value: ReactNode
  readonly detail?: ReactNode
}

function OverviewMetric(props: OverviewMetricProps) {
  return (
    <div className="min-w-0 bg-card px-4 py-3.5">
      <dt className="truncate text-ui-2xs font-medium text-muted-foreground">
        {props.label}
      </dt>
      <dd className="mt-1 min-w-0">
        <span className="block truncate text-ui-lg font-semibold tracking-[-0.01em] text-foreground tabular-nums">
          {props.value}
        </span>
        {props.detail ? (
          <span className="mt-0.5 block truncate text-ui-2xs text-muted-foreground">
            {props.detail}
          </span>
        ) : null}
      </dd>
    </div>
  )
}

interface OverviewStatusCellProps {
  readonly label: string
  readonly value: ReactNode
  readonly detail: ReactNode
  readonly status?: ReactNode
}

function OverviewStatusCell(props: OverviewStatusCellProps) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <dt className="text-ui-2xs font-medium text-muted-foreground">{props.label}</dt>
      <dd className="mt-1 min-w-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-ui-lg font-semibold text-foreground tabular-nums">
            {props.value}
          </span>
          {props.status}
        </span>
        <span className="mt-0.5 block truncate text-ui-2xs text-muted-foreground">
          {props.detail}
        </span>
      </dd>
    </div>
  )
}

interface OverviewStatusStripProps {
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly runningCount: number
  readonly reportCount: number
  readonly enabledMonitorCount: number
  readonly monitorCount: number
  readonly attentionMonitorCount: number
  readonly latestReport: TestRunView | null
}

function OverviewStatusStrip(props: OverviewStatusStripProps) {
  return (
    <SurfaceCard bare padding="none" aria-label="运行状态">
      <dl className="grid grid-cols-1 gap-px bg-(--cf-line) sm:grid-cols-2 xl:grid-cols-4">
        <OverviewStatusCell
          label="被测网关"
          value={`${props.gatewayCount} 个`}
          status={<StatusText tone="success" className="text-ui-xs">已就绪</StatusText>}
          detail={`${props.endpointCount} 个协议入口可用`}
        />
        <OverviewStatusCell
          label="测试运行"
          value={`${props.runningCount} 个运行中`}
          detail={props.reportCount === 0 ? '尚未产生测试报告' : `共有 ${props.reportCount} 份测试报告`}
        />
        <OverviewStatusCell
          label="实时监控"
          value={`${props.enabledMonitorCount} / ${props.monitorCount}`}
          status={props.attentionMonitorCount > 0 ? (
            <StatusText tone="danger" className="text-ui-xs">
              {props.attentionMonitorCount} 个异常
            </StatusText>
          ) : props.enabledMonitorCount > 0 ? (
            <StatusText tone="success" className="text-ui-xs">运行正常</StatusText>
          ) : (
            <StatusText tone="neutral" className="text-ui-xs">未启用</StatusText>
          )}
          detail={props.monitorCount === 0
            ? '尚未配置监控'
            : `${props.enabledMonitorCount} 个正在持续采样`}
        />
        <OverviewStatusCell
          label="最近报告"
          value={props.latestReport === null
            ? '尚无'
            : formatRelativeTime(props.latestReport.startedTime ?? props.latestReport.createdTime)}
          detail={props.latestReport?.taskName ?? '运行测试任务后在这里汇总结果'}
        />
      </dl>
    </SurfaceCard>
  )
}

interface RecentRunsCardProps {
  readonly runs: readonly TestRunView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly loaded: boolean
}

function RecentRunsCard(props: RecentRunsCardProps) {
  const protocolById = new Map(props.protocols.map((protocol) => [protocol.id, protocol]))
  const labelsOf = (run: TestRunView) => measurementLabels(
    protocolById.get(run.config.protocol),
    run.config.streaming,
  )
  const sortedRuns = [...props.runs].sort((left, right) => {
    const leftTime = new Date(left.startedTime ?? left.createdTime).getTime()
    const rightTime = new Date(right.startedTime ?? right.createdTime).getTime()
    return rightTime - leftTime
  })
  const focusRun = sortedRuns.find((run) => isRunActive(run.status)) ?? sortedRuns[0] ?? null
  const otherRuns = focusRun === null
    ? []
    : sortedRuns.filter((run) => run.id !== focusRun.id).slice(0, 2)
  const labels = focusRun === null
    ? measurementLabels(undefined, true)
    : labelsOf(focusRun)
  const focusSpeedLoss = focusRun === null
    ? null
    : speedLossRatio(
        focusRun.summary.generationSpeedAvg,
        focusRun.summary.expectedGenerationSpeed,
      )
  const focusFailureRate = focusRun === null || focusRun.summary.total === 0
    ? null
    : focusRun.summary.failed / focusRun.summary.total

  return (
    <SurfaceCard
      title="最近测试"
      description="最近一次运行结果与关键性能"
      actions={<SectionLink to="/reports">全部报告</SectionLink>}
      bodyClassName="p-0"
      className="h-full"
    >
      {!props.loaded ? (
        <div className="flex min-h-[228px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
          正在读取测试报告...
        </div>
      ) : focusRun === null ? (
        <div className="flex min-h-[228px] flex-col items-center justify-center px-6 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
            <PlayIcon className="size-4" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-ui-sm font-semibold text-foreground">还没有测试报告</h3>
          <p className="mt-1 max-w-[320px] text-ui-xs leading-5 text-muted-foreground">
            <span className="block sm:inline">运行测试任务后，</span>
            <span className="block sm:inline">这里会汇总网关额外延迟、速度折损与失败率。</span>
          </p>
          <div className="mt-4">
            <PrimaryLink to="/tasks">前往测试任务</PrimaryLink>
          </div>
        </div>
      ) : (
        <>
          <RouterNavigationLink
            to="/reports/detail"
            search={{ runId: focusRun.id }}
            className="group block min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <div className="flex min-w-0 items-start justify-between gap-4 px-4 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <StatusText
                    tone={statusTone(focusRun.status)}
                    emphasize={statusTone(focusRun.status) === 'danger'}
                  >
                    {runStatusLabel(focusRun.status)}
                  </StatusText>
                  {focusRun.summary.turbo?.enabled ? (
                    <span className="text-ui-2xs font-medium text-muted-foreground">
                      Turbo 阶梯
                    </span>
                  ) : null}
                  <span className="text-ui-2xs text-muted-foreground">
                    {runTriggerLabel(focusRun.trigger)}
                    {' · '}
                    {formatRelativeTime(focusRun.startedTime ?? focusRun.createdTime)}
                  </span>
                </div>
                <h3 className="mt-2 truncate text-ui-lg font-semibold text-foreground transition-colors group-hover:text-foreground">
                  {focusRun.taskName}
                </h3>
                <p className="mt-0.5 truncate text-ui-xs text-muted-foreground">
                  {focusRun.gatewayName}
                  {' · '}
                  {focusRun.summary.total} 次测试请求
                  {' · '}
                  耗时 {formatDuration(focusRun.summary.durationMs)}
                </p>
              </div>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors group-hover:bg-(--cf-surface-hover) group-hover:text-foreground">
                <ArrowUpRightIcon className="size-4" aria-hidden="true" />
              </span>
            </div>

            <dl className="grid grid-cols-1 gap-px border-t border-(--cf-line) bg-(--cf-line) sm:grid-cols-3">
              <OverviewMetric
                label="网关额外延迟 P50"
                value={formatMs(focusRun.summary.gatewayLatencyP50Ms)}
                detail={`平均 ${formatMs(focusRun.summary.gatewayLatencyAvgMs)} · P95 ${formatMs(focusRun.summary.gatewayLatencyP95Ms)}`}
              />
              <OverviewMetric
                label="生成速度折损"
                value={focusSpeedLoss === null ? '—' : formatPercent(focusSpeedLoss)}
                detail={focusSpeedLoss === null
                  ? '暂无速度样本'
                  : `实测 ${formatSpeed(focusRun.summary.generationSpeedAvg, labels.speedUnit)}`}
              />
              <OverviewMetric
                label="失败率"
                value={formatPercent(focusFailureRate)}
                detail={focusFailureRate === null
                  ? '暂无正式请求'
                  : `${focusRun.summary.failed} / ${focusRun.summary.total} 条失败`}
              />
            </dl>

            {focusRun.summary.turbo?.enabled ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-(--cf-line) bg-(--cf-surface-recessed) px-4 py-2.5 text-ui-xs">
                <span className="font-medium text-foreground">Turbo 阶梯压测</span>
                <span className="text-muted-foreground">
                  最大稳定并发
                  {' '}
                  <strong className="font-medium text-foreground tabular-nums">
                    {focusRun.summary.turbo.maxStableConcurrency ?? '—'}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  峰值吞吐
                  {' '}
                  <strong className="font-medium text-foreground tabular-nums">
                    {formatSpeed(focusRun.summary.turbo.peakThroughputSpeed, labels.speedUnit)}
                  </strong>
                </span>
              </div>
            ) : null}
          </RouterNavigationLink>

          {otherRuns.length > 0 ? (
            <div className="divide-y divide-(--cf-line) border-t border-(--cf-line)">
              {otherRuns.map((run) => (
                <RouterNavigationLink
                  key={run.id}
                  to="/reports/detail"
                  search={{ runId: run.id }}
                  className="group flex min-w-0 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <StatusText
                    tone={statusTone(run.status)}
                    emphasize={statusTone(run.status) === 'danger'}
                    className="w-[64px] shrink-0"
                  >
                    {runStatusLabel(run.status)}
                  </StatusText>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui-xs font-medium text-foreground">
                      {run.taskName}
                    </span>
                    <span className="block truncate text-ui-2xs text-muted-foreground">
                      {run.gatewayName}
                      {' · '}
                      {formatRelativeTime(run.startedTime ?? run.createdTime)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-ui-xs font-medium text-foreground tabular-nums">
                    {formatMs(run.summary.gatewayLatencyP50Ms)}
                  </span>
                  <ArrowUpRightIcon
                    className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </RouterNavigationLink>
              ))}
            </div>
          ) : null}
        </>
      )}
    </SurfaceCard>
  )
}

function monitorAttentionRank(monitor: MonitorView): number {
  if (!monitor.enabled) return 4
  const status = monitor.lastStatus?.toLowerCase()
  if (status === 'failed' || status === 'error') return 0
  if (status === null) return 2
  if (status === 'success' || status === 'ok') return 1
  return 3
}

interface MonitorHealthCardProps {
  readonly monitors: readonly MonitorView[]
  readonly loaded: boolean
  readonly successCount: number
  readonly sampleTotal: number
  readonly gatewayLatencyAverage: number | null
}

function MonitorHealthCard(props: MonitorHealthCardProps) {
  const enabledMonitors = props.monitors.filter((monitor) => monitor.enabled)
  const visibleMonitors = [...props.monitors]
    .sort((left, right) => {
      const rankDifference = monitorAttentionRank(left) - monitorAttentionRank(right)
      if (rankDifference !== 0) return rankDifference
      const leftTime = new Date(left.lastSampleTime ?? left.updatedTime).getTime()
      const rightTime = new Date(right.lastSampleTime ?? right.updatedTime).getTime()
      return rightTime - leftTime
    })
    .slice(0, 3)

  return (
    <SurfaceCard
      title="实时监控"
      description="持续采样与异常状态"
      actions={<SectionLink to="/monitors">管理监控</SectionLink>}
      bodyClassName="p-0"
      className="h-full"
    >
      {!props.loaded ? (
        <div className="flex min-h-[228px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
          正在读取监控状态...
        </div>
      ) : props.monitors.length === 0 ? (
        <div className="flex min-h-[228px] flex-col items-center justify-center px-6 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
            <RadioTowerIcon className="size-4" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-ui-sm font-semibold text-foreground">持续监控尚未开始</h3>
          <p className="mt-1 max-w-[340px] text-ui-xs leading-5 text-muted-foreground">
            <span className="block sm:inline">启用后按固定间隔采样，持续记录</span>
            <span className="block sm:inline">网关额外延迟、速度折损与失败率。</span>
          </p>
          <div className="mt-4">
            <PrimaryLink to="/monitors">配置实时监控</PrimaryLink>
          </div>
        </div>
      ) : enabledMonitors.length === 0 ? (
        <div className="flex min-h-[228px] flex-col items-center justify-center px-6 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
            <RadioTowerIcon className="size-4" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-ui-sm font-semibold text-foreground">暂时没有启用中的监控</h3>
          <p className="mt-1 max-w-[340px] text-ui-xs leading-5 text-muted-foreground">
            <span className="block sm:inline">
              已有 {props.monitors.length} 个监控处于停用状态，
            </span>
            <span className="block sm:inline">启用后才会开始采样。</span>
          </p>
          <div className="mt-4">
            <PrimaryLink to="/monitors">查看全部监控</PrimaryLink>
          </div>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-1 gap-px bg-(--cf-line) sm:grid-cols-3">
            <OverviewMetric
              label="启用监控"
              value={`${enabledMonitors.length} / ${props.monitors.length}`}
              detail={`${enabledMonitors.length} 个正在持续采样`}
            />
            <OverviewMetric
              label="采样失败率"
              value={formatPercent(
                props.sampleTotal === 0
                  ? null
                  : (props.sampleTotal - props.successCount) / props.sampleTotal,
              )}
              detail={props.sampleTotal === 0
                ? '等待首次采样'
                : `${props.sampleTotal - props.successCount} / ${props.sampleTotal} 次失败`}
            />
            <OverviewMetric
              label="网关额外延迟均值"
              value={formatMs(props.gatewayLatencyAverage)}
              detail="已扣除模拟响应与基础探测"
            />
          </dl>

          <div className="divide-y divide-(--cf-line) border-t border-(--cf-line)">
            {visibleMonitors.map((monitor) => {
              const tone = monitor.enabled
                ? monitor.lastStatus === null
                  ? 'neutral'
                  : statusTone(monitor.lastStatus)
                : 'neutral'

              return (
                <RouterNavigationLink
                  key={monitor.id}
                  to="/monitors/detail"
                  search={{ monitorId: monitor.id }}
                  className="group flex min-w-0 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-ui-xs font-medium text-foreground">
                        {monitor.name}
                      </span>
                      <StatusText tone={tone} emphasize={tone === 'danger'}>
                        {monitorStatusLabel(monitor.lastStatus, monitor.enabled)}
                      </StatusText>
                    </span>
                    <span className="mt-0.5 block truncate text-ui-2xs text-muted-foreground">
                      {monitor.gatewayName}
                      {' · '}
                      {monitor.model}
                      {' · '}
                      {formatRelativeTime(monitor.lastSampleTime)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-ui-xs font-medium text-foreground tabular-nums">
                      {formatMs(monitor.summary.gatewayLatencyAvgMs)}
                    </span>
                    <span className="block text-ui-2xs text-muted-foreground tabular-nums">
                      {monitor.summary.total === 0
                        ? '暂无样本'
                        : `${monitor.summary.failed}/${monitor.summary.total} 失败`}
                    </span>
                  </span>
                  <ArrowUpRightIcon
                    className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </RouterNavigationLink>
              )
            })}
          </div>

          {props.monitors.length > visibleMonitors.length ? (
            <div className="border-t border-(--cf-line) px-4 py-2.5 text-right">
              <SectionLink to="/monitors">
                查看其余 {props.monitors.length - visibleMonitors.length} 个监控
              </SectionLink>
            </div>
          ) : null}
        </>
      )}
    </SurfaceCard>
  )
}

interface OnboardingCardProps {
  readonly gatewayComplete: boolean
  readonly dataComplete: boolean
  readonly validationComplete: boolean
}

function OnboardingCard(props: OnboardingCardProps) {
  const steps = [
    {
      title: '接入被测网关',
      detail: ['把网关的 AI 上游地址改为 MimicAI', '登记网关地址；需要时填写 API Key'],
      action: props.gatewayComplete ? '查看网关' : '添加网关',
      complete: props.gatewayComplete,
      to: '/gateways',
    },
    {
      title: '选择测试数据',
      detail: ['安装现成数据，或上传真实请求与响应', 'MimicAI 会按这些数据返回模拟结果'],
      action: props.dataComplete ? '管理数据' : '选择数据',
      complete: props.dataComplete,
      to: '/datasets',
    },
    {
      title: '创建并运行测试',
      detail: ['选择网关和测试数据，创建测试任务', '在报告里查看额外延迟、速度折损和失败率'],
      action: props.validationComplete ? '新建任务' : '开始测试',
      complete: props.validationComplete,
      to: '/tasks',
    },
  ] as const
  const completedCount = steps.filter((step) => step.complete).length
  const allComplete = completedCount === steps.length

  return (
    <SurfaceCard
      title="接入教程"
      description="3 步开始测试你的网关"
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
      className="h-full"
    >
      <div className="flex items-center justify-between gap-2 border-b border-(--cf-line) bg-(--cf-surface-recessed) px-4 py-2.5">
        <span className="text-ui-2xs text-muted-foreground">准备进度</span>
        <span className="inline-flex items-center gap-1.5 text-ui-2xs font-medium text-foreground tabular-nums">
          {allComplete ? (
            <span className="size-1.5 rounded-full bg-(--cf-success)" aria-hidden="true" />
          ) : null}
          {allComplete ? '已就绪' : `已完成 ${completedCount} / ${steps.length}`}
        </span>
      </div>

      <ol className="flex min-h-0 flex-1 flex-col divide-y divide-(--cf-line)">
        {steps.map((step, index) => (
          <li key={step.title} className="flex min-h-[72px] flex-1">
            <RouterNavigationLink
              to={step.to}
              className="group flex h-full w-full min-w-0 items-center gap-2.5 px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span
                className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold leading-none tabular-nums ${
                  step.complete
                    ? 'bg-(--cf-success-soft) text-(--cf-success)'
                    : 'bg-(--cf-surface-recessed) text-muted-foreground shadow-[0_0_0_1px_var(--cf-line)]'
                }`}
              >
                {step.complete ? (
                  <CheckIcon className="size-3" strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ui-sm font-medium text-foreground">
                  {step.title}
                </span>
                <span className="mt-1 block space-y-0.5 text-ui-xs leading-5 text-muted-foreground">
                  {step.detail.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </span>
              </span>
              <span className="shrink-0 text-ui-2xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                {step.action}
              </span>
              <ArrowUpRightIcon
                className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                aria-hidden="true"
              />
            </RouterNavigationLink>
          </li>
        ))}
      </ol>
    </SurfaceCard>
  )
}

export function OverviewPage() {
  const mimicaiService = useServices().mimicai
  const { monitors, gateways, tasks, reports, datasets } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)
  const [flowScale, setFlowScale] = useState(1)
  const flowCanvasRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitors(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
      mimicaiService.loadReports(),
      mimicaiService.loadDatasets(),
    ])
  }, [mimicaiService])

  useLayoutEffect(() => {
    const element = flowCanvasRef.current
    if (element === null) return

    const updateScale = () => {
      if (element.clientWidth === 0) return
      setFlowScale(Math.min(1, element.clientWidth / FLOW_CANVAS_WIDTH))
    }

    updateScale()
    const observer = new ResizeObserver(updateScale)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.allSettled([
        mimicaiService.loadMonitors(),
        mimicaiService.loadGateways(),
        mimicaiService.loadTasks(),
        mimicaiService.loadReports(),
        mimicaiService.loadDatasets(),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  const sampleTotal = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.total, 0)
  const sampleSuccess = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.success, 0)
  const gatewayLatencyAverage = weightedAverage(
    monitors.monitors,
    (monitor) => monitor.summary.gatewayLatencyAvgMs,
    (monitor) => monitor.summary.success,
  )
  const installedDatasets = datasets.data?.list.filter((dataset) => dataset.installed).length
  const gatewayCount = gateways.gateways.length
  const endpointCount = gateways.gateways.reduce(
    (sum, gateway) => sum + gateway.endpoints.length,
    0,
  )
  const configuredGatewayCount = gateways.gateways.filter((gateway) => gateway.apiKeySet).length
  const latestReport = [...reports.runs]
    .sort((left, right) => {
      const leftTime = new Date(left.startedTime ?? left.createdTime).getTime()
      const rightTime = new Date(right.startedTime ?? right.createdTime).getTime()
      return rightTime - leftTime
    })[0] ?? null
  const failedSections = [
    monitors.error === null ? null : '实时监控',
    gateways.error === null ? null : '网关',
    tasks.error === null ? null : '测试任务',
    reports.error === null ? null : '测试报告',
    datasets.error === null ? null : '测试数据',
  ].filter((section): section is string => section !== null)
  const hasPartialError = failedSections.length > 0
  const gatewayReady = gateways.loaded && gatewayCount > 0 && endpointCount > 0
  const flowDescription = !gateways.loaded
    ? '正在读取网关设置。'
    : gatewayCount === 0
      ? '先在「网关管理」添加被测网关。'
      : endpointCount === 0
        ? '网关已添加，还需配置至少 1 个接口地址。'
        : tasks.loaded && tasks.tasks.length === 0
          ? '网关已就绪，创建一个测试任务即可开始。'
          : `已有 ${gatewayCount} 个被测网关，配置了 ${endpointCount} 个接口。`
  const dataReady = datasets.loaded && (installedDatasets ?? 0) > 0
  const validationReady = reports.loaded && reports.runs.length > 0
  const workspaceReady = gatewayReady && dataReady
  const runningCount = reports.runs.filter((run) => isRunActive(run.status)).length
  const enabledMonitorCount = monitors.monitors.filter((monitor) => monitor.enabled).length
  const attentionMonitorCount = monitors.monitors.filter((monitor) => {
    if (!monitor.enabled) return false
    const status = monitor.lastStatus?.toLowerCase()
    return status === 'failed' || status === 'error'
  }).length

  return (
    <ManageContent
      title="概览"
      description={workspaceReady
        ? '查看当前运行、最近结果和持续监控。'
        : '完成接入配置后，从这里持续查看测量结果。'}
      toolbar={(
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={() => { void refresh() }}
        >
          <RefreshCwIcon className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />
          刷新
        </Button>
      )}
    >
      {hasPartialError ? (
        <Alert variant="destructive">
          <AlertTitle>
            {failedSections.length === 1
              ? `${failedSections[0]}加载失败`
              : '部分概览数据加载失败'}
          </AlertTitle>
          <AlertDescription>
            未能加载：{failedSections.join('、')}。请点击右上角「刷新」重试。
          </AlertDescription>
        </Alert>
      ) : null}

      {workspaceReady ? (
        <>
          <OverviewStatusStrip
            gatewayCount={gatewayCount}
            endpointCount={endpointCount}
            runningCount={runningCount}
            reportCount={reports.runs.length}
            enabledMonitorCount={enabledMonitorCount}
            monitorCount={monitors.monitors.length}
            attentionMonitorCount={attentionMonitorCount}
            latestReport={latestReport}
          />

          <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.85fr)]">
            <RecentRunsCard
              runs={reports.runs}
              protocols={tasks.protocols}
              loaded={reports.loaded}
            />
            <MonitorHealthCard
              monitors={monitors.monitors}
              loaded={monitors.loaded}
              successCount={sampleSuccess}
              sampleTotal={sampleTotal}
              gatewayLatencyAverage={gatewayLatencyAverage}
            />
          </div>
        </>
      ) : (
        <>
          {/* Keep onboarding out of the working console once the environment is ready. */}
          <div className="grid min-w-0 gap-3 min-[1520px]:grid-cols-[minmax(0,1fr)_380px] min-[1600px]:grid-cols-[minmax(0,1fr)_420px]">
            <SurfaceCard
              aria-label="测试链路"
              title="测试链路"
              description={flowDescription}
              actions={(
                <div className="flex items-center gap-3">
                  <StatusText tone={gatewayReady ? 'success' : gateways.loaded ? 'warning' : 'neutral'}>
                    {gatewayReady ? '网关已就绪' : gateways.loaded ? '等待配置' : '正在加载'}
                  </StatusText>
                  <SectionLink to="/gateways">管理网关</SectionLink>
                </div>
              )}
              bodyClassName="p-0"
              className="h-full"
            >
              <div
                className="group isolate min-w-0 px-4 py-4 min-[1280px]:min-h-[360px] min-[1280px]:py-12"
                style={{
                  backgroundImage:
                    'radial-gradient(circle, color-mix(in srgb, var(--cf-neutral-400) 46%, transparent) 1px, transparent 1.25px)',
                  backgroundSize: '18px 18px',
                  backgroundPosition: 'center',
                }}
              >
            <div
              ref={flowCanvasRef}
              className="mx-auto hidden w-full max-w-[958px] min-[1280px]:block"
            >
              <div
                className="relative mx-auto"
                style={{
                  width: FLOW_CANVAS_WIDTH * flowScale,
                  height: FLOW_CANVAS_HEIGHT * flowScale,
                }}
              >
                <div
                  className="absolute top-0 left-0 h-[182px] w-[958px] origin-top-left"
                  style={{ transform: `scale(${flowScale})` }}
                >
            <svg
              className="pointer-events-none absolute inset-0 overflow-visible"
              style={{ color: 'var(--cf-neutral-400)' }}
              width={FLOW_CANVAS_WIDTH}
              height={FLOW_CANVAS_HEIGHT}
              viewBox={`0 0 ${FLOW_CANVAS_WIDTH} ${FLOW_CANVAS_HEIGHT}`}
              fill="none"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="overview-flow-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="0"
                  refY="4"
                  orient="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path
                    d="M 0,1.5 Q 0,0 1.5,0 Q 3.5,1 5.8,3.2 Q 6.5,4 5.8,4.8 Q 3.5,7 1.5,8 Q 0,8 0,6.5 Z"
                    fill="currentColor"
                  />
                </marker>
              </defs>
              <path
                d="M 252 21 L 306 21"
                stroke="currentColor"
                strokeWidth="2"
                markerEnd="url(#overview-flow-arrow)"
              />
              <path
                d="M 252 87 L 278 87 Q 286 87 286 79 L 286 29 Q 286 21 294 21 L 306 21"
                stroke="currentColor"
                strokeWidth="2"
                markerEnd="url(#overview-flow-arrow)"
              />
              <path
                d="M 252 153 L 278 153 Q 286 153 286 145 L 286 29 Q 286 21 294 21 L 306 21"
                stroke="currentColor"
                strokeWidth="2"
                markerEnd="url(#overview-flow-arrow)"
              />
              <path
                d="M 594 21 L 638 21"
                stroke="currentColor"
                strokeWidth="2"
                markerEnd="url(#overview-flow-arrow)"
              />
            </svg>

            <FlowInputNode
              to="/tasks"
              title="测试任务"
              count={tasks.loaded ? tasks.tasks.length : '—'}
              emphasized={tasks.loaded && tasks.tasks.length > 0}
              className="absolute top-0 left-0 z-10 -mt-1 !w-[252px]"
            />
            <FlowInputNode
              to="/monitors"
              title="实时监控"
              count={monitors.loaded ? monitors.monitors.length : '—'}
              emphasized={monitors.loaded && monitors.monitors.length > 0}
              className="absolute top-[66px] left-0 z-10 -mt-1 !w-[252px]"
            />
            <FlowInputNode
              to="/datasets"
              title="测试数据"
              count={datasets.loaded ? (installedDatasets ?? 0) : '—'}
              emphasized={datasets.loaded && (installedDatasets ?? 0) > 0}
              className="absolute top-[132px] left-0 z-10 -mt-1 !w-[252px]"
            />

            <FlowGatewayNode
              loaded={gateways.loaded}
              gatewayCount={gatewayCount}
              endpointCount={endpointCount}
              configuredCount={configuredGatewayCount}
              className="absolute top-0 left-[314px] z-10 -mt-1 !w-[280px]"
            />

            <FlowOutputNode
              loaded={reports.loaded}
              reportCount={reports.runs.length}
              latestReport={latestReport}
              className="absolute top-0 left-[646px] z-10 -mt-1 !w-[312px]"
            />
                </div>
              </div>
            </div>

            <div className="mx-auto grid w-full max-w-[520px] min-[1280px]:hidden">
              <div className="grid gap-2">
                <FlowInputNode
                  to="/tasks"
                  title="测试任务"
                  count={tasks.loaded ? tasks.tasks.length : '—'}
                  emphasized={tasks.loaded && tasks.tasks.length > 0}
                />
                <FlowInputNode
                  to="/monitors"
                  title="实时监控"
                  count={monitors.loaded ? monitors.monitors.length : '—'}
                  emphasized={monitors.loaded && monitors.monitors.length > 0}
                />
                <FlowInputNode
                  to="/datasets"
                  title="测试数据"
                  count={datasets.loaded ? (installedDatasets ?? 0) : '—'}
                  emphasized={datasets.loaded && (installedDatasets ?? 0) > 0}
                />
              </div>
              <FlowCompactArrow />
              <FlowGatewayNode
                loaded={gateways.loaded}
                gatewayCount={gatewayCount}
                endpointCount={endpointCount}
                configuredCount={configuredGatewayCount}
              />
              <FlowCompactArrow />
              <FlowOutputNode
                loaded={reports.loaded}
                reportCount={reports.runs.length}
                latestReport={latestReport}
              />
            </div>
          </div>
            </SurfaceCard>

            <OnboardingCard
              gatewayComplete={gatewayReady}
              dataComplete={dataReady}
              validationComplete={validationReady}
            />
          </div>

          {reports.loaded && monitors.loaded ? (
            <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.85fr)]">
              <RecentRunsCard
                runs={reports.runs}
                protocols={tasks.protocols}
                loaded={reports.loaded}
              />
              <MonitorHealthCard
                monitors={monitors.monitors}
                loaded={monitors.loaded}
                successCount={sampleSuccess}
                sampleTotal={sampleTotal}
                gatewayLatencyAverage={gatewayLatencyAverage}
              />
            </div>
          ) : null}
        </>
      )}
    </ManageContent>
  )
}
