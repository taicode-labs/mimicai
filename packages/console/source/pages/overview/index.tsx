import { useEffect, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  DatabaseIcon,
  PlayIcon,
  RadioTowerIcon,
  ServerIcon,
} from 'lucide-react'

import {
  useCore,
  useServiceState,
} from '@taicode/common-web/core'
import {
  StatusText,
  SurfaceCard,
  type StatusTextTone,
} from '@taicode/common-web/components'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'
import {
  formatRelativeTime as formatRelativeTimeLabel,
} from '@taicode/common-base/datetime'
import { getErrorMessage } from '@taicode/common-base/error'

import { ManageContent } from '@root/base/layout/manage/layout'
import { MetricTooltip } from '@root/base/metric-tooltip'
import {
  executionStatusLabel,
  executionTriggerLabel,
  statusTone,
} from '@root/format'
import {
  gatewayDurationLossDirection,
  gatewayDurationLossExplanation,
  gatewayDurationLossLabel,
  gatewayLatencyLossDirection,
  gatewayLatencyLossExplanation,
  generationSpeedLossDirection,
  generationSpeedLossExplanation,
  generationSpeedLossLabel,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
  throughputSpeedLossLabel,
  formatSignedMilliseconds,
  formatSignedRatio,
  trustedPrimaryUnit,
} from '@root/measurement'
import { useServices } from '@root/services/core'

import type { TestExecutionView } from '@root/services/mimicai'

import { GatewayTestTopology } from './widgets/test-topology'
import { MonitorOverviewSection } from './widgets/monitor-overview-section'
import { getActiveLocale, joinList, LocaleLink, translate, useLocaleNavigate } from '@root/locale'

function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return translate("尚未采样")
  return formatRelativeTimeLabel(value, { locale: getActiveLocale() })
}

interface SectionLinkProps {
  readonly to: string
  readonly children: ReactNode
}

function SectionLink(props: SectionLinkProps) {
  return (
    <Button asChild variant="ghost" size="xs">
      <LocaleLink to={props.to}>
        {props.children}
        <ArrowUpRightIcon aria-hidden="true" />
      </LocaleLink>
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
      <LocaleLink to={props.to}>
        {props.children}
        <ArrowUpRightIcon aria-hidden="true" />
      </LocaleLink>
    </Button>
  )
}

interface FlowResultStripProps {
  readonly loaded: boolean
  readonly failed: boolean
  readonly selfTestAvailable: boolean
  readonly latestReport: TestExecutionView | null
  readonly latestLatency: string
  readonly latestDurationLoss: string
  readonly latestGenerationSpeedLoss: string
  readonly latestThroughputSpeedLoss: string
}

