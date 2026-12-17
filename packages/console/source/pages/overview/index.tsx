import { useEffect, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  PlayIcon,
  RadioTowerIcon,
  RefreshCwIcon,
  ServerIcon,
  TimerIcon,
  TriangleAlertIcon,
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
} from '@taicode/common-web/components'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'
import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  formatPercent,
} from '@taicode/common-base/format'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  formatCompactSpeed,
  isRunActive,
  monitorStatusLabel,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  latencyIntervalDetail,
  NEUTRAL_SPEED_UNIT,
  primarySpeedLoss,
  speedLossIntervalDetail,
  trustedPrimaryUnit,
  turboStopReasonLabel,
} from '@root/measurement'
import { useServices } from '@root/services/core'

import type { MonitorView, TestRunView } from '@root/services/mimicai'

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
      className="group flex h-[54px] min-w-0 items-center gap-2.5 rounded-(--radius-ui-md) border border-(--cf-line-overlay-strong) bg-card px-3 shadow-[0_1px_1px_rgb(0_0_0/0.03)] outline-none transition-[border-color,box-shadow] hover:border-(--cf-line-overlay-strong) hover:shadow-[0_1px_3px_rgb(0_0_0/0.06)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground transition-colors group-hover:text-foreground"
        aria-hidden="true"
      >
        {props.icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-ui-sm font-medium text-foreground">
        {props.title}
      </span>
      <span className="shrink-0 rounded-(--radius-ui-xs) bg-(--cf-surface-recessed) px-1.5 py-0.5 text-ui-2xs font-medium text-foreground tabular-nums">
        {props.loaded ? props.badge : '—'}
      </span>
      <ChevronRightIcon
        className="size-3.5 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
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
    <div className="flex h-11 min-w-0 items-center justify-between gap-3 px-3.5">
      <span className="truncate text-ui-xs text-muted-foreground">{props.label}</span>
      <span className="flex min-w-0 shrink-0 items-center justify-end">{props.children}</span>
    </div>
  )
}

interface FlowGatewayCardProps {
  readonly loaded: boolean
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly modelConfiguredCount: number
}

function FlowGatewayCard(props: FlowGatewayCardProps) {
  const ready = props.loaded && props.gatewayCount > 0 && props.endpointCount > 0
  return (
    <RouterNavigationLink
      to="/gateways"
      aria-label="查看被测网关"
      className="group flex min-h-[178px] min-w-0 flex-col overflow-hidden rounded-(--radius-ui-md) border border-(--cf-line-overlay-strong) bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[border-color,box-shadow] hover:border-(--cf-line-overlay-strong) hover:shadow-[0_2px_6px_rgb(0_0_0/0.07)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-[46px] shrink-0 items-center gap-2.5 border-b border-(--cf-line) px-3.5">
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-primary/15 bg-primary/10 text-primary"
          aria-hidden="true"
        >
          <ServerIcon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-sm font-semibold text-foreground">被测网关</span>
          <span className="block truncate text-ui-2xs text-muted-foreground">
            {props.loaded ? `${props.gatewayCount} 个已接入网关` : '正在读取配置'}
          </span>
        </span>
        <StatusText tone={ready ? 'success' : 'neutral'} size="xs" className="shrink-0">
          {ready ? '已就绪' : props.loaded ? '待配置' : '读取中'}
        </StatusText>
        <ArrowUpRightIcon
          className="size-3.5 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
      <div className="divide-y divide-(--cf-line)">
        <FlowDataRow label="协议入口">
          <span className="text-ui-xs font-medium text-foreground tabular-nums">
            {props.loaded ? props.endpointCount : '—'} 个
          </span>
        </FlowDataRow>
        <FlowDataRow label="默认模型">
          <span className="text-ui-xs font-medium text-foreground tabular-nums">
            {props.loaded ? `${props.modelConfiguredCount} / ${props.gatewayCount}` : '—'}
          </span>
        </FlowDataRow>
        <FlowDataRow label="链路状态">
          <StatusText tone={ready ? 'success' : 'neutral'} size="xs">
            {ready ? '可测试' : props.loaded ? '未就绪' : '读取中'}
          </StatusText>
        </FlowDataRow>
      </div>
    </RouterNavigationLink>
  )
}

