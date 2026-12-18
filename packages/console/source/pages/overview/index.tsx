import { useEffect, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  DatabaseIcon,
  GaugeIcon,
  PlayIcon,
  RadioTowerIcon,
  ServerIcon,
  TimerIcon,
  ZapIcon,
} from 'lucide-react'

import {
  useCore,
  useNavigate,
  useServiceState,
} from '@taicode/common-web/core'
import {
  Stat,
  StatGroup,
  StatusText,
  SurfaceCard,
  type StatusTone,
} from '@taicode/common-web/components'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'
import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'
import { getErrorMessage } from '@taicode/common-base/error'

import { ManageContent } from '@root/base/layout/manage/layout'
import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  primarySpeedLoss,
  trustedPrimaryUnit,
} from '@root/measurement'
import {
  monitorState,
  monitorStateDetail,
  type MonitorState,
} from '@root/monitor-status'
import { useServices } from '@root/services/core'

import type {
  DatasetProtocol,
  GatewayView,
  MonitorView,
  TestRunView,
} from '@root/services/mimicai'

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

function monitorAttentionRank(monitor: MonitorView): number {
  if (!monitor.enabled) return 4
  const state = monitorState(monitor)
  if (state.tone === 'danger') return 0
  if (state.tone === 'warning') return 1
  if (state.tone === 'info') return 2
  return 3
}

function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return '尚未采样'
  return formatRelativeTimeLabel(value, { locale: 'zh-CN' })
}

interface SectionLinkProps {
  readonly to: string
  readonly children: ReactNode
}

function SectionLink(props: SectionLinkProps) {
  return (
    <Button asChild variant="ghost" size="xs">
      <RouterNavigationLink to={props.to}>
        {props.children}
        <ArrowUpRightIcon aria-hidden="true" />
      </RouterNavigationLink>
    </Button>
  )
}

interface PrimaryLinkProps {
  readonly to: string
  readonly children: ReactNode
}

function PrimaryLink(props: PrimaryLinkProps) {
  return (
    <Button asChild size="sm" className="w-full sm:w-auto min-[1340px]:w-full">
      <RouterNavigationLink to={props.to}>
        {props.children}
        <ArrowUpRightIcon aria-hidden="true" />
      </RouterNavigationLink>
    </Button>
  )
}

interface FlowSourceCardProps {
  readonly icon: ReactNode
  readonly title: string
  readonly badge: string
  readonly to: string
  readonly loaded: boolean
}

function FlowSourceCard(props: FlowSourceCardProps) {
  return (
    <RouterNavigationLink
      to={props.to}
      aria-label={`查看${props.title}`}
      className="group flex h-full min-w-0 items-center gap-2 rounded-(--radius-ui-sm) border border-(--cf-line-overlay-strong) bg-card px-2.5 shadow-[0_1px_1px_rgb(0_0_0/0.03)] outline-none transition-[background-color,border-color,box-shadow] hover:border-(--cf-line-strong) hover:bg-(--cf-surface-hover) hover:shadow-[0_1px_3px_rgb(0_0_0/0.06)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground transition-colors group-hover:text-foreground"
        aria-hidden="true"
      >
        {props.icon}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-ui-xs font-medium text-foreground"
        title={props.title}
      >
        {props.title}
      </span>
      <span className="shrink-0 rounded-(--radius-ui-xs) bg-(--cf-surface-recessed) px-1.5 py-0.5 text-ui-2xs font-medium text-foreground tabular-nums">
        {props.loaded ? props.badge : '—'}
      </span>
      <ChevronRightIcon
        className="size-3 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
        aria-hidden="true"
      />
    </RouterNavigationLink>
  )
}

interface FlowDataRowProps {
  readonly label: string
  readonly children: ReactNode
}

function FlowDataRow(props: FlowDataRowProps) {
  return (
    <div className="flex min-h-0 min-w-0 items-center justify-between gap-3 px-3">
      <span className="truncate text-ui-2xs text-muted-foreground">{props.label}</span>
      <span className="flex min-w-0 shrink-0 items-center justify-end">{props.children}</span>
    </div>
  )
}

interface FlowGatewayCardProps {
  readonly loaded: boolean
  readonly failed: boolean
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly modelConfiguredCount: number
}

