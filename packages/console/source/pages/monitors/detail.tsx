import { useEffect, useRef, useState, type ComponentType } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  CircleSlash2Icon,
  Clock3Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GaugeIcon,
  PlayIcon,
  TimerIcon,
  TriangleAlertIcon,
  ZapIcon,
} from 'lucide-react'

import {
  useCore,
  useServiceState,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import {
  DateRangePresetSelect,
  DescriptionList,
  IdCell,
  MetricBand,
  SkeletonDetail,
  SurfaceCard,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'
import {
  Alert,
  AlertDescription,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Progress,
} from '@taicode/common-web/ui'

import { downloadTextFile } from '@root/base/download-text-file'
import { ManageContent } from '@root/base/layout/manage/layout'
import { MetricTooltip } from '@root/base/metric-tooltip'
import { GatewayReference, ProtocolReference } from '@root/base/reference'
import type { MonitorDetailSearch } from '@root/base/route-search'
import {
  formatOptionalDateTime,
  formatSpeed,
} from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayAvailabilityExplanation,
  gatewayDurationLossDirection,
  gatewayDurationLossLabel,
  gatewayDurationLossExplanation,
  gatewayLatencyLossDirection,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  generationSpeedLossDirection,
  generationSpeedLossExplanation,
  measurementLabels,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
} from '@root/measurement'
import {
  availabilityColorOf,
  availabilityLevelOf,
  availabilityRateOf,
} from '@root/base/monitor-availability'
import { useServices } from '@root/services/core'

import { MonitorCharts } from './widgets/monitor-charts'
import { MonitorSampleTable } from './widgets/monitor-sample-table'

import type { MonitorDetail } from '@root/services/mimicai'
import { translate, useLocaleNavigate } from '@root/locale'

const POLL_INTERVAL_MILLISECONDS = 2_000
const WINDOW_OPTIONS = [
  { value: 1, get label() { return translate("当天") } },
  { value: 7, get label() { return translate("7 天") } },
  { value: 30, get label() { return translate("30 天") } },
  { value: 90, get label() { return translate("90 天") } },
] as const

interface ErrorDistributionProps {
  readonly detail: MonitorDetail
}

function ErrorDistribution(props: ErrorDistributionProps) {
  const { errors } = props.detail
  const maximum = Math.max(1, ...errors.map((item) => item.count))

  return (
    <SurfaceCard
      title={translate("错误分布")}
      description={translate("最近 {value0} 天：成功 {value1} 次，失败 {value2} 次", { value0: (props.detail.analysisWindowDays), value1: (props.detail.summary.success), value2: (props.detail.summary.failed) })}
      bodyClassName="px-4 py-2"
    >
      {errors.length === 0 ? (
        <div className="flex min-h-9 items-center justify-center rounded-(--radius-ui-md) bg-muted/40 px-4 text-ui-xs text-muted-foreground">
          {' '}{translate("没有失败样本")}{' '}</div>
      ) : (
        <ul className="divide-y divide-border">
          {errors.map((item) => (
            <li key={item.code} className="grid gap-2 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(120px,0.8fr)_56px] sm:items-center sm:gap-4">
              <code className="min-w-0 break-all font-mono text-ui-xs text-destructive">
                {item.code}
              </code>
              <Progress
                value={(item.count / maximum) * 100}
                className="h-1.5"
                aria-label={translate("{value0} 占最高错误数的比例", { value0: (item.code) })}
              />
              <span className="text-right font-mono text-ui-xs text-muted-foreground">
                {item.count} {' '}{translate("次")}{' '}</span>
            </li>
          ))}
        </ul>
      )}
    </SurfaceCard>
  )
}

type MonitorOutcomeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

interface MonitorOutcome {
  readonly title: string
  readonly summary: string
  readonly tone: MonitorOutcomeTone
  readonly icon: ComponentType<{ readonly className?: string }>
}

const MONITOR_OUTCOME_TONE_CLASS: Readonly<Record<MonitorOutcomeTone, string>> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  info: 'text-primary',
  neutral: 'text-muted-foreground',
}