interface FlowUpstreamCardProps {
  readonly datasetsLoaded: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

function FlowUpstreamCard(props: FlowUpstreamCardProps) {
  const ready = props.datasetsLoaded && props.datasetCount > 0
  return (
    <RouterNavigationLink
      to="/datasets"
      aria-label="查看模拟上游"
      className="group flex min-h-[178px] min-w-0 flex-col overflow-hidden rounded-(--radius-ui-md) border border-(--cf-line-overlay-strong) bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[border-color,box-shadow] hover:border-(--cf-line-overlay-strong) hover:shadow-[0_2px_6px_rgb(0_0_0/0.07)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-[46px] shrink-0 items-center gap-2.5 border-b border-(--cf-line) px-3.5">
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ZapIcon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-sm font-semibold text-foreground">模拟上游</span>
          <span className="block truncate text-ui-2xs text-muted-foreground">按协议返回录制数据</span>
        </span>
        <StatusText tone={ready ? 'success' : 'neutral'} size="xs" className="shrink-0">
          {ready ? '已就绪' : props.datasetsLoaded ? '待准备' : '读取中'}
        </StatusText>
        <ArrowUpRightIcon
          className="size-3.5 shrink-0 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
      <div className="divide-y divide-(--cf-line)">
        <FlowDataRow label="测试数据">
          <span className="text-ui-xs font-medium text-foreground tabular-nums">
            {props.datasetsLoaded ? props.datasetCount : '—'} 套
          </span>
        </FlowDataRow>
        <FlowDataRow label="时延预设">
          <span className="text-ui-xs font-medium text-foreground tabular-nums">
            {props.timingPresetsLoaded ? props.timingPresetCount : '—'} 个
          </span>
        </FlowDataRow>
        <FlowDataRow label="基础探测">
          <StatusText tone={ready ? 'success' : 'neutral'} size="xs">
            {ready ? '按协议启用' : '未启用'}
          </StatusText>
        </FlowDataRow>
      </div>
    </RouterNavigationLink>
  )
}

function FlowSourceConnector() {
  return (
    <div className="relative min-w-0" aria-hidden="true">
      <svg
        className="absolute inset-0 h-full w-full overflow-visible"
        viewBox="0 0 48 178"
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
          <path d="M0 27H24V89H40" />
          <path d="M0 89H40" />
          <path d="M0 151H24V89" />
          <path d="M36 85L40 89L36 93" />
        </g>
      </svg>
    </div>
  )
}

function FlowHorizontalConnector() {
  return (
    <div className="flex min-w-0 items-center justify-center" aria-hidden="true">
      <svg className="h-4 w-9 overflow-visible" viewBox="0 0 36 16" fill="none">
        <g
          stroke="var(--cf-line-overlay-strong)"
          strokeWidth="1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M0 8H32" />
          <path d="M28 4L32 8L28 12" />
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
  readonly monitorCount: number
  readonly selfTestAvailable: boolean
  readonly gatewaysLoaded: boolean
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly modelConfiguredCount: number
  readonly datasetsLoaded: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

function FlowDiagram(props: FlowDiagramProps) {
  return (
    <div className="relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in srgb, var(--cf-neutral-400) 24%, transparent) 1px, transparent 1.15px)',
          backgroundSize: '16px 16px',
          backgroundPosition: 'center',
        }}
        aria-hidden="true"
      />
      <div className="relative mx-auto w-full max-w-[920px] px-4 py-5 sm:px-6">
        <div className="hidden xl:grid xl:grid-cols-[204px_48px_minmax(276px,1fr)_44px_minmax(242px,0.82fr)]">
          <div className="flex flex-col gap-2">
            <FlowSourceCard
              icon={<RadioTowerIcon className="size-3.5" />}
              title="实时监控"
              badge={`${props.monitorCount} 个`}
              to="/monitors"
              loaded={props.monitorsLoaded}
            />
            <FlowSourceCard
              icon={<PlayIcon className="size-3.5" />}
              title="测试任务"
              badge={`${props.taskCount} 个`}
              to="/tasks"
              loaded={props.tasksLoaded}
            />
            <FlowSourceCard
              icon={<ActivityIcon className="size-3.5" />}
              title="内置自测"
              badge={props.selfTestAvailable ? '可运行' : '未就绪'}
              to="/tasks"
              loaded={props.tasksLoaded}
            />
          </div>
          <FlowSourceConnector />
          <FlowGatewayCard
            loaded={props.gatewaysLoaded}
            gatewayCount={props.gatewayCount}
            endpointCount={props.endpointCount}
            modelConfiguredCount={props.modelConfiguredCount}
          />
          <FlowHorizontalConnector />
          <FlowUpstreamCard
            datasetsLoaded={props.datasetsLoaded}
            datasetCount={props.datasetCount}
            timingPresetsLoaded={props.timingPresetsLoaded}
            timingPresetCount={props.timingPresetCount}
          />
        </div>

        <div className="grid min-w-0 xl:hidden">
          <div className="grid gap-2 sm:grid-cols-3">
            <FlowSourceCard
              icon={<RadioTowerIcon className="size-3.5" />}
              title="实时监控"
              badge={`${props.monitorCount} 个`}
              to="/monitors"
              loaded={props.monitorsLoaded}
            />
            <FlowSourceCard
              icon={<PlayIcon className="size-3.5" />}
              title="测试任务"
              badge={`${props.taskCount} 个`}
              to="/tasks"
              loaded={props.tasksLoaded}
            />
            <FlowSourceCard
              icon={<ActivityIcon className="size-3.5" />}
              title="内置自测"
              badge={props.selfTestAvailable ? '可运行' : '未就绪'}
              to="/tasks"
              loaded={props.tasksLoaded}
            />
          </div>
          <FlowMobileArrow label="发起请求" />
          <FlowGatewayCard
            loaded={props.gatewaysLoaded}
            gatewayCount={props.gatewayCount}
            endpointCount={props.endpointCount}
            modelConfiguredCount={props.modelConfiguredCount}
          />
          <FlowMobileArrow label="转发到模拟上游" />
          <FlowUpstreamCard
            datasetsLoaded={props.datasetsLoaded}
            datasetCount={props.datasetCount}
            timingPresetsLoaded={props.timingPresetsLoaded}
            timingPresetCount={props.timingPresetCount}
          />
          <FlowMobileArrow label="汇总观测结果" />
        </div>

        <div
          className="hidden h-4 xl:grid xl:grid-cols-[204px_48px_minmax(276px,1fr)_44px_minmax(242px,0.82fr)]"
          aria-hidden="true"
        >
          <span className="col-start-3 h-full w-px justify-self-center bg-(--cf-line-overlay-strong)" />
        </div>
      </div>
    </div>
  )
}

interface FlowResultStripProps {
  readonly loaded: boolean
  readonly reportCount: number
  readonly latestReport: TestRunView | null
  readonly latestLatency: string
  readonly latestSpeedLoss: string
  readonly latestSpeedLossDetail: string
}

function FlowResultStrip(props: FlowResultStripProps) {
  const ready = props.loaded && props.reportCount > 0
  return (
    <RouterNavigationLink
      to={props.latestReport === null
        ? '/reports'
        : `/reports/${encodeURIComponent(props.latestReport.id)}`}
      aria-label="查看链路观测结果"
      className="group grid min-w-0 border-t border-(--cf-line) bg-card outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-2 xl:grid-cols-[190px_repeat(3,minmax(0,1fr))_42px] xl:divide-x xl:divide-(--cf-line)"
    >
      <div className="col-span-2 flex min-w-0 items-center gap-2.5 px-4 py-3 xl:col-span-1">
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ActivityIcon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-sm font-medium text-foreground">链路观测</span>
          <StatusText tone={ready ? 'success' : 'neutral'} size="xs">
            {ready ? '已有结果' : props.loaded ? '待运行' : '读取中'}
          </StatusText>
        </span>
      </div>
      <div className="min-w-0 px-4 py-3">
        <div className="truncate text-ui-md font-semibold text-foreground tabular-nums">
          {props.loaded ? props.reportCount : '—'}
        </div>
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">测试报告</div>
      </div>
      <div className="min-w-0 px-4 py-3">
        <div className="truncate text-ui-md font-semibold text-foreground tabular-nums">
          {props.latestLatency}
        </div>
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">延迟损失 P50</div>
      </div>
      <div className="min-w-0 px-4 py-3" title={props.latestSpeedLossDetail}>
        <div className="truncate text-ui-md font-semibold text-foreground tabular-nums">
          {props.latestSpeedLoss}
        </div>
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">速度损失</div>
      </div>
      <div className="hidden items-center justify-center xl:flex">
        <ArrowUpRightIcon
          className="size-4 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
    </RouterNavigationLink>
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
    <Button asChild size="sm">
      <RouterNavigationLink to={props.to}>
        {props.children}
        <ArrowUpRightIcon aria-hidden="true" />
      </RouterNavigationLink>
    </Button>
  )
}

interface OverviewStatusStripProps {
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly enabledMonitorCount: number
  readonly monitorCount: number
  readonly attentionMonitorCount: number
  readonly latencyLossAverage: number | null
  readonly speedLossAverage: number | null
  readonly generationSpeedLossAverage: number | null
  readonly throughputSpeedLossAverage: number | null
}

function OverviewStatusStrip(props: OverviewStatusStripProps) {
  return (
    <SurfaceCard bare padding="none" aria-label="运行状态">
      <StatGroup columns={4} className="p-3">
        <Stat
          icon={RadioTowerIcon}
          label={(
            <span className="flex min-w-0 items-center gap-2">
              <span>实时监控</span>
              {props.attentionMonitorCount > 0 ? (
                <StatusText tone="danger" size="xs" className="shrink-0">
                  {props.attentionMonitorCount} 个异常
                </StatusText>
              ) : props.enabledMonitorCount > 0 ? (
                <StatusText tone="success" size="xs" className="shrink-0">运行正常</StatusText>
              ) : (
                <StatusText tone="neutral" size="xs" className="shrink-0">未启用</StatusText>
              )}
            </span>
          )}
          value={`${props.enabledMonitorCount} / ${props.monitorCount}`}
          hint={props.monitorCount === 0
            ? '尚未配置监控'
            : `${props.enabledMonitorCount} 个正在持续采样`}
          tone={props.attentionMonitorCount > 0 ? 'warning' : 'default'}
        />
        <Stat
          icon={TimerIcon}
          label="延迟损失均值"
          value={formatSignedMilliseconds(props.latencyLossAverage)}
          hint={props.latencyLossAverage === null
            ? '等待实时监控写入有效样本'
            : '按有效样本加权 · 已扣除模拟耗时与基础探测'}
        />
        <Stat
          icon={ZapIcon}
          label="速度损失均值"
          value={formatSignedRatio(props.speedLossAverage)}
          hint={props.speedLossAverage === null
            ? '等待实时监控写入有效样本'
            : `生成 ${formatSignedRatio(props.generationSpeedLossAverage)} · 吞吐 ${formatSignedRatio(props.throughputSpeedLossAverage)}`}
        />
        <Stat
          icon={ServerIcon}
          label={(
            <span className="flex min-w-0 items-center gap-2">
              <span>被测网关</span>
              <StatusText tone="success" size="xs" className="shrink-0">已就绪</StatusText>
            </span>
          )}
          value={`${props.gatewayCount} 个`}
          hint={`${props.endpointCount} 个协议入口可用`}
        />
      </StatGroup>
    </SurfaceCard>
  )
}

interface RecentRunsCardProps {
  readonly runs: readonly TestRunView[]
  readonly loaded: boolean
}

function RecentRunsCard(props: RecentRunsCardProps) {
  const sortedRuns = [...props.runs].sort((left, right) => {
    const leftTime = new Date(left.startedTime ?? left.createdTime).getTime()
    const rightTime = new Date(right.startedTime ?? right.createdTime).getTime()
    return rightTime - leftTime
  })
  const focusRun = sortedRuns.find((run) => isRunActive(run.status)) ?? sortedRuns[0] ?? null
  const otherRuns = focusRun === null
    ? []
    : sortedRuns.filter((run) => run.id !== focusRun.id).slice(0, 2)
  const focusUnit = focusRun === null ? null : trustedPrimaryUnit(focusRun.conclusion)
  const focusLatency = focusUnit?.gatewayLatency ?? null
  const focusGenerationLoss = focusUnit?.generationSpeedLoss ?? null
  const focusThroughputLoss = focusUnit?.throughputSpeedLoss ?? null
  const focusSpeedLoss = primarySpeedLoss(focusUnit)
  const focusFormal = focusRun?.conclusion.formal ?? null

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
            <span className="block sm:inline">这里会汇总延迟损失、速度损失与失败率。</span>
          </p>
          <div className="mt-4">
            <PrimaryLink to="/tasks">前往测试任务</PrimaryLink>
          </div>
        </div>
      ) : (
        <>
          <RouterNavigationLink
            to={`/reports/${encodeURIComponent(focusRun.id)}`}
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
                  {focusRun.turbo !== null ? (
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
                  正式 {focusRun.conclusion.formal.total} 条
                  {' · '}
                  共 {focusRun.requestCount} 次请求
                </p>
              </div>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors group-hover:bg-(--cf-surface-hover) group-hover:text-foreground">
                <ArrowUpRightIcon className="size-4" aria-hidden="true" />
              </span>
            </div>

            <div className="border-t border-(--cf-line) p-3">
              <StatGroup
                columns={3}
                className="grid-cols-1 @md:grid-cols-3"
              >
                <Stat
                  icon={TimerIcon}
                  label="延迟损失"
                  value={formatSignedMilliseconds(focusLatency?.estimateMilliseconds)}
                  hint={latencyIntervalDetail(focusLatency)}
                />
                <Stat
                  icon={ZapIcon}
                  label="速度损失"
                  value={formatSignedRatio(focusSpeedLoss?.estimate)}
                  hint={focusSpeedLoss === null
                    ? speedLossIntervalDetail(null)
                    : `生成 ${formatSignedRatio(focusGenerationLoss?.estimate)} · 吞吐 ${formatSignedRatio(focusThroughputLoss?.estimate)}`}
                />
                <Stat
                  icon={TriangleAlertIcon}
                  label="失败率"
                  value={focusFormal === null || focusFormal.failureRate === null
                    ? '—'
                    : formatPercent(focusFormal.failureRate)}
                  hint={focusFormal === null || focusFormal.total === 0
                    ? '暂无正式请求'
                    : `${focusFormal.failed} / ${focusFormal.total} 条失败`}
                  tone={focusFormal !== null && focusFormal.failed > 0 ? 'warning' : 'default'}
                />
              </StatGroup>
            </div>

            {focusRun.turbo !== null ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-(--cf-line) bg-(--cf-surface-recessed) px-4 py-2.5 text-ui-xs">
                <span className="font-medium text-foreground">Turbo 阶梯压测</span>
                <span className="text-muted-foreground">
                  最大稳定并发
                  {' '}
                  <strong className="font-medium text-foreground tabular-nums">
                    {focusRun.turbo.maxStableConcurrency ?? '—'}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  峰值吞吐
                  {' '}
                  <strong className="font-medium text-foreground tabular-nums">
                    {formatCompactSpeed(focusRun.turbo.peakThroughputSpeed, NEUTRAL_SPEED_UNIT)}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  停止原因
                  {' '}
                  <strong className="font-medium text-foreground">
                    {turboStopReasonLabel(focusRun.turbo.stopReason)}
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
                  to={`/reports/${encodeURIComponent(run.id)}`}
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
                    {formatSignedMilliseconds(
                      trustedPrimaryUnit(run.conclusion)?.gatewayLatency?.estimateMilliseconds,
                    )}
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
  if (status === 'success') return 1
  return 3
}

interface MonitorHealthCardProps {
  readonly monitors: readonly MonitorView[]
  readonly loaded: boolean
  readonly failedCount: number
  readonly sampleTotal: number
  readonly latencyLossAverage: number | null
  readonly speedLossAverage: number | null
  readonly generationSpeedLossAverage: number | null
  readonly throughputSpeedLossAverage: number | null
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
            <span className="block sm:inline">延迟损失、速度损失与失败率。</span>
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
          <div className="p-3">
            <StatGroup columns={3}>
              <Stat
                icon={RadioTowerIcon}
                label="启用监控"
                value={`${enabledMonitors.length} / ${props.monitors.length}`}
                hint={props.sampleTotal === 0
                  ? `${enabledMonitors.length} 个正在持续采样`
                  : `${props.sampleTotal} 条正式样本 · ${props.failedCount} 条失败`}
              />
              <Stat
                icon={TimerIcon}
                label="延迟损失均值"
                value={formatSignedMilliseconds(props.latencyLossAverage)}
                hint="按有效样本加权 · 已扣除模拟与探测"
              />
              <Stat
                icon={ZapIcon}
                label="速度损失均值"
                value={formatSignedRatio(props.speedLossAverage)}
                hint={`生成 ${formatSignedRatio(props.generationSpeedLossAverage)} · 吞吐 ${formatSignedRatio(props.throughputSpeedLossAverage)}`}
              />
            </StatGroup>
          </div>

          <div className="divide-y divide-(--cf-line) border-t border-(--cf-line)">
            {visibleMonitors.map((monitor) => {
              const tone = monitor.enabled
                ? monitor.lastStatus === null
                  ? 'neutral'
                  : statusTone(monitor.lastStatus)
                : 'neutral'
              const unit = trustedPrimaryUnit(monitor.conclusion)
              const formal = monitor.conclusion.formal

              return (
                <RouterNavigationLink
                  key={monitor.id}
                  to={`/monitors/${encodeURIComponent(monitor.id)}`}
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
                      {monitor.experimentSpecification.gatewayEndpoint.gatewayName}
                      {' · '}
                      {monitor.experimentSpecification.gatewayEndpoint.protocol}
                      {' · '}
                      {formatRelativeTime(monitor.lastSampleTime)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-ui-xs font-medium text-foreground tabular-nums">
                      延迟 {formatSignedMilliseconds(unit?.gatewayLatency?.estimateMilliseconds)}
                    </span>
                    <span className="block text-ui-xs font-medium text-foreground tabular-nums">
                      速度 {formatSignedRatio(primarySpeedLoss(unit)?.estimate)}
                    </span>
                    <span className="block text-ui-2xs text-muted-foreground tabular-nums">
                      {formal.total === 0
                        ? '暂无样本'
                        : formal.failed === 0
                          ? `${formal.total} 条样本`
                          : `${formal.failed}/${formal.total} 失败`}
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
  readonly monitoringComplete: boolean
  readonly selfTestAvailable: boolean
  readonly selfTestRunning: boolean
  readonly onRunSelfTest: () => void
}

function OnboardingCard(props: OnboardingCardProps) {
  const steps = [
    {
      title: '接入被测网关',
      detail: ['把网关的 AI 上游地址改为 MimicAI', '登记网关并配置协议入口、API Key 与默认模型'],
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
      title: '开启实时监控',
      detail: ['选择网关、协议与测试数据，按固定间隔持续采样', '在监控中查看延迟损失、速度损失与失败率'],
      action: props.monitoringComplete ? '查看监控' : '新建监控',
      complete: props.monitoringComplete,
      to: '/monitors',
    },
  ] as const
  const completedCount = steps.filter((step) => step.complete).length
  const allComplete = completedCount === steps.length

  return (
    <SurfaceCard
      title="接入教程"
      description="3 步开始持续测量你的网关"
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
      className="h-full"
    >
      <div className="flex items-center justify-between gap-2 border-b border-(--cf-line) bg-(--cf-surface-recessed) px-4 py-2.5">
        <span className="text-ui-2xs text-muted-foreground">准备进度</span>
        <StatusText
          tone={allComplete ? 'success' : 'neutral'}
          size="xs"
          className="font-medium tabular-nums"
        >
          {allComplete ? '已就绪' : `已完成 ${completedCount} / ${steps.length}`}
        </StatusText>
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

      <div className="border-t border-(--cf-line) p-3">
        <div className="grid gap-2 sm:grid-cols-2 min-[1520px]:grid-cols-1">
          <Button asChild size="sm" className="w-full">
            <RouterNavigationLink to="/monitors">
              <RadioTowerIcon aria-hidden="true" />
              新建实时监控
            </RouterNavigationLink>
          </Button>
          <LoadingButton
            as={Button}
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            loading={props.selfTestRunning}
            loadingText="正在启动..."
            disabled={!props.selfTestAvailable}
            title={props.selfTestAvailable ? undefined : '内置自测任务尚未就绪'}
            onClick={props.onRunSelfTest}
          >
            <PlayIcon aria-hidden="true" />
            运行内置自测
          </LoadingButton>
        </div>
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
  const gatewayCount = gateways.gateways.length
  const endpointCount = gateways.gateways.reduce(
    (sum, gateway) => sum + gateway.endpoints.length,
    0,
  )
  const modelConfiguredGatewayCount = gateways.gateways.filter((gateway) => (
    gateway.defaultModel !== null && gateway.defaultModel.trim() !== ''
  )).length
  const datasetCount = installedDatasets ?? 0
  const timingPresetCount = timingPresets.timingPresets.length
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
  const gatewayReady = gateways.loaded && gatewayCount > 0 && endpointCount > 0
  const flowDescription = !gateways.loaded
    ? '正在读取网关设置。'
    : gatewayCount === 0
      ? '先在「网关管理」添加被测网关。'
      : endpointCount === 0
        ? '网关已添加，还需配置至少 1 个接口地址。'
        : !datasets.loaded
          ? '网关已就绪，正在读取测试数据。'
          : datasetCount === 0
            ? '网关已就绪，选择或上传测试数据后即可开始测试。'
            : '请求依次经过测试入口、被测网关与模拟上游，最终汇总为观测结果。'
  const dataReady = datasets.loaded && datasetCount > 0
  const validationReady = monitors.loaded && monitors.monitors.length > 0
  const workspaceReady = gatewayReady && dataReady && validationReady
  const selfTestAvailable = tasks.loaded && builtInTask !== null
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
        ? '优先查看实时监控、延迟损失与速度损失。'
        : '完成接入并开启实时监控后，从这里持续查看测量结果。'}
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
        <OverviewStatusStrip
          gatewayCount={gatewayCount}
          endpointCount={endpointCount}
          enabledMonitorCount={enabledMonitorCount}
          monitorCount={monitors.monitors.length}
          attentionMonitorCount={attentionMonitorCount}
          latencyLossAverage={latencyLossAverage}
          speedLossAverage={speedLossAverage}
          generationSpeedLossAverage={generationSpeedLossAverage}
          throughputSpeedLossAverage={throughputSpeedLossAverage}
        />
      ) : null}

      <div className="grid min-w-0 gap-3 min-[1520px]:grid-cols-[minmax(0,1fr)_380px] min-[1600px]:grid-cols-[minmax(0,1fr)_420px]">
        <SurfaceCard
          aria-label="测试链路"
          title="测试链路"
          description={flowDescription}
          actions={<SectionLink to="/gateways">管理网关</SectionLink>}
          bodyClassName="p-0"
          className="h-full"
        >
          <FlowDiagram
            tasksLoaded={tasks.loaded}
            taskCount={tasks.tasks.length}
            monitorsLoaded={monitors.loaded}
            monitorCount={monitors.monitors.length}
            selfTestAvailable={selfTestAvailable}
            gatewaysLoaded={gateways.loaded}
            gatewayCount={gatewayCount}
            endpointCount={endpointCount}
            modelConfiguredCount={modelConfiguredGatewayCount}
            datasetsLoaded={datasets.loaded}
            datasetCount={datasetCount}
            timingPresetsLoaded={timingPresets.loaded}
            timingPresetCount={timingPresetCount}
          />
          <FlowResultStrip
            loaded={reports.loaded}
            reportCount={reports.runs.length}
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

        <OnboardingCard
          gatewayComplete={gatewayReady}
          dataComplete={dataReady}
          monitoringComplete={validationReady}
          selfTestAvailable={selfTestAvailable}
          selfTestRunning={selfTestRunning}
          onRunSelfTest={() => { void runSelfTest() }}
        />
      </div>

      {workspaceReady ? (
        <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.85fr)]">
          <MonitorHealthCard
            monitors={monitors.monitors}
            loaded={monitors.loaded}
            failedCount={sampleFailed}
            sampleTotal={sampleTotal}
            latencyLossAverage={latencyLossAverage}
            speedLossAverage={speedLossAverage}
            generationSpeedLossAverage={generationSpeedLossAverage}
            throughputSpeedLossAverage={throughputSpeedLossAverage}
          />
          <RecentRunsCard
            runs={reports.runs}
            loaded={reports.loaded}
          />
        </div>
      ) : null}
    </ManageContent>
  )
}
