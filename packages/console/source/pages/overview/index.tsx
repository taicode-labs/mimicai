import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpRightIcon,
  CheckIcon,
  PlayIcon,
  PlusIcon,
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
import { measurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import type { DatasetProtocol, MonitorView, TestRunView } from '@root/services/mimicai'

const FLOW_SERVICE_CLASS = [
  'surface-card block w-full min-w-0 overflow-hidden outline-none',
].join(' ')

const FLOW_CANVAS_WIDTH = 958
const FLOW_CANVAS_HEIGHT = 152
const FLOW_CARD_WIDTH = 212
const FLOW_CARD_POSITIONS = [0, 249, 498, 746] as const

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

interface FlowBlockProps {
  readonly icon: ReactNode
  readonly title: string
  readonly to: string
  readonly status: string
  readonly tone: 'success' | 'neutral' | 'warning'
  readonly children: ReactNode
  readonly className?: string
}

function FlowBlock(props: FlowBlockProps) {
  return (
    <section
      className={`${FLOW_SERVICE_CLASS} flex h-[152px] flex-col${
        props.className ? ` ${props.className}` : ''
      }`}
    >
      <RouterNavigationLink
        to={props.to}
        aria-label={`查看${props.title}`}
        className="group flex h-10 w-full min-w-0 shrink-0 items-center gap-1.5 px-3 text-left text-[14px] leading-5 font-medium text-foreground outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="shrink-0 text-muted-foreground" aria-hidden="true">
          {props.icon}
        </span>
        <span className="min-w-0 flex-1 truncate">{props.title}</span>
        <StatusText tone={props.tone} size="xs" className="shrink-0">
          {props.status}
        </StatusText>
      </RouterNavigationLink>
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-(--cf-line) border-t border-(--cf-line)">
        {props.children}
      </div>
    </section>
  )
}

interface FlowRowProps {
  readonly label: string
  readonly value: string | number
  readonly to?: string
  readonly title?: string
}

function FlowRow(props: FlowRowProps) {
  const content = (
    <>
      <span className="min-w-0 truncate text-ui-xs text-muted-foreground">
        {props.label}
      </span>
      <span className="h-px min-w-2 flex-1 bg-(--cf-line)" aria-hidden="true" />
      <span
        className="flex min-w-0 shrink items-center gap-1 font-mono text-ui-xs font-medium text-foreground tabular-nums"
        title={props.title ?? String(props.value)}
      >
        <span className="min-w-0 truncate">{props.value}</span>
        {props.to === undefined ? null : (
          <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden="true" />
        )}
      </span>
    </>
  )

  if (props.to === undefined) {
    return (
      <div className="flex min-h-0 flex-1 items-center gap-2 px-3">
        {content}
      </div>
    )
  }

  return (
    <RouterNavigationLink
      to={props.to}
      aria-label={`${props.label}：${props.value}`}
      className="group flex min-h-0 flex-1 items-center gap-2 px-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {content}
    </RouterNavigationLink>
  )
}

interface FlowEntryNodeProps {
  readonly loaded: boolean
  readonly taskCount: number
  readonly monitorCount: number
  readonly selfTestAvailable: boolean
  readonly className?: string
}

function FlowEntryNode(props: FlowEntryNodeProps) {
  return (
    <FlowBlock
      icon={<PlayIcon className="size-4" />}
      title="测试入口"
      to="/tasks"
      status={props.loaded ? '可发起' : '读取中'}
      tone={props.loaded ? 'success' : 'neutral'}
      className={props.className}
    >
      <FlowRow label="测试任务" value={props.loaded ? props.taskCount : '—'} to="/tasks" />
      <FlowRow label="实时监控" value={props.loaded ? props.monitorCount : '—'} to="/monitors" />
      <FlowRow
        label="内置自测"
        value={props.loaded ? (props.selfTestAvailable ? '可运行' : '未就绪') : '—'}
        to="/tasks"
      />
    </FlowBlock>
  )
}

interface FlowGatewayNodeProps {
  readonly loaded: boolean
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly modelConfiguredCount: number
  readonly className?: string
}

function FlowGatewayNode(props: FlowGatewayNodeProps) {
  const ready = props.loaded && props.gatewayCount > 0 && props.endpointCount > 0
  return (
    <FlowBlock
      icon={<ServerIcon className="size-4" />}
      title="被测网关"
      to="/gateways"
      status={ready ? '已就绪' : props.loaded ? '待配置' : '读取中'}
      tone={ready ? 'success' : 'neutral'}
      className={props.className}
    >
      <FlowRow label="网关" value={props.loaded ? props.gatewayCount : '—'} to="/gateways" />
      <FlowRow label="协议入口" value={props.loaded ? props.endpointCount : '—'} to="/gateways" />
      <FlowRow
        label="默认模型"
        value={props.loaded ? `${props.modelConfiguredCount}/${props.gatewayCount}` : '—'}
        to="/gateways"
      />
    </FlowBlock>
  )
}

interface FlowReplayNodeProps {
  readonly loaded: boolean
  readonly datasetCount: number
  readonly profileCount: number
  readonly className?: string
}

function FlowReplayNode(props: FlowReplayNodeProps) {
  const ready = props.loaded && props.datasetCount > 0
  return (
    <FlowBlock
      icon={<ZapIcon className="size-4" />}
      title="模拟上游"
      to="/datasets"
      status={ready ? '已就绪' : props.loaded ? '待准备' : '读取中'}
      tone={ready ? 'success' : 'neutral'}
      className={props.className}
    >
      <FlowRow label="测试数据" value={props.loaded ? props.datasetCount : '—'} to="/datasets" />
      <FlowRow label="时延预设" value={props.loaded ? props.profileCount : '—'} to="/profiles" />
      <FlowRow label="基础探测" value="按协议启用" />
    </FlowBlock>
  )
}

interface FlowResultNodeProps {
  readonly loaded: boolean
  readonly reportCount: number
  readonly monitorCount: number
  readonly enabledMonitorCount: number
  readonly latestReport: TestRunView | null
  readonly className?: string
}

function FlowResultNode(props: FlowResultNodeProps) {
  const ready = props.loaded && props.reportCount > 0
  return (
    <FlowBlock
      icon={<ActivityIcon className="size-4" />}
      title="观测结果"
      to="/reports"
      status={ready ? '已生成' : props.loaded ? '待运行' : '读取中'}
      tone={ready ? 'success' : 'neutral'}
      className={props.className}
    >
      <FlowRow label="测试报告" value={props.loaded ? props.reportCount : '—'} to="/reports" />
      <FlowRow
        label="实时监控"
        value={props.loaded
          ? `${props.enabledMonitorCount}/${props.monitorCount}`
          : '—'}
        to="/monitors"
      />
      <FlowRow
        label="最近报告"
        value={props.latestReport?.taskName ?? (props.loaded ? '暂无' : '读取中')}
        to={props.latestReport === null
          ? '/reports'
          : `/reports/${encodeURIComponent(props.latestReport.id)}`}
        title={props.latestReport?.taskName}
      />
    </FlowBlock>
  )
}

interface FlowCompactArrowProps {
  readonly label: string
}

function FlowCompactArrow(props: FlowCompactArrowProps) {
  return (
    <div className="flex items-center justify-center gap-1.5 py-1 text-ui-2xs text-muted-foreground" aria-hidden="true">
      <ArrowDownIcon className="size-4 text-(--cf-neutral-400)" />
      <span>{props.label}</span>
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
      <StatGroup columns={4} className="p-3">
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
        <Stat
          icon={PlayIcon}
          label="测试运行"
          value={`${props.runningCount} 个运行中`}
          hint={props.reportCount === 0 ? '尚未产生测试报告' : `共有 ${props.reportCount} 份测试报告`}
        />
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
          label="最近报告"
          value={props.latestReport === null
            ? '尚无'
            : formatRelativeTime(props.latestReport.startedTime ?? props.latestReport.createdTime)}
          hint={props.latestReport?.taskName ?? '运行测试任务后在这里汇总结果'}
        />
      </StatGroup>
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
            <span className="block sm:inline">这里会汇总网关额外延迟、生成速度、吞吐速度与失败率。</span>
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

            <div className="border-t border-(--cf-line) p-3">
              <StatGroup
                columns={4}
                className="grid-cols-1 @md:grid-cols-2 @xl:grid-cols-4"
              >
                <Stat
                  icon={TimerIcon}
                  label="网关额外延迟 P50"
                  value={formatMs(focusRun.summary.attribution.gatewayLatency.p50Ms)}
                  hint={`平均 ${formatMs(focusRun.summary.attribution.gatewayLatency.averageMs)} · P95 ${formatMs(focusRun.summary.attribution.gatewayLatency.p95Ms)}`}
                />
                <Stat
                  icon={ZapIcon}
                  label="生成速度"
                  value={formatSpeed(focusRun.summary.generationSpeedAvg, labels.speedUnit)}
                  hint={focusRun.summary.generationSpeedAvg === null
                    ? '暂无生成速度样本'
                    : `模拟基准 ${formatSpeed(focusRun.summary.attribution.plan.generationSpeedAvg, labels.speedUnit)}`}
                />
                <Stat
                  icon={ActivityIcon}
                  label="吞吐速度"
                  value={formatSpeed(focusRun.summary.throughputSpeedAvg, labels.speedUnit)}
                  hint={focusRun.summary.throughputSpeedAvg === null
                    ? '暂无吞吐速度样本'
                    : `P50 ${formatSpeed(focusRun.summary.throughputSpeedP50, labels.speedUnit)}`}
                />
                <Stat
                  icon={TriangleAlertIcon}
                  label="失败率"
                  value={focusRun.summary.total === 0 ? '—' : formatPercent(focusRun.summary.errorRate)}
                  hint={focusRun.summary.total === 0
                    ? '暂无正式请求'
                    : `${focusRun.summary.failed} / ${focusRun.summary.total} 条失败`}
                  tone={focusRun.summary.failed > 0 ? 'warning' : 'default'}
                />
              </StatGroup>
            </div>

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
                    {formatMs(run.summary.attribution.gatewayLatency.p50Ms)}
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
  readonly failedCount: number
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
            <span className="block sm:inline">网关额外延迟、生成速度、吞吐速度与失败率。</span>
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
                hint={`${enabledMonitors.length} 个正在持续采样`}
              />
              <Stat
                icon={TriangleAlertIcon}
                label="失败样本"
                value={props.sampleTotal === 0 ? '—' : `${props.failedCount} 条`}
                hint={props.sampleTotal === 0
                  ? '等待首次采样'
                  : `共 ${props.sampleTotal} 条正式样本`}
                tone={props.failedCount > 0 ? 'warning' : 'default'}
              />
              <Stat
                icon={TimerIcon}
                label="网关额外延迟均值"
                value={formatMs(props.gatewayLatencyAverage)}
                hint="已扣除模拟与探测"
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
                      {monitor.gatewayName}
                      {' · '}
                      {monitor.protocol}
                      {' · '}
                      {formatRelativeTime(monitor.lastSampleTime)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-ui-xs font-medium text-foreground tabular-nums">
                      {formatMs(monitor.summary.attribution.gatewayLatency.averageMs)}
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
      title: '创建并运行测试',
      detail: ['选择网关和测试数据，创建测试任务', '在报告里查看网关额外延迟、生成速度、吞吐速度和失败率'],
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
          <LoadingButton
            as={Button}
            type="button"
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
          <Button asChild variant="outline" size="sm" className="w-full">
            <RouterNavigationLink to="/tasks">
              <PlusIcon aria-hidden="true" />
              创建测试任务
            </RouterNavigationLink>
          </Button>
        </div>
      </div>
    </SurfaceCard>
  )
}

export function OverviewPage() {
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { monitors, gateways, tasks, reports, datasets, profiles } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)
  const [selfTestRunning, setSelfTestRunning] = useState(false)
  const [flowScale, setFlowScale] = useState(1)
  const flowCanvasRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitors(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
      mimicaiService.loadReports(),
      mimicaiService.loadDatasets(),
      mimicaiService.loadProfiles(),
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
        mimicaiService.loadProfiles(),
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

  const sampleTotal = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.total, 0)
  const sampleFailed = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.failed, 0)
  const gatewayLatencyAverage = weightedAverage(
    monitors.monitors,
    (monitor) => monitor.summary.attribution.gatewayLatency.averageMs,
    (monitor) => monitor.summary.success,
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
  const profileCount = profiles.profiles.length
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
    profiles.error === null ? null : '时延预设',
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
            : `链路已连接：${gatewayCount} 个网关、${datasetCount} 个测试数据、${profileCount} 个时延预设。`
  const dataReady = datasets.loaded && datasetCount > 0
  const validationReady = reports.loaded && reports.runs.length > 0
  const workspaceReady = gatewayReady && dataReady && validationReady
  const selfTestAvailable = tasks.loaded && builtInTask !== null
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
        : '完成接入配置并运行一次测试后，从这里持续查看测量结果。'}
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
          runningCount={runningCount}
          reportCount={reports.runs.length}
          enabledMonitorCount={enabledMonitorCount}
          monitorCount={monitors.monitors.length}
          attentionMonitorCount={attentionMonitorCount}
          latestReport={latestReport}
        />
      ) : null}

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
                      className="absolute top-0 left-0 h-[152px] w-[958px] origin-top-left"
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
                        {FLOW_CARD_POSITIONS.slice(0, -1).map((left, index) => (
                          <path
                            key={left}
                            d={`M ${left + FLOW_CARD_WIDTH + 3} 76 L ${(FLOW_CARD_POSITIONS[index + 1] ?? left) - 6} 76`}
                            stroke="currentColor"
                            strokeWidth="1.75"
                            markerEnd="url(#overview-flow-arrow)"
                          />
                        ))}
                      </svg>

                      <FlowEntryNode
                        loaded={tasks.loaded && monitors.loaded}
                        taskCount={tasks.tasks.length}
                        monitorCount={monitors.monitors.length}
                        selfTestAvailable={selfTestAvailable}
                        className="absolute top-0 left-0 z-10 !w-[212px]"
                      />
                      <FlowGatewayNode
                        loaded={gateways.loaded}
                        gatewayCount={gatewayCount}
                        endpointCount={endpointCount}
                        modelConfiguredCount={modelConfiguredGatewayCount}
                        className="absolute top-0 left-[249px] z-10 !w-[212px]"
                      />
                      <FlowReplayNode
                        loaded={datasets.loaded && profiles.loaded}
                        datasetCount={datasetCount}
                        profileCount={profileCount}
                        className="absolute top-0 left-[498px] z-10 !w-[212px]"
                      />
                      <FlowResultNode
                        loaded={reports.loaded && monitors.loaded}
                        reportCount={reports.runs.length}
                        monitorCount={monitors.monitors.length}
                        enabledMonitorCount={enabledMonitorCount}
                        latestReport={latestReport}
                        className="absolute top-0 left-[746px] z-10 !w-[212px]"
                      />
                    </div>
                  </div>
                </div>

                <div className="mx-auto grid w-full max-w-[520px] min-[1280px]:hidden">
                  <FlowEntryNode
                    loaded={tasks.loaded && monitors.loaded}
                    taskCount={tasks.tasks.length}
                    monitorCount={monitors.monitors.length}
                    selfTestAvailable={selfTestAvailable}
                  />
                  <FlowCompactArrow label="发起请求" />
                  <FlowGatewayNode
                    loaded={gateways.loaded}
                    gatewayCount={gatewayCount}
                    endpointCount={endpointCount}
                    modelConfiguredCount={modelConfiguredGatewayCount}
                  />
                  <FlowCompactArrow label="转发到模拟上游" />
                  <FlowReplayNode
                    loaded={datasets.loaded && profiles.loaded}
                    datasetCount={datasetCount}
                    profileCount={profileCount}
                  />
                  <FlowCompactArrow label="测量并汇总" />
                  <FlowResultNode
                    loaded={reports.loaded && monitors.loaded}
                    reportCount={reports.runs.length}
                    monitorCount={monitors.monitors.length}
                    enabledMonitorCount={enabledMonitorCount}
                    latestReport={latestReport}
                  />
                </div>
              </div>
            </SurfaceCard>

            <OnboardingCard
              gatewayComplete={gatewayReady}
              dataComplete={dataReady}
              validationComplete={validationReady}
              selfTestAvailable={selfTestAvailable}
              selfTestRunning={selfTestRunning}
              onRunSelfTest={() => { void runSelfTest() }}
            />
      </div>

      {workspaceReady ? (
        <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.85fr)]">
          <RecentRunsCard
            runs={reports.runs}
            protocols={tasks.protocols}
            loaded={reports.loaded}
          />
          <MonitorHealthCard
            monitors={monitors.monitors}
            loaded={monitors.loaded}
            failedCount={sampleFailed}
            sampleTotal={sampleTotal}
            gatewayLatencyAverage={gatewayLatencyAverage}
          />
        </div>
      ) : null}
    </ManageContent>
  )
}