function FlowGatewayCard(props: FlowGatewayCardProps) {
  const endpoints = props.gateways.flatMap((gateway) => gateway.endpoints)
  const ready = props.loaded && props.gateways.length > 0 && endpoints.length > 0
  const protocolById = new Map(
    props.protocols.map((protocol) => [protocol.id, protocol]),
  )
  const protocolOrder = new Map(
    props.protocols.map((protocol, index) => [protocol.id, index]),
  )
  const uniqueEndpoints = endpoints
    .filter((endpoint, index, list) => (
      list.findIndex((candidate) => candidate.protocol === endpoint.protocol) === index
    ))
    .sort((left, right) => (
      (protocolOrder.get(left.protocol) ?? Number.MAX_SAFE_INTEGER)
      - (protocolOrder.get(right.protocol) ?? Number.MAX_SAFE_INTEGER)
    ))
  const visibleEndpoints = uniqueEndpoints.slice(0, 4)
  const remainingProtocolCount = uniqueEndpoints.length - visibleEndpoints.length
  const protocolNames = uniqueEndpoints.map((endpoint) => (
    protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol
  ))
  const gatewayName = props.gateways.length === 1
    ? props.gateways[0]?.name ?? '1 个已接入网关'
    : `${props.gateways.length} 个已接入网关`

  return (
    <RouterNavigationLink
      to="/gateways"
      aria-label={`查看被测网关，${endpoints.length} 个协议入口`}
      className="group flex h-[166px] min-w-0 flex-col overflow-hidden rounded-(--radius-ui-sm) border border-(--cf-line-overlay-strong) bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[background-color,border-color,box-shadow] hover:border-(--cf-line-strong) hover:bg-(--cf-surface-hover) hover:shadow-[0_2px_6px_rgb(0_0_0/0.07)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-[43px] shrink-0 items-center gap-2 border-b border-(--cf-line) px-3">
        <span
          className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) border border-primary/15 bg-primary/10 text-primary"
          aria-hidden="true"
        >
          <ServerIcon className="size-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-xs font-semibold text-foreground">被测网关</span>
          <span
            className="block truncate text-ui-2xs text-muted-foreground"
            title={props.loaded ? gatewayName : props.failed ? '未能读取网关配置' : undefined}
          >
            {props.loaded
              ? gatewayName
              : props.failed
                ? '配置读取失败'
                : '正在读取配置'}
          </span>
        </span>
        <StatusText
          tone={props.failed ? 'danger' : ready ? 'success' : 'neutral'}
          size="xs"
          className="shrink-0"
        >
          {props.failed
            ? '读取失败'
            : ready
              ? '已就绪'
              : props.loaded
                ? '待配置'
                : '读取中'}
        </StatusText>
        <ArrowUpRightIcon
          className="size-3 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-2 divide-y divide-(--cf-line)">
        <FlowDataRow label="协议入口">
          <span className="flex items-center gap-1.5" title={protocolNames.join('、') || undefined}>
            <span className="flex items-center">
              {visibleEndpoints.map((endpoint, index) => (
                <span
                  key={endpoint.protocol}
                  className={[
                    'grid size-5 place-items-center rounded-full border border-(--cf-line) bg-background text-foreground shadow-xs',
                    index === 0 ? '' : '-ml-1.5',
                  ].join(' ')}
                >
                  <ProtocolLogo
                    iconKey={protocolById.get(endpoint.protocol)?.iconKey}
                    className="size-3"
                  />
                </span>
              ))}
              {remainingProtocolCount > 0 ? (
                <span className="-ml-1.5 grid size-5 place-items-center rounded-full border border-(--cf-line) bg-(--cf-surface-recessed) text-ui-2xs font-medium text-muted-foreground">
                  +{remainingProtocolCount}
                </span>
              ) : null}
            </span>
            <span className="text-ui-2xs font-medium text-foreground tabular-nums">
              {props.loaded ? `${endpoints.length} 个` : '—'}
            </span>
          </span>
        </FlowDataRow>
        <FlowDataRow label="默认模型">
          <span className="text-ui-2xs font-medium text-foreground tabular-nums">
            {props.loaded
              ? props.gateways.length === 0
                ? '—'
                : `已配置 ${props.modelConfiguredCount} / ${props.gateways.length}`
              : '—'}
          </span>
        </FlowDataRow>
      </div>
    </RouterNavigationLink>
  )
}