function FlowResultStrip(props: FlowResultStripProps) {
  const report = props.latestReport

  if (report === null) {
    const emptyMessage = props.failed
      ? translate("测试报告读取失败，请刷新后重试")
      : props.loaded
        ? props.selfTestAvailable
          ? translate("尚未运行测试，可从上方启动内置自测")
          : translate("尚未运行测试")
        : translate("正在读取测试结果")

    return (
      <LocaleLink
        to="/reports"
        aria-label={translate("查看测试报告")}
        className="group flex min-w-0 items-center gap-3 border-t border-(--cf-line) bg-card px-4 py-3 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-elevated) text-muted-foreground"
          aria-hidden="true"
        >
          <ActivityIcon className="size-3" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui-xs font-medium text-foreground">{translate("最近测试")}</span>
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
      </LocaleLink>
    )
  }

  const reportMeta = `${report.gatewayName} · ${executionTriggerLabel(report.trigger)} · ${formatRelativeTime(
    report.startedTime ?? report.createdTime,
  )}`

  return (
    <LocaleLink
      to={`/reports/${encodeURIComponent(report.id)}`}
      aria-label={translate("查看最近测试报告：{value0}", { value0: (report.taskName) })}
      className="group grid min-w-0 grid-cols-2 border-t border-(--cf-line) bg-card outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[minmax(0,1.35fr)_repeat(4,minmax(84px,0.5fr))_32px]"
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
              {executionStatusLabel(report.status)}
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
      <MetricTooltip
        title={translate("延迟损失")}
        description={gatewayLatencyLossExplanation(report.gatewayName)}
        direction={gatewayLatencyLossDirection()}
        color="var(--chart-cat-1)"
      >
        <div className="min-w-0 border-b border-r border-(--cf-line) px-3 py-3 sm:border-b-0">
          <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
            {props.latestLatency}
          </div>
          <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {translate("延迟损失")}
          </div>
        </div>
      </MetricTooltip>
      <MetricTooltip
        title={gatewayDurationLossLabel(report.gatewayName)}
        description={gatewayDurationLossExplanation(report.gatewayName)}
        direction={gatewayDurationLossDirection()}
        color="var(--chart-cat-5)"
      >
        <div className="min-w-0 border-b border-(--cf-line) px-3 py-3 sm:border-b-0 sm:border-r">
          <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
            {props.latestDurationLoss}
          </div>
          <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {gatewayDurationLossLabel()}
          </div>
        </div>
      </MetricTooltip>
      <MetricTooltip
        title={generationSpeedLossLabel()}
        description={generationSpeedLossExplanation()}
        direction={generationSpeedLossDirection()}
        color="var(--chart-cat-1)"
      >
        <div className="min-w-0 border-r border-(--cf-line) px-3 py-3">
          <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
            {props.latestGenerationSpeedLoss}
          </div>
          <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {generationSpeedLossLabel()}
          </div>
        </div>
      </MetricTooltip>
      <MetricTooltip
        title={throughputSpeedLossLabel()}
        description={throughputSpeedLossExplanation()}
        direction={throughputSpeedLossDirection()}
        color="var(--chart-cat-5)"
      >
        <div className="min-w-0 px-3 py-3 sm:border-r sm:border-(--cf-line)">
          <div className="truncate font-mono text-ui-sm font-medium text-foreground tabular-nums">
            {props.latestThroughputSpeedLoss}
          </div>
          <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {throughputSpeedLossLabel()}
          </div>
        </div>
      </MetricTooltip>
      <div className="hidden items-center justify-center sm:flex">
        <ArrowUpRightIcon
          className="size-3.5 text-(--cf-neutral-400) transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
    </LocaleLink>
  )
}

interface AccessStepProps {
  readonly icon: ReactNode
  readonly title: string
  readonly meta: string
  readonly statusLabel: string
  readonly statusTone: StatusTextTone
  readonly to: string
}