function monitorOutcome(detail: MonitorDetail): MonitorOutcome {
  if (!detail.enabled) {
    return {
      title: translate("监控已停用"),
      summary: translate("已停止采样，历史数据仍会保留。"),
      tone: 'neutral',
      icon: CircleSlash2Icon,
    }
  }

  if (detail.lastStatus === null) {
    return {
      title: translate("等待首次采样"),
      summary: translate("监控已启用，等待首次采样。"),
      tone: 'info',
      icon: Clock3Icon,
    }
  }

  if (detail.lastStatus === 'Success') {
    return {
      title: translate("监控运行正常"),
      summary: translate("最近一次采样成功，每 {value0} 自动采样。", { value0: (formatDuration(detail.intervalMilliseconds)) }),
      tone: 'success',
      icon: ActivityIcon,
    }
  }

  if (detail.lastStatus === 'Failed') {
    return {
      title: translate("最近采样发现网关失败"),
      summary: translate("{value0}，监控会继续采样。", {
        value0: detail.lastErrorCode === null
          ? translate("最近一次网关请求失败")
          : translate("错误 {value0}", { value0: detail.lastErrorCode }),
      }),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }

  return {
    title: translate("最近采样异常"),
    summary: translate("{value0}，不判定为目标网关失败；监控会继续采样。", {
      value0: detail.lastErrorCode === null
        ? translate("最近一次采样未正常完成")
        : translate("错误 {value0}", { value0: detail.lastErrorCode }),
    }),
    tone: 'warning',
    icon: TriangleAlertIcon,
  }
}

function monitorOutcomeNeedsAttention(detail: MonitorDetail): boolean {
  return !detail.enabled
    || detail.lastStatus !== 'Success'
    || (detail.summary.total > 0 && detail.summary.attribution.validity !== 'valid')
    || detail.summary.attribution.validityReasons.length > 0
}

interface MonitorOverviewCardProps {
  readonly detail: MonitorDetail
  readonly protocolTitle: string
  readonly protocolIconKey: string | undefined
}

function MonitorOverviewCard(props: MonitorOverviewCardProps) {
  const { detail } = props
  const outcome = monitorOutcome(detail)
  const OutcomeIcon = outcome.icon
  const showOutcome = monitorOutcomeNeedsAttention(detail)
  const availabilityRate = availabilityRateOf(detail.summary.availability)
  const availabilityLevel = availabilityLevelOf(detail.summary.availability)
  const items: readonly DescriptionListItem[] = [
    {
      key: 'gateway',
      label: translate("被测网关"),
      value: (
        <GatewayReference
          name={detail.testSpecification.gatewayEndpoint.gatewayName}
          fields={[
            {
              label: translate("网关标识"),
              value: detail.testSpecification.gatewayEndpoint.gatewayId,
              mono: true,
            },
            ...(detail.description === null
              ? []
              : [{ label: translate("监控说明"), value: detail.description }]),
          ]}
        />
      ),
    },
    {
      key: 'protocol',
      label: translate("协议"),
      value: (
        <ProtocolReference
          protocol={detail.testSpecification.gatewayEndpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
          fields={[
            {
              label: translate("请求路径"),
              value: detail.testSpecification.resolvedPath,
              mono: true,
            },
          ]}
        />
      ),
    },
    {
      key: 'window',
      label: translate("统计窗口"),
      value: translate("最近 {value0} 天", { value0: (detail.analysisWindowDays) }),
    },
    {
      key: 'cadence',
      label: translate("采样节奏"),
      value: translate("每 {value0}", { value0: (formatDuration(detail.intervalMilliseconds)) }),
    },
    {
      key: 'availability',
      label: (
        <MetricTooltip
          title={translate("目标网关可用性")}
          description={gatewayAvailabilityExplanation()}
          color="var(--success)"
        >
          <span
            tabIndex={0}
            className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {translate("目标网关可用性")}
          </span>
        </MetricTooltip>
      ),
      value: (
        <span style={{ color: availabilityColorOf(availabilityLevel) }}>
          {availabilityRate === null ? translate("无数据") : formatPercent(availabilityRate)}
        </span>
      ),
      mono: true,
    },
    {
      key: 'last-sample',
      label: translate("最近采样"),
      value: formatOptionalDateTime(detail.lastSampleTime),
      mono: true,
    },
    {
      key: 'next-sample',
      label: translate("下次采样"),
      value: detail.enabled ? formatOptionalDateTime(detail.nextSampleTime) : translate("已停用"),
      mono: detail.enabled,
    },
    {
      key: 'monitor-id',
      label: translate("监控 ID"),
      value: <IdCell value={detail.id} />,
    },
  ]

  return (
    <SurfaceCard
      title={translate("监控概览")}
      bodyClassName="p-4"
    >
      {showOutcome ? (
        <div className="mb-4 flex min-w-0 items-start gap-3">
          <span
            className={`mt-0.5 shrink-0 ${MONITOR_OUTCOME_TONE_CLASS[outcome.tone]}`}
            aria-hidden="true"
          >
            <OutcomeIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-ui-sm font-medium text-foreground">
              {outcome.title}
            </p>
            <p className="mt-1 max-w-4xl text-ui-xs leading-5 text-muted-foreground">
              {outcome.summary}
            </p>
          </div>
        </div>
      ) : null}

      <DescriptionList
        variant="label-strips"
        columns={2}
        items={items}
        itemClassName="grid-cols-[84px_minmax(0,1fr)]"
      />
    </SurfaceCard>
  )
}

export function MonitorDetailPage(props: WebRouteComponentProps<'monitors/:monitorId', MonitorDetailSearch, MonitorDetail>) {
  const { data, params, search, updateSearch } = props
  const { monitorId } = params
  const windowDays = search.days
  const { toaster } = useCore()
  const navigate = useLocaleNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<MonitorDetail | null>(data)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [detailVersion, setDetailVersion] = useState(0)
  const [sampling, setSampling] = useState(false)
  const [exporting, setExporting] = useState<'markdown' | 'csv' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)
  const lastSampleTime = useRef(data?.lastSampleTime ?? null)

  async function refresh(initial: boolean, requestedWindowDays = windowDays) {
    const current = ++requestId.current
    if (initial) {
      setLoading(true)
      setError(null)
    } else {
      setRefreshing(true)
    }
    try {
      const next = await mimicaiService.getMonitor(monitorId, requestedWindowDays)
      if (current !== requestId.current) return
      lastSampleTime.current = next.lastSampleTime
      setDetail(next)
      setDetailVersion((version) => version + 1)
      setError(null)
    } catch (cause) {
      if (current === requestId.current) setError(cause)
    } finally {
      if (current === requestId.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    lastSampleTime.current = data?.lastSampleTime ?? null
    setDetail(data)
    setDetailVersion((version) => version + 1)
    setLoading(false)
    setError(null)
    void mimicaiService.loadTasks()
    return () => {
      requestId.current += 1
    }
  }, [data, mimicaiService, monitorId])

  const pollingEnabled = detail?.enabled === true

  useEffect(() => {
    if (!pollingEnabled) return
    let disposed = false
    let timer: number | undefined
    let inFlight = false

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
    }

    const poll = async () => {
      if (disposed || inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      let continuePolling = true
      try {
        const next = await mimicaiService.getMonitor(monitorId, windowDays)
        if (disposed) return
        const sampleChanged = next.lastSampleTime !== lastSampleTime.current
        lastSampleTime.current = next.lastSampleTime
        setDetail(next)
        if (sampleChanged) setDetailVersion((version) => version + 1)
        setError(null)
        continuePolling = next.enabled
      } catch (cause) {
        if (disposed) return
        setError(cause)
      } finally {
        inFlight = false
        if (!disposed && continuePolling) schedule()
      }
    }

    const schedule = () => {
      if (disposed || timer !== undefined || document.visibilityState === 'hidden') return
      timer = window.setTimeout(() => {
        timer = undefined
        void poll()
      }, POLL_INTERVAL_MILLISECONDS)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearTimer()
        return
      }
      if (!inFlight) void poll()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    schedule()
    return () => {
      disposed = true
      clearTimer()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [mimicaiService, monitorId, pollingEnabled, windowDays])

  async function changeWindow(value: number) {
    updateSearch({ days: value }, { replace: true })
    await refresh(false, value)
  }

  async function sampleNow() {
    setSampling(true)
    try {
      const started = await mimicaiService.sampleMonitor(monitorId)
      if (started) {
        toaster.success(translate("已开始一次采样，结果写入后会自动出现在当前页面"))
        if (!pollingEnabled) {
          window.setTimeout(() => { void refresh(false) }, 1_200)
        }
      } else {
        toaster.info(translate("已有采样正在执行，请稍后刷新"))
      }
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSampling(false)
    }
  }

  async function exportMonitorReport(format: 'markdown' | 'csv') {
    if (detail === null) return
    setExporting(format)
    try {
      const file = await mimicaiService.exportMonitor(
        monitorId,
        detail.analysisWindowDays,
        format,
      )
      downloadTextFile(file.filename, file.content, file.contentType)
      toaster.success(
        format === 'markdown'
          ? translate("已导出 Markdown 报告")
          : translate("已导出 CSV"),
      )
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const selectedProtocol = tasks.protocols.find((item) => (
    item.id === detail?.testSpecification.gatewayEndpoint.protocol
  ))
  const labels = measurementLabels(
    selectedProtocol,
    true,
  )
  const configuredWindow = detail?.analysisWindowDays ?? windowDays ?? 7
  const availableWindowOptions = WINDOW_OPTIONS.filter((option) => (
    detail === null || option.value <= detail.retentionDays
  ))
  const windowOptions = detail === null || availableWindowOptions.some((option) => (
    option.value === configuredWindow
  ))
    ? availableWindowOptions
    : [
        ...availableWindowOptions,
        { value: configuredWindow, label: translate("{value0} 天", { value0: (configuredWindow) }) },
      ].sort((left, right) => left.value - right.value)

  const gatewayName = detail?.testSpecification.gatewayEndpoint.gatewayName
  const latencyLoss = detail?.summary.attribution.gatewayLatency
  const durationLoss = detail?.summary.attribution.gatewayDuration
  const generationSpeedLoss = detail?.summary.attribution.generationSpeedLoss
  const throughputSpeedLoss = detail?.summary.attribution.throughputSpeedLoss
  const configurationItems: readonly DescriptionListItem[] = detail === null ? [] : [
    {
      key: 'content',
      label: translate("请求数据集"),
      value: (
        <>
          {detail.testSpecification.requestDatasetRevision?.datasetName ?? translate("使用协议默认请求")}
        </>
      ),
    },
    {
      key: 'response-source',
      label: translate("响应来源"),
      value: detail.testSpecification.responseSource === 'generated'
        ? translate("自动生成")
        : translate("指定响应样本 · {value0} · {value1}", {
            value0: (
              detail.testSpecification.responseSample === null
                ? '-'
                : `${detail.testSpecification.responseSample.datasetName} #${detail.testSpecification.responseSample.sequence}`
            ),
            value1: (
              detail.testSpecification.responseSample === null
                ? '-'
                : detail.testSpecification.responseSample.protocol
            ),
          }),
    },
    {
      key: 'baseline',
      label: translate("模拟基准"),
      value: (
        <>
          {detail.testSpecification.measurementConfiguration.timingPresetName ?? translate("自定义")}
          {' · '}
          {' '}{translate("模拟基准延迟")}{' '}
          {formatMs(
            detail.testSpecification.measurementConfiguration.expectedLatencyMilliseconds,
          )}{' '}
          ±{' '}
          {formatPercent(
            detail.testSpecification.measurementConfiguration.expectedLatencyJitter,
          )}
          {' / '}
          {' '}{translate("模拟基准生成速度")}{' '}
          {formatSpeed(
            detail.testSpecification.measurementConfiguration.expectedGenerationSpeed,
            labels.speedUnit,
          )}{' '}
          ±{' '}
          {formatPercent(
            detail.testSpecification.measurementConfiguration.expectedGenerationSpeedJitter,
          )}
        </>
      ),
    },
    {
      key: 'timeout',
      label: translate("超时时间"),
      value: formatMs(detail.testSpecification.executionConfiguration.timeoutMilliseconds),
      mono: true,
    },
    {
      key: 'probes',
      label: translate("同批探测"),
      value: (
        <>
          {' '}{translate("每次采样前 2 条")}{' '}{' · '}
          {' '}{translate("目标网关")}{' '}
          {detail.summary.attribution.probes.gatewaySuccessful}/{detail.summary.attribution.probes.gatewayTotal}
          {' · '}
          {' '}{translate("MimicAI 自测探测")}{' '}
          {detail.summary.attribution.probes.mimicaiSuccessful}/{detail.summary.attribution.probes.mimicaiTotal}
        </>
      ),
    },
  ]

  return (
    <ManageContent
      title={detail?.name ?? translate("实时监控")}
      toolbar={(
        <div className="flex flex-wrap shrink-0 items-center gap-2">
          <ResponsiveActionButton
            type="button"
            variant="outline"
            icon={<ArrowLeftIcon />}
            label={translate("返回列表")}
            onClick={() => navigate({ to: '/monitors' })}
          />
          {detail === null ? null : (
            <ResponsiveActionButton
              type="button"
              variant="outline"
              icon={<PlayIcon />}
              label={sampling ? translate("采样中") : translate("立即采样")}
              disabled={sampling}
              onClick={() => { void sampleNow() }}
            />
          )}
          {detail === null ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={exporting !== null}>
                  <DownloadIcon />
                  {exporting === null ? translate("导出报告") : translate("正在导出…")}
                  <ChevronDownIcon className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportMonitorReport('markdown') }}
                >
                  <FileTextIcon />
                  Markdown
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportMonitorReport('csv') }}
                >
                  <FileSpreadsheetIcon />
                  CSV
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {detail === null ? null : (
            <DateRangePresetSelect
              value={configuredWindow}
              options={windowOptions}
              onChange={(value) => { void changeWindow(value) }}
              ariaLabel={translate("统计窗口")}
            />
          )}
          <RefreshButton
            label={translate("刷新")}
            loading={refreshing}
            onClick={() => { void refresh(false) }}
          />
        </div>
      )}
    >
      {loading && detail === null ? (
        <SkeletonDetail blocks={3} label={translate("正在加载实时监控")} />
      ) : error !== null && detail === null ? (
        <ErrorDetails
          error={error}
          title={translate("实时监控加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void refresh(true) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      ) : detail === null ? null : (
        <div className="space-y-5">
          {error === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>
                {detail.enabled
                  ? translate("状态刷新失败：{value0}。页面会继续自动重试。", { value0: getErrorMessage(error) })
                  : translate("状态刷新失败：{value0}。", { value0: getErrorMessage(error) })}
              </AlertDescription>
            </Alert>
          )}

          <MonitorOverviewCard
            detail={detail}
            protocolTitle={
              selectedProtocol?.title
              ?? detail.testSpecification.gatewayEndpoint.protocol
            }
            protocolIconKey={selectedProtocol?.iconKey}
          />

          <section aria-label={translate("监控核心概览")}>
            <MetricBand
              items={[
                {
                  key: 'latency',
                  label: (
                    <MetricTooltip
                      title={gatewayLatencyLossLabel(gatewayName)}
                      description={gatewayLatencyLossExplanation(gatewayName)}
                      direction={gatewayLatencyLossDirection()}
                      color="var(--chart-cat-2)"
                    >
                      <span tabIndex={0} className="cursor-help">
                        {translate("{value0} · 均值", { value0: (gatewayLatencyLossLabel(gatewayName)) })}
                      </span>
                    </MetricTooltip>
                  ),
                  value: formatSignedMilliseconds(latencyLoss?.averageMilliseconds ?? null),
                  accent: 'var(--chart-cat-2)',
                  icon: TimerIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedMilliseconds(latencyLoss?.p50Milliseconds ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedMilliseconds(latencyLoss?.p95Milliseconds ?? null),
                    },
                    {
                      label: 'P99',
                      value: formatSignedMilliseconds(latencyLoss?.p99Milliseconds ?? null),
                    },
                  ],
                },
                {
                  key: 'duration',
                  label: (
                    <MetricTooltip
                      title={gatewayDurationLossLabel(gatewayName)}
                      description={gatewayDurationLossExplanation(gatewayName)}
                      direction={gatewayDurationLossDirection()}
                      color="var(--chart-cat-5)"
                    >
                      <span tabIndex={0} className="cursor-help">
                        {translate("{value0} · 均值", { value0: (gatewayDurationLossLabel(gatewayName)) })}
                      </span>
                    </MetricTooltip>
                  ),
                  value: formatSignedMilliseconds(durationLoss?.averageMilliseconds ?? null),
                  accent: 'var(--chart-cat-5)',
                  icon: Clock3Icon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedMilliseconds(durationLoss?.p50Milliseconds ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedMilliseconds(durationLoss?.p95Milliseconds ?? null),
                    },
                    {
                      label: 'P99',
                      value: formatSignedMilliseconds(durationLoss?.p99Milliseconds ?? null),
                    },
                  ],
                },
                {
                  key: 'generation',
                  label: (
                    <MetricTooltip
                      title={translate("生成速度损失")}
                      description={generationSpeedLossExplanation()}
                      direction={generationSpeedLossDirection()}
                      color="var(--chart-cat-1)"
                    >
                      <span tabIndex={0} className="cursor-help">
                        {translate("生成速度损失 · 均值")}
                      </span>
                    </MetricTooltip>
                  ),
                  value: formatSignedRatio(generationSpeedLoss?.average ?? null),
                  accent: 'var(--chart-cat-1)',
                  icon: ZapIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedRatio(generationSpeedLoss?.p50 ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedRatio(generationSpeedLoss?.p95 ?? null),
                    },
                  ],
                },
                {
                  key: 'throughput',
                  label: (
                    <MetricTooltip
                      title={translate("吞吐速度损失")}
                      description={throughputSpeedLossExplanation()}
                      direction={throughputSpeedLossDirection()}
                      color="var(--chart-cat-5)"
                    >
                      <span tabIndex={0} className="cursor-help">
                        {translate("吞吐速度损失 · 均值")}
                      </span>
                    </MetricTooltip>
                  ),
                  value: formatSignedRatio(throughputSpeedLoss?.average ?? null),
                  accent: 'var(--chart-cat-5)',
                  icon: GaugeIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedRatio(throughputSpeedLoss?.p50 ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedRatio(throughputSpeedLoss?.p95 ?? null),
                    },
                  ],
                },
              ]}
            />
          </section>

          <MonitorCharts detail={detail} />

          {detail.errors.length === 0 ? null : <ErrorDistribution detail={detail} />}

          <MonitorSampleTable
            detail={detail}
            labels={labels}
            refreshVersion={detailVersion}
            protocolTitle={selectedProtocol?.title}
            protocolIconKey={selectedProtocol?.iconKey}
          />

          <SurfaceCard
            title={translate("采样配置")}
            bodyClassName="p-4"
          >
            <DescriptionList
              variant="label-strips"
              columns={2}
              items={configurationItems}
            />
          </SurfaceCard>
        </div>
      )}

    </ManageContent>
  )
}