interface FlowUpstreamCardProps {
  readonly datasetsLoaded: boolean
  readonly failed: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

function FlowUpstreamCard(props: FlowUpstreamCardProps) {
  const loading = !props.failed && (!props.datasetsLoaded || !props.timingPresetsLoaded)
  const ready = (
    !props.failed
    && !loading
    && props.datasetCount > 0
    && props.timingPresetCount > 0
  )
  return (
    <RouterNavigationLink
      to="/datasets"
      aria-label="查看模拟上游"
      className="group flex h-[166px] min-w-0 flex-col overflow-hidden rounded-(--radius-ui-sm) border border-(--cf-line-overlay-strong) bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[background-color,border-color,box-shadow] hover:border-(--cf-line-strong) hover:bg-(--cf-surface-hover) hover:shadow-[0_2px_6px_rgb(0_0_0/0.07)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-[43px] shrink-0 items-center gap-2 border-b border-(--cf-line) px-3">
        <span
          className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ZapIcon className="size-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-xs font-semibold text-foreground">模拟上游</span>
          <span
            className="block truncate text-ui-2xs text-muted-foreground"
            title="按协议返回模拟响应"
          >
            模拟响应
          </span>
        </span>
        <StatusText
          tone={props.failed ? 'danger' : ready ? 'success' : 'neutral'}
          size="xs"
          className="shrink-0"
        >
          {props.failed ? '读取失败' : loading ? '读取中' : ready ? '已就绪' : '待准备'}
        </StatusText>
        <ArrowUpRightIcon
          className="size-3 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-3 divide-y divide-(--cf-line)">
        <FlowDataRow label="测试数据">
          <span className="text-ui-2xs font-medium text-foreground tabular-nums">
            {props.datasetsLoaded ? `${props.datasetCount} 套` : '—'}
          </span>
        </FlowDataRow>
        <FlowDataRow label="时延预设">
          <span className="text-ui-2xs font-medium text-foreground tabular-nums">
            {props.timingPresetsLoaded ? `${props.timingPresetCount} 个` : '—'}
          </span>
        </FlowDataRow>
        <FlowDataRow label="基础探测">
          <StatusText
            tone={props.failed ? 'danger' : ready ? 'success' : 'neutral'}
            size="xs"
          >
            {props.failed
              ? '读取失败'
              : loading
                ? '读取中'
                : ready
                  ? '按协议启用'
                  : '未就绪'}
          </StatusText>
        </FlowDataRow>
      </div>
    </RouterNavigationLink>
  )
}

function FlowSourceConnector() {
  return (
    <div className="min-w-0" aria-hidden="true">
      <svg
        className="h-full w-full overflow-visible"
        viewBox="0 0 24 166"
        preserveAspectRatio="none"
        fill="none"
      >
        <g
          stroke="var(--cf-line-overlay-strong)"
          strokeWidth="1"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        >
          <path d="M0 28H10V83H20" />
          <path d="M0 83H20" />
          <path d="M0 138H10V83" />
          <path d="M16 79L20 83L16 87" />
        </g>
      </svg>
    </div>
  )
}

interface FlowConnectorProps {
  readonly label: string
}

function FlowConnector(props: FlowConnectorProps) {
  return (
    <div
      className="flex h-[166px] min-w-0 flex-col items-center justify-center gap-1 text-ui-2xs text-muted-foreground"
      aria-hidden="true"
    >
      <span className="whitespace-nowrap">{props.label}</span>
      <svg className="h-3.5 w-7 overflow-visible" viewBox="0 0 28 14" fill="none">
        <g
          stroke="var(--cf-line-overlay-strong)"
          strokeWidth="1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M0 7H25" />
          <path d="M21 3L25 7L21 11" />
        </g>
      </svg>
    </div>
  )
}

interface FlowMobileArrowProps {
  readonly label: string
}

function FlowMobileArrow(props: FlowMobileArrowProps) {
  return (
    <div
      className="flex flex-col items-center py-1 text-ui-2xs text-muted-foreground xl:hidden"
      aria-hidden="true"
    >
      <span className="h-2 w-px bg-(--cf-line-overlay-strong)" />
      <ArrowDownIcon className="size-3.5" />
      <span className="mt-0.5">{props.label}</span>
    </div>
  )
}

interface FlowDiagramProps {
  readonly tasksLoaded: boolean
  readonly taskCount: number
  readonly monitorsLoaded: boolean
  readonly enabledMonitorCount: number
  readonly monitorCount: number
  readonly selfTestAvailable: boolean
  readonly gatewaysLoaded: boolean
  readonly gatewaysFailed: boolean
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly modelConfiguredCount: number
  readonly datasetsLoaded: boolean
  readonly upstreamFailed: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

function FlowDiagram(props: FlowDiagramProps) {
  const sourceCards = (
    <>
      <FlowSourceCard
        icon={<RadioTowerIcon className="size-3" />}
        title="实时监控"
        badge={props.enabledMonitorCount === props.monitorCount
          ? `${props.monitorCount} 个`
          : `${props.enabledMonitorCount} / ${props.monitorCount}`}
        to="/monitors"
        loaded={props.monitorsLoaded}
      />
      <FlowSourceCard
        icon={<PlayIcon className="size-3" />}
        title="测试任务"
        badge={`${props.taskCount} 个`}
        to="/tasks"
        loaded={props.tasksLoaded}
      />
      <FlowSourceCard
        icon={<ActivityIcon className="size-3" />}
        title="内置自测"
        badge={props.selfTestAvailable ? '可运行' : '未就绪'}
        to="/tasks"
        loaded={props.tasksLoaded}
      />
    </>
  )

  return (
    <div className="relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in srgb, var(--cf-neutral-400) 30%, transparent) 1px, transparent 1.15px)',
          backgroundSize: '16px 16px',
          backgroundPosition: 'center',
        }}
        aria-hidden="true"
      />
      <div className="relative w-full px-3 py-3.5 sm:px-4">
        <div className="hidden xl:grid xl:grid-cols-[176px_24px_minmax(216px,1fr)_34px_minmax(180px,0.82fr)] xl:items-stretch">
          <div className="grid h-[166px] min-w-0 grid-rows-3 gap-1.5">
            {sourceCards}
          </div>
          <FlowSourceConnector />
          <FlowGatewayCard
            loaded={props.gatewaysLoaded}
            failed={props.gatewaysFailed}
            gateways={props.gateways}
            protocols={props.protocols}
            modelConfiguredCount={props.modelConfiguredCount}
          />
          <FlowConnector label="转发" />
          <FlowUpstreamCard
            datasetsLoaded={props.datasetsLoaded}
            failed={props.upstreamFailed}
            datasetCount={props.datasetCount}
            timingPresetsLoaded={props.timingPresetsLoaded}
            timingPresetCount={props.timingPresetCount}
          />
        </div>

        <div className="grid min-w-0 xl:hidden">
          <div className="grid gap-2 min-[560px]:grid-cols-3 md:grid-cols-2 md:[&>a:last-child]:col-span-2 lg:grid-cols-3 lg:[&>a:last-child]:col-span-1">
            {sourceCards}
          </div>
          <FlowMobileArrow label="发起请求" />
          <FlowGatewayCard
            loaded={props.gatewaysLoaded}
            failed={props.gatewaysFailed}
            gateways={props.gateways}
            protocols={props.protocols}
            modelConfiguredCount={props.modelConfiguredCount}
          />
          <FlowMobileArrow label="转发到模拟上游" />
          <FlowUpstreamCard
            datasetsLoaded={props.datasetsLoaded}
            failed={props.upstreamFailed}
            datasetCount={props.datasetCount}
            timingPresetsLoaded={props.timingPresetsLoaded}
            timingPresetCount={props.timingPresetCount}
          />
        </div>
      </div>
    </div>
  )
}