function AccessStep(props: AccessStepProps) {
  return (
    <li>
      <LocaleLink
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
      </LocaleLink>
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
        label: props.gatewaysFailed ? translate("检查被测网关") : translate("配置被测网关"),
      }
    : !props.dataReady
      ? {
          to: '/datasets',
          label: props.datasetsFailed ? translate("检查测试数据") : translate("准备测试数据"),
        }
      : !props.monitoringReady
        ? {
            to: '/monitors',
            label: props.monitorsFailed ? translate("检查实时监控") : translate("设置实时监控"),
          }
        : { to: '/monitors', label: translate("管理实时监控") }

  return (
    <SurfaceCard
      title={translate("接入")}
      description={translate("准备网关、测试数据与实时监控")}
      actions={(
        <StatusText
          tone={hasFailure ? 'danger' : allComplete ? 'success' : 'neutral'}
          size="xs"
        >
          {hasFailure ? translate("读取失败") : allComplete ? translate("已就绪") : `${completedCount} / 3`}
        </StatusText>
      )}
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
      headerClassName="[&>div:first-child>h2]:shrink-0"
      className="h-full"
    >
      <ol className="flex flex-col divide-y divide-(--cf-line)">
        <AccessStep
          icon={<ServerIcon className="size-3.5" />}
          title={translate("被测网关")}
          meta={!props.gatewaysLoaded
            ? props.gatewaysFailed ? translate("未能读取网关配置") : translate("正在读取配置")
            : props.gatewayCount === 0
              ? translate("尚未添加网关")
              : translate("{value0} 个网关 · {value1} 个协议入口", { value0: (props.gatewayCount), value1: (props.endpointCount) })}
          statusLabel={props.gatewaysFailed
            ? translate("读取失败")
            : props.gatewayReady ? translate("已就绪") : props.gatewaysLoaded ? translate("待配置") : translate("读取中")}
          statusTone={props.gatewaysFailed ? 'danger' : props.gatewayReady ? 'success' : 'neutral'}
          to="/gateways"
        />
        <AccessStep
          icon={<DatabaseIcon className="size-3.5" />}
          title={translate("测试数据")}
          meta={!props.datasetsLoaded
            ? props.datasetsFailed ? translate("未能读取测试数据") : translate("正在读取数据")
            : props.datasetCount === 0
              ? translate("尚未安装测试数据")
              : translate("{value0} 套测试数据", { value0: (props.datasetCount) })}
          statusLabel={props.datasetsFailed
            ? translate("读取失败")
            : props.dataReady ? translate("已安装") : props.datasetsLoaded ? translate("待安装") : translate("读取中")}
          statusTone={props.datasetsFailed ? 'danger' : props.dataReady ? 'success' : 'neutral'}
          to="/datasets"
        />
        <AccessStep
          icon={<RadioTowerIcon className="size-3.5" />}
          title={translate("实时监控")}
          meta={!props.monitorsLoaded
            ? props.monitorsFailed ? translate("未能读取监控配置") : translate("正在读取监控")
            : props.monitorCount === 0
              ? translate("尚未创建监控")
              : translate("{value0} / {value1} 运行中", { value0: (props.enabledMonitorCount), value1: (props.monitorCount) })}
          statusLabel={props.monitorsFailed
            ? translate("读取失败")
            : props.monitoringReady ? translate("已启用") : props.monitorsLoaded ? translate("未启用") : translate("读取中")}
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
  const navigate = useLocaleNavigate()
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
  const [selfTestExecuting, setSelfTestExecuting] = useState(false)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitorOverview(),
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
        mimicaiService.loadMonitorOverview(),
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
    if (builtInTask === null || selfTestExecuting) return
    setSelfTestExecuting(true)
    try {
      const result = await mimicaiService.executeTask(builtInTask.id)
      toaster.success(translate("内置自测已开始，正在打开测试报告"))
      navigate({
        to: '/reports/:executionId',
        params: { executionId: result.executionId },
      })
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSelfTestExecuting(false)
    }
  }

  const activeMonitors = monitors.monitors.filter((monitor) => monitor.enabled)
  const installedDatasets = datasets.data?.list.filter((dataset) => dataset.installed).length
  const datasetCount = installedDatasets ?? 0
  const timingPresetCount = timingPresets.timingPresets.length
  const gatewayCount = gateways.gateways.length
  const endpointCount = gateways.gateways.reduce(
    (sum, gateway) => sum + gateway.endpoints.length,
    0,
  )
  const latestReport = [...reports.executions]
    .sort((left, right) => {
      const leftTime = new Date(left.startedTime ?? left.createdTime).getTime()
      const rightTime = new Date(right.startedTime ?? right.createdTime).getTime()
      return rightTime - leftTime
    })[0] ?? null
  const latestReportUnit = latestReport === null
    ? null
    : trustedPrimaryUnit(latestReport.conclusion)
  const latestDurationLoss = latestReportUnit?.gatewayDuration?.estimateMilliseconds ?? null
  const latestGenerationLoss = latestReportUnit?.generationSpeedLoss?.estimate ?? null
  const latestThroughputLoss = latestReportUnit?.throughputSpeedLoss?.estimate ?? null

  const failedSections = [
    monitors.error === null ? null : translate("实时监控"),
    gateways.error === null ? null : translate("网关"),
    tasks.error === null ? null : translate("测试任务"),
    reports.error === null ? null : translate("测试报告"),
    datasets.error === null ? null : translate("测试数据"),
    timingPresets.error === null ? null : translate("时延预设"),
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
  let flowDescription = translate("测试请求经目标网关发往模拟上游，用于测量网关延迟与速度损失。")
  if (gatewaysFailed) {
    flowDescription = translate("网关读取失败，请刷新重试。")
  } else if (!gateways.loaded) {
    flowDescription = translate("正在读取网关。")
  } else if (gatewayCount === 0) {
    flowDescription = translate("先在「网关」接入被测网关。")
  } else if (endpointCount === 0) {
    flowDescription = translate("还需为网关配置至少 1 个协议入口。")
  } else if (datasetsFailed) {
    flowDescription = translate("测试数据读取失败，请刷新重试。")
  } else if (!datasets.loaded) {
    flowDescription = translate("正在读取测试数据。")
  } else if (datasetCount === 0) {
    flowDescription = translate("下一步：准备测试数据。")
  } else if (timingPresetsFailed) {
    flowDescription = translate("时延预设读取失败，请刷新重试。")
  } else if (!timingPresets.loaded) {
    flowDescription = translate("正在读取时延预设。")
  } else if (timingPresetCount === 0) {
    flowDescription = translate("下一步：配置时延预设。")
  }

  return (
    <ManageContent
      title={translate("概览")}
      description={translate("查看实时损失、测试链路与接入状态。")}
      toolbar={(
        <RefreshButton
          label={translate("刷新")}
          loading={refreshing}
          onClick={() => { void refresh() }}
        />
      )}
    >
      {hasPartialError ? (
        <Alert variant="destructive">
          <AlertTitle>
            {failedSections.length === 1
              ? translate("{value0}加载失败", { value0: (failedSections[0]) })
              : translate("部分概览数据加载失败")}
          </AlertTitle>
          <AlertDescription>
            {' '}{translate("未加载：{value0}。点击右上角刷新重试。", { value0: joinList(failedSections) })}{' '}</AlertDescription>
        </Alert>
      ) : null}

      <MonitorOverviewSection
        monitors={monitors.monitors}
        loaded={monitors.loaded}
        failed={monitorsFailed}
        protocols={gateways.protocols}
      />

      <div className="grid min-w-0 gap-3 min-[1340px]:grid-cols-[minmax(0,1fr)_320px] min-[1600px]:grid-cols-[minmax(0,1fr)_360px]">
        <SurfaceCard
          aria-label={translate("测试链路")}
          title={translate("测试链路")}
          description={flowDescription}
          actions={(
            <>
              <LoadingButton
                as={Button}
                type="button"
                variant="ghost"
                size="xs"
                loading={selfTestExecuting}
                loadingText={translate("启动中...")}
                disabled={!selfTestAvailable}
                title={selfTestAvailable ? undefined : translate("内置自测任务尚未就绪")}
                onClick={() => { void runSelfTest() }}
              >
                <PlayIcon aria-hidden="true" />
                {' '}{translate("运行自测")}{' '}</LoadingButton>
              <SectionLink to="/reports">{translate("全部报告")}</SectionLink>
            </>
          )}
          headerClassName="[&>div:first-child>h2]:shrink-0 [&>div:first-child>p]:hidden lg:[&>div:first-child>p]:block"
          bodyClassName="p-0"
          className="h-full"
        >
          <GatewayTestTopology
            embedded
            tasksLoaded={tasks.loaded}
            taskCount={tasks.tasks.length}
            monitorsLoaded={monitors.loaded}
            enabledMonitorCount={enabledMonitorCount}
            monitorCount={monitors.monitors.length}
            selfTestAvailable={selfTestAvailable}
            gatewaysLoaded={gateways.loaded}
            gatewaysFailed={gatewaysFailed}
            gateways={gateways.gateways}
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
            latestDurationLoss={formatSignedMilliseconds(latestDurationLoss)}
            latestGenerationSpeedLoss={formatSignedRatio(latestGenerationLoss)}
            latestThroughputSpeedLoss={formatSignedRatio(latestThroughputLoss)}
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