interface FlowResultStripProps {
  readonly loaded: boolean
  readonly failed: boolean
  readonly selfTestAvailable: boolean
  readonly latestReport: TestRunView | null
  readonly latestLatency: string
  readonly latestSpeedLoss: string
  readonly latestSpeedLossDetail: string
}

function FlowResultStrip(props: FlowResultStripProps) {
  const report = props.latestReport

  if (report === null) {
    const emptyMessage = props.failed
      ? '测试报告读取失败，请刷新后重试'
      : props.loaded
        ? props.selfTestAvailable
          ? '尚未运行测试，可从上方启动内置自测'
          : '尚未运行测试'
        : '正在读取测试结果'

    return (
      <RouterNavigationLink
        to="/reports"
        aria-label="查看测试报告"
        className="group flex min-w-0 items-center gap-3 border-t border-(--cf-line) bg-card px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ActivityIcon className="size-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-xs font-medium text-foreground">最近测试</span>
          <span
            className="mt-0.5 block truncate text-ui-2xs text-muted-foreground"
            title={emptyMessage}
          >
            {emptyMessage}
          </span>
        </span>
        <ArrowUpRightIcon
          className="size-3.5 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </RouterNavigationLink>
    )
  }

  const reportMeta = `${report.gatewayName} · ${runTriggerLabel(report.trigger)} · ${formatRelativeTime(
    report.startedTime ?? report.createdTime,
  )}`

  return (
    <RouterNavigationLink
      to={`/reports/${encodeURIComponent(report.id)}`}
      aria-label={`查看最近测试报告：${report.taskName}`}
      className="group grid min-w-0 grid-cols-2 border-t border-(--cf-line) bg-card outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[minmax(0,1.4fr)_minmax(108px,0.55fr)_minmax(108px,0.55fr)_32px]"
    >
      <div className="col-span-2 flex min-w-0 items-center gap-2.5 border-b border-(--cf-line) px-4 py-3 sm:col-span-1 sm:border-b-0 sm:border-r">
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ActivityIcon className="size-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-ui-xs font-medium text-foreground" title={report.taskName}>
              {report.taskName}
            </span>
            <StatusText tone={statusTone(report.status)} size="xs" className="shrink-0">
              {runStatusLabel(report.status)}
            </StatusText>
          </span>
          <span
            className="mt-0.5 block truncate text-ui-2xs text-muted-foreground"
            title={reportMeta}
          >
            {reportMeta}
          </span>
        </span>
      </div>
      <div className="min-w-0 border-r border-(--cf-line) px-4 py-3">
        <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
          {props.latestLatency}
        </div>
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">延迟损失</div>
      </div>
      <div className="min-w-0 px-4 py-3 sm:border-r sm:border-(--cf-line)" title={props.latestSpeedLossDetail}>
        <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
          {props.latestSpeedLoss}
        </div>
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">速度损失</div>
      </div>
      <div className="hidden items-center justify-center sm:flex">
        <ArrowUpRightIcon
          className="size-3.5 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
    </RouterNavigationLink>
  )
}

interface MonitorOverviewCardProps {
  readonly monitors: readonly MonitorView[]
  readonly loaded: boolean
  readonly failed: boolean
  readonly protocols: readonly DatasetProtocol[]
  readonly sampleTotal: number
  readonly sampleFailed: number
  readonly latencyLossAverage: number | null
  readonly speedLossAverage: number | null
  readonly generationSpeedLossAverage: number | null
  readonly throughputSpeedLossAverage: number | null
}

const MONITOR_ROW_GRID = 'grid min-w-0 gap-x-3 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,1.4fr)_108px_108px_86px_16px] lg:items-center lg:gap-y-0'
const MONITOR_HEADER_GRID = 'hidden border-t border-(--cf-line) bg-(--cf-surface-recessed) px-4 py-2 text-ui-2xs text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1.4fr)_108px_108px_86px_16px] lg:gap-x-3'

function MonitorOverviewCard(props: MonitorOverviewCardProps) {
  const enabledMonitors = props.monitors.filter((monitor) => monitor.enabled)
  const activeStates = enabledMonitors.map((monitor) => monitorState(monitor))
  const dangerCount = activeStates.filter((state) => state.tone === 'danger').length
  const warningCount = activeStates.filter((state) => state.tone === 'warning').length
  const waitingCount = activeStates.filter((state) => state.tone === 'info').length

  let aggregateState: MonitorState
  if (!props.loaded) {
    aggregateState = { label: '读取中', tone: 'neutral' }
  } else if (props.monitors.length === 0) {
    aggregateState = { label: '未配置', tone: 'neutral' }
  } else if (enabledMonitors.length === 0) {
    aggregateState = { label: '全部停用', tone: 'warning' }
  } else if (dangerCount > 0) {
    aggregateState = { label: `${dangerCount} 个需要处理`, tone: 'danger' }
  } else if (warningCount > 0) {
    aggregateState = { label: `${warningCount} 个最近降级`, tone: 'warning' }
  } else if (waitingCount > 0) {
    aggregateState = { label: '等待首批样本', tone: 'info' }
  } else {
    aggregateState = { label: '运行正常', tone: 'success' }
  }

  const summary = !props.loaded
    ? '正在读取监控状态'
    : props.monitors.length === 0
      ? '配置后持续记录网关造成的损耗'
      : enabledMonitors.length === 0
        ? `已有 ${props.monitors.length} 个监控，全部处于停用状态`
        : props.sampleTotal === 0
          ? `${enabledMonitors.length} 个监控运行中，等待首批正式样本`
          : `${enabledMonitors.length} 个监控运行中 · ${props.sampleTotal} 条正式样本${
              props.sampleFailed > 0 ? ` · ${props.sampleFailed} 条失败` : ''
            }`

  const protocolById = new Map(
    props.protocols.map((protocol) => [protocol.id, protocol]),
  )
  const visibleMonitors = [...props.monitors]
    .sort((left, right) => {
      const rankDifference = monitorAttentionRank(left) - monitorAttentionRank(right)
      if (rankDifference !== 0) return rankDifference
      const leftTime = new Date(left.lastSampleTime ?? left.updatedTime).getTime()
      const rightTime = new Date(right.lastSampleTime ?? right.updatedTime).getTime()
      return rightTime - leftTime
    })
    .slice(0, 3)

  const latencyHint = props.latencyLossAverage === null
    ? '等待有效样本'
    : '网关额外引入的等待'
  const generationLoss = formatSignedRatio(props.generationSpeedLossAverage)
  const throughputLoss = formatSignedRatio(props.throughputSpeedLossAverage)
  const speedHint = props.speedLossAverage === null
    ? '等待有效样本'
    : generationLoss === throughputLoss
      ? `生成与吞吐 ${generationLoss}`
      : `生成 ${generationLoss} · 吞吐 ${throughputLoss}`

  return (
    <SurfaceCard
      title="实时监控"
      description="持续查看网关造成的延迟损失与速度损失"
      actions={props.loaded && props.monitors.length > 0
        ? <SectionLink to="/monitors">管理监控</SectionLink>
        : undefined}
      bodyClassName="p-0"
    >
      {!props.loaded ? (
        <div className="flex min-h-[208px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
          {props.failed ? '实时监控加载失败，请刷新重试。' : '正在读取监控状态...'}
        </div>
      ) : props.monitors.length === 0 ? (
        <div className="flex min-h-[208px] flex-col items-center justify-center px-6 py-7 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
            <RadioTowerIcon className="size-4" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-ui-sm font-semibold text-foreground">还没有实时监控</h3>
          <p className="mt-1 max-w-[360px] text-ui-xs leading-5 text-muted-foreground">
            开启后会按固定间隔采样，持续给出网关的延迟损失和速度损失。
          </p>
          <div className="mt-4">
            <Button asChild size="sm">
              <RouterNavigationLink to="/monitors">
                配置实时监控
                <ArrowUpRightIcon aria-hidden="true" />
              </RouterNavigationLink>
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 pt-3.5">
            <StatusText tone={aggregateState.tone} size="xs">
              {aggregateState.label}
            </StatusText>
            <span className="min-w-0 truncate text-ui-xs text-muted-foreground" title={summary}>
              {summary}
            </span>
          </div>

          {enabledMonitors.length > 0 ? (
            <div className="px-3 pb-3 pt-3">
              <StatGroup columns={2}>
                <Stat
                  icon={TimerIcon}
                  label="延迟损失"
                  value={formatSignedMilliseconds(props.latencyLossAverage)}
                  hint={latencyHint}
                />
                <Stat
                  icon={GaugeIcon}
                  label="速度损失"
                  value={formatSignedRatio(props.speedLossAverage)}
                  hint={speedHint}
                />
              </StatGroup>
            </div>
          ) : null}

          <div className={MONITOR_HEADER_GRID} aria-hidden="true">
            <span>监控</span>
            <span className="text-right">延迟损失</span>
            <span className="text-right">速度损失</span>
            <span className="text-right">最近采样</span>
            <span />
          </div>

          <div className="divide-y divide-(--cf-line) border-t border-(--cf-line)">
            {visibleMonitors.map((monitor) => {
              const state = monitorState(monitor)
              const unit = trustedPrimaryUnit(monitor.conclusion)
              const latency = unit?.gatewayLatency ?? null
              const speedLoss = primarySpeedLoss(unit)
              const endpoint = monitor.experimentSpecification.gatewayEndpoint
              const protocol = protocolById.get(endpoint.protocol)
              const protocolTitle = protocol?.title ?? endpoint.protocol
              const detail = monitorStateDetail(monitor)

              return (
                <RouterNavigationLink
                  key={monitor.id}
                  to={`/monitors/${encodeURIComponent(monitor.id)}`}
                  aria-label={`查看监控 ${monitor.name}`}
                  className={`${MONITOR_ROW_GRID} outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}
                >
                  <div
                    className="col-span-2 min-w-0 lg:col-span-1"
                    title={detail ?? undefined}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="truncate text-ui-sm font-medium text-foreground"
                        title={monitor.name}
                      >
                        {monitor.name}
                      </span>
                      <StatusText
                        tone={state.tone}
                        size="xs"
                        emphasize={state.tone === 'danger'}
                        className="shrink-0"
                      >
                        {state.label}
                      </StatusText>
                    </div>
                    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-ui-2xs text-muted-foreground">
                      <span className="truncate" title={endpoint.gatewayName}>{endpoint.gatewayName}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className="inline-flex shrink-0 items-center text-foreground"
                        title={protocolTitle}
                      >
                        <ProtocolLogo iconKey={protocol?.iconKey} className="size-3.5" />
                        <span className="sr-only">{protocolTitle}</span>
                      </span>
                    </div>
                    {monitor.enabled && detail !== null && state.tone !== 'success' ? (
                      <div
                        className={[
                          'mt-1 line-clamp-2 text-ui-2xs leading-4',
                          state.tone === 'danger' ? 'text-destructive' : 'text-muted-foreground',
                        ].join(' ')}
                        title={detail}
                      >
                        {detail}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 lg:block lg:text-right">
                    <span className="text-ui-2xs text-muted-foreground lg:hidden">延迟损失</span>
                    <span className="font-mono text-ui-sm font-medium text-foreground tabular-nums">
                      {formatSignedMilliseconds(latency?.estimateMilliseconds)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 lg:block lg:text-right">
                    <span className="text-ui-2xs text-muted-foreground lg:hidden">速度损失</span>
                    <span className="font-mono text-ui-sm font-medium text-foreground tabular-nums">
                      {formatSignedRatio(speedLoss?.estimate)}
                    </span>
                  </div>
                  <div className="col-span-2 text-ui-2xs text-muted-foreground lg:col-span-1 lg:text-right">
                    <span className="lg:hidden">最近采样 </span>
                    {formatRelativeTime(monitor.lastSampleTime)}
                  </div>
                  <ChevronRightIcon
                    className="hidden size-3.5 text-(--cf-neutral-400) transition-colors lg:block"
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

interface AccessStepProps {
  readonly icon: ReactNode
  readonly title: string
  readonly meta: string
  readonly statusLabel: string
  readonly statusTone: StatusTone
  readonly to: string
}

function AccessStep(props: AccessStepProps) {
  return (
    <li>
      <RouterNavigationLink
        to={props.to}
        className="group flex min-h-[58px] min-w-0 items-center gap-2.5 px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground transition-colors group-hover:text-foreground"
          aria-hidden="true"
        >
          {props.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className="block truncate text-ui-sm font-medium text-foreground"
            title={props.title}
          >
            {props.title}
          </span>
          <span
            className="mt-0.5 block truncate text-ui-2xs text-muted-foreground"
            title={props.meta}
          >
            {props.meta}
          </span>
        </span>
        <StatusText tone={props.statusTone} size="xs" className="shrink-0">
          {props.statusLabel}
        </StatusText>
        <ChevronRightIcon
          className="size-3.5 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </RouterNavigationLink>
    </li>
  )
}

interface AccessCardProps {
  readonly gatewayReady: boolean
  readonly gatewaysLoaded: boolean
  readonly gatewaysFailed: boolean
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly dataReady: boolean
  readonly datasetsLoaded: boolean
  readonly datasetsFailed: boolean
  readonly datasetCount: number
  readonly monitoringReady: boolean
  readonly monitorsLoaded: boolean
  readonly monitorsFailed: boolean
  readonly enabledMonitorCount: number
  readonly monitorCount: number
}

function AccessCard(props: AccessCardProps) {
  const completedCount = [
    props.gatewayReady,
    props.dataReady,
    props.monitoringReady,
  ].filter(Boolean).length
  const allComplete = completedCount === 3
  const hasFailure = props.gatewaysFailed || props.datasetsFailed || props.monitorsFailed
  const nextStep = !props.gatewayReady
    ? {
        to: '/gateways',
        label: props.gatewaysFailed ? '检查被测网关' : '配置被测网关',
      }
    : !props.dataReady
      ? {
          to: '/datasets',
          label: props.datasetsFailed ? '检查测试数据' : '准备测试数据',
        }
      : !props.monitoringReady
        ? {
            to: '/monitors',
            label: props.monitorsFailed ? '检查实时监控' : '设置实时监控',
          }
        : { to: '/monitors', label: '管理实时监控' }

  return (
    <SurfaceCard
      title="接入"
      description="准备网关、测试数据与实时监控"
      actions={(
        <StatusText
          tone={hasFailure ? 'danger' : allComplete ? 'success' : 'neutral'}
          size="xs"
        >
          {hasFailure ? '读取失败' : allComplete ? '已就绪' : `${completedCount} / 3`}
        </StatusText>
      )}
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
      className="h-full"
    >
      <ol className="flex flex-col divide-y divide-(--cf-line)">
        <AccessStep
          icon={<ServerIcon className="size-3.5" />}
          title="被测网关"
          meta={!props.gatewaysLoaded
            ? props.gatewaysFailed ? '未能读取网关配置' : '正在读取配置'
            : props.gatewayCount === 0
              ? '尚未添加网关'
              : `${props.gatewayCount} 个网关 · ${props.endpointCount} 个协议入口`}
          statusLabel={props.gatewaysFailed
            ? '读取失败'
            : props.gatewayReady ? '已就绪' : props.gatewaysLoaded ? '待配置' : '读取中'}
          statusTone={props.gatewaysFailed ? 'danger' : props.gatewayReady ? 'success' : 'neutral'}
          to="/gateways"
        />
        <AccessStep
          icon={<DatabaseIcon className="size-3.5" />}
          title="测试数据"
          meta={!props.datasetsLoaded
            ? props.datasetsFailed ? '未能读取测试数据' : '正在读取数据'
            : props.datasetCount === 0
              ? '尚未安装测试数据'
              : `${props.datasetCount} 套测试数据`}
          statusLabel={props.datasetsFailed
            ? '读取失败'
            : props.dataReady ? '已安装' : props.datasetsLoaded ? '待安装' : '读取中'}
          statusTone={props.datasetsFailed ? 'danger' : props.dataReady ? 'success' : 'neutral'}
          to="/datasets"
        />
        <AccessStep
          icon={<RadioTowerIcon className="size-3.5" />}
          title="实时监控"
          meta={!props.monitorsLoaded
            ? props.monitorsFailed ? '未能读取监控配置' : '正在读取监控'
            : props.monitorCount === 0
              ? '尚未创建监控'
              : `${props.enabledMonitorCount} / ${props.monitorCount} 运行中`}
          statusLabel={props.monitorsFailed
            ? '读取失败'
            : props.monitoringReady ? '已启用' : props.monitorsLoaded ? '未启用' : '读取中'}
          statusTone={props.monitorsFailed ? 'danger' : props.monitoringReady ? 'success' : 'neutral'}
          to="/monitors"
        />
      </ol>
      <div className="mt-auto flex justify-end border-t border-(--cf-line) p-3">
        <PrimaryLink to={nextStep.to}>{nextStep.label}</PrimaryLink>
      </div>
    </SurfaceCard>
  )
}

export function OverviewPage() {
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const {
    monitors,
    gateways,
    tasks,
    reports,
    datasets,
    timingPresets,
  } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)
  const [selfTestRunning, setSelfTestRunning] = useState(false)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitors(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
      mimicaiService.loadReports(),
      mimicaiService.loadDatasets(),
      mimicaiService.loadTimingPresets(),
    ])
  }, [mimicaiService])

  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.allSettled([
        mimicaiService.loadMonitors(),
        mimicaiService.loadGateways(),
        mimicaiService.loadTasks(),
        mimicaiService.loadReports(),
        mimicaiService.loadDatasets(),
        mimicaiService.loadTimingPresets(),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  const builtInTask = tasks.tasks.find((task) => task.builtIn) ?? null

  async function runSelfTest() {
    if (builtInTask === null || selfTestRunning) return
    setSelfTestRunning(true)
    try {
      const result = await mimicaiService.runTask(builtInTask.id)
      toaster.success('内置自测已开始，正在打开测试报告')
      navigate({
        to: '/reports/:runId',
        params: { runId: result.runId },
      })
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSelfTestRunning(false)
    }
  }

  const activeMonitors = monitors.monitors.filter((monitor) => monitor.enabled)
  const sampleTotal = activeMonitors.reduce(
    (sum, monitor) => sum + monitor.conclusion.formal.total,
    0,
  )
  const sampleFailed = activeMonitors.reduce(
    (sum, monitor) => sum + monitor.conclusion.formal.failed,
    0,
  )
  const latencyLossAverage = weightedAverage(
    activeMonitors,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.gatewayLatency?.sampleSize ?? 0,
  )
  const generationSpeedLossAverage = weightedAverage(
    activeMonitors,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.generationSpeedLoss?.estimate ?? null,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.generationSpeedLoss?.sampleSize ?? 0,
  )
  const throughputSpeedLossAverage = weightedAverage(
    activeMonitors,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.throughputSpeedLoss?.estimate ?? null,
    (monitor) => trustedPrimaryUnit(monitor.conclusion)?.throughputSpeedLoss?.sampleSize ?? 0,
  )
  const speedLossAverage = weightedAverage(
    activeMonitors,
    (monitor) => primarySpeedLoss(trustedPrimaryUnit(monitor.conclusion))?.estimate ?? null,
    (monitor) => primarySpeedLoss(trustedPrimaryUnit(monitor.conclusion))?.sampleSize ?? 0,
  )
  const installedDatasets = datasets.data?.list.filter((dataset) => dataset.installed).length
  const datasetCount = installedDatasets ?? 0
  const timingPresetCount = timingPresets.timingPresets.length
  const gatewayCount = gateways.gateways.length
  const endpointCount = gateways.gateways.reduce(
    (sum, gateway) => sum + gateway.endpoints.length,
    0,
  )
  const modelConfiguredGatewayCount = gateways.gateways.filter((gateway) => (
    gateway.defaultModel !== null && gateway.defaultModel.trim() !== ''
  )).length
  const latestReport = [...reports.runs]
    .sort((left, right) => {
      const leftTime = new Date(left.startedTime ?? left.createdTime).getTime()
      const rightTime = new Date(right.startedTime ?? right.createdTime).getTime()
      return rightTime - leftTime
    })[0] ?? null
  const latestReportUnit = latestReport === null
    ? null
    : trustedPrimaryUnit(latestReport.conclusion)
  const latestGenerationLoss = latestReportUnit?.generationSpeedLoss?.estimate ?? null
  const latestThroughputLoss = latestReportUnit?.throughputSpeedLoss?.estimate ?? null

  const failedSections = [
    monitors.error === null ? null : '实时监控',
    gateways.error === null ? null : '网关',
    tasks.error === null ? null : '测试任务',
    reports.error === null ? null : '测试报告',
    datasets.error === null ? null : '测试数据',
    timingPresets.error === null ? null : '时延预设',
  ].filter((section): section is string => section !== null)
  const hasPartialError = failedSections.length > 0
  const monitorsFailed = monitors.error !== null && !monitors.loaded
  const gatewaysFailed = gateways.error !== null && !gateways.loaded
  const datasetsFailed = datasets.error !== null && !datasets.loaded
  const reportsFailed = reports.error !== null && !reports.loaded
  const timingPresetsFailed = timingPresets.error !== null && !timingPresets.loaded
  const upstreamFailed = datasetsFailed || timingPresetsFailed
  const gatewayReady = gateways.loaded && gatewayCount > 0 && endpointCount > 0
  const dataReady = datasets.loaded && datasetCount > 0
  const enabledMonitorCount = activeMonitors.length
  const monitoringReady = monitors.loaded && enabledMonitorCount > 0
  const selfTestAvailable = tasks.loaded && builtInTask !== null
  let flowDescription = '请求经过被测网关进入模拟上游，响应返回后用于计算网关损耗。'
  if (gatewaysFailed) {
    flowDescription = '网关配置读取失败，请刷新后重试。'
  } else if (!gateways.loaded) {
    flowDescription = '正在读取网关设置。'
  } else if (gatewayCount === 0) {
    flowDescription = '先在「网关」接入被测网关。'
  } else if (endpointCount === 0) {
    flowDescription = '网关已添加，还需配置至少 1 个协议入口。'
  } else if (datasetsFailed) {
    flowDescription = '测试数据读取失败，请刷新后重试。'
  } else if (!datasets.loaded) {
    flowDescription = '网关已就绪，正在读取测试数据。'
  } else if (datasetCount === 0) {
    flowDescription = '网关已就绪，选择或上传测试数据后即可开始测试。'
  } else if (timingPresetsFailed) {
    flowDescription = '时延预设读取失败，请刷新后重试。'
  } else if (!timingPresets.loaded) {
    flowDescription = '网关与测试数据已就绪，正在读取时延预设。'
  } else if (timingPresetCount === 0) {
    flowDescription = '网关与测试数据已就绪，还需配置时延预设。'
  }

  return (
    <ManageContent
      title="概览"
      description="实时掌握网关损耗，检查测试链路与接入状态。"
      toolbar={(
        <RefreshButton
          label="刷新"
          loading={refreshing}
          onClick={() => { void refresh() }}
        />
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
            未能加载：{failedSections.join('、')}。请点击右上角的刷新按钮重试。
          </AlertDescription>
        </Alert>
      ) : null}

      <MonitorOverviewCard
        monitors={monitors.monitors}
        loaded={monitors.loaded}
        failed={monitorsFailed}
        protocols={gateways.protocols}
        sampleTotal={sampleTotal}
        sampleFailed={sampleFailed}
        latencyLossAverage={latencyLossAverage}
        speedLossAverage={speedLossAverage}
        generationSpeedLossAverage={generationSpeedLossAverage}
        throughputSpeedLossAverage={throughputSpeedLossAverage}
      />

      <div className="grid min-w-0 gap-3 min-[1340px]:grid-cols-[minmax(0,1fr)_320px] min-[1600px]:grid-cols-[minmax(0,1fr)_360px]">
        <SurfaceCard
          aria-label="测试链路"
          title="测试链路"
          description={flowDescription}
          actions={(
            <>
              <LoadingButton
                as={Button}
                type="button"
                variant="ghost"
                size="xs"
                loading={selfTestRunning}
                loadingText="启动中..."
                disabled={!selfTestAvailable}
                title={selfTestAvailable ? undefined : '内置自测任务尚未就绪'}
                onClick={() => { void runSelfTest() }}
              >
                <PlayIcon aria-hidden="true" />
                运行自测
              </LoadingButton>
              <SectionLink to="/reports">全部报告</SectionLink>
            </>
          )}
          headerClassName="[&>div:first-child>h2]:shrink-0 [&>div:first-child>p]:hidden lg:[&>div:first-child>p]:block"
          bodyClassName="p-0"
          className="h-full"
        >
          <FlowDiagram
            tasksLoaded={tasks.loaded}
            taskCount={tasks.tasks.length}
            monitorsLoaded={monitors.loaded}
            enabledMonitorCount={enabledMonitorCount}
            monitorCount={monitors.monitors.length}
            selfTestAvailable={selfTestAvailable}
            gatewaysLoaded={gateways.loaded}
            gatewaysFailed={gatewaysFailed}
            gateways={gateways.gateways}
            protocols={gateways.protocols}
            modelConfiguredCount={modelConfiguredGatewayCount}
            datasetsLoaded={datasets.loaded}
            upstreamFailed={upstreamFailed}
            datasetCount={datasetCount}
            timingPresetsLoaded={timingPresets.loaded}
            timingPresetCount={timingPresetCount}
          />
          <FlowResultStrip
            loaded={reports.loaded}
            failed={reportsFailed}
            selfTestAvailable={selfTestAvailable}
            latestReport={latestReport}
            latestLatency={formatSignedMilliseconds(
              latestReportUnit?.gatewayLatency?.estimateMilliseconds,
            )}
            latestSpeedLoss={formatSignedRatio(
              primarySpeedLoss(latestReportUnit)?.estimate,
            )}
            latestSpeedLossDetail={`生成 ${formatSignedRatio(latestGenerationLoss)} · 吞吐 ${formatSignedRatio(latestThroughputLoss)}`}
          />
        </SurfaceCard>

        <AccessCard
          gatewayReady={gatewayReady}
          gatewaysLoaded={gateways.loaded}
          gatewaysFailed={gatewaysFailed}
          gatewayCount={gatewayCount}
          endpointCount={endpointCount}
          dataReady={dataReady}
          datasetsLoaded={datasets.loaded}
          datasetsFailed={datasetsFailed}
          datasetCount={datasetCount}
          monitoringReady={monitoringReady}
          monitorsLoaded={monitors.loaded}
          monitorsFailed={monitorsFailed}
          enabledMonitorCount={enabledMonitorCount}
          monitorCount={monitors.monitors.length}
        />
      </div>
    </ManageContent>
  )
}
