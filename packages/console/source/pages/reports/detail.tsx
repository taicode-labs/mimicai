import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  Clock3Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GaugeIcon,
  ServerIcon,
  XCircleIcon,
} from 'lucide-react'

import {
  defineSearch,
  searchField,
  useCore,
  useNavigate,
  useServiceState,
  type SearchOf,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  IdCell,
  LoadingState,
  Stat,
  StatGroup,
  StatusText,
  SurfaceCard,
} from '@taicode/common-web/components'
import { JsonView } from '@taicode/common-web/components/json-view'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@taicode/common-web/ui'

import { TableMetricCell } from '@root/base/data-table'
import { ManageContent } from '@root/base/layout/manage/layout'
import {
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { measurementLabels, type MeasurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import { ReportSampleCharts } from './widgets/report-charts'
import { ReportRequestTable } from './widgets/report-request-table'

import type { RunSummary, TestRunDetail } from '@root/services/mimicai'

export const reportDetailSearch = defineSearch({
  runId: searchField.string(),
})

export type ReportDetailSearch = SearchOf<typeof reportDetailSearch>

const POLL_INTERVAL_MS = 2_000
const MIN_REFRESH_FEEDBACK_MS = 400

function downloadTextFile(filename: string, content: string, contentType: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: contentType }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function turboStopReasonLabel(reason: string | null): string {
  if (reason === 'request_failure') return '出现失败请求'
  if (reason === 'throughput_drop') return '吞吐速度下降'
  if (reason === 'concurrency_limit') return '达到并发上限'
  return '—'
}

function TurboSummarySection(props: {
  readonly turbo: NonNullable<RunSummary['turbo']>
  readonly labels: MeasurementLabels
}) {
  const { turbo, labels } = props
  if (!turbo.enabled) return null

  return (
    <section className="space-y-3">
      <h3 className="text-ui-sm font-semibold text-foreground">Turbo 阶梯压测</h3>
      <StatGroup columns={3}>
        <Stat
          label="最大稳定并发"
          value={turbo.maxStableConcurrency ?? '—'}
          hint="吞吐未下降且无失败的最高并发级别"
        />
        <Stat
          label="峰值吞吐速度"
          value={formatSpeed(turbo.peakThroughputSpeed, labels.speedUnit)}
          hint="稳定级别中的最高平均吞吐速度"
        />
        <Stat
          label="停止原因"
          value={turboStopReasonLabel(turbo.stopReason)}
          hint={`共 ${turbo.stages.length} 个并发级别`}
        />
      </StatGroup>
      <SurfaceCard bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-ui-sm">
            <thead className="border-b border-border text-ui-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">并发</th>
                <th className="px-4 py-2.5 text-right font-medium">成功率</th>
                <th className="px-4 py-2.5 text-right font-medium">吞吐速度</th>
                <th className="px-4 py-2.5 text-right font-medium">请求吞吐</th>
                <th className="px-4 py-2.5 text-right font-medium">状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {turbo.stages.map((stage) => (
                <tr key={stage.concurrency}>
                  <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-foreground">
                    {stage.concurrency}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <TableMetricCell
                      value={stage.total === 0
                        ? '—'
                        : formatPercent(stage.success / stage.total)}
                      detail={`${stage.success} / ${stage.total} 成功`}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <TableMetricCell value={formatSpeed(stage.throughputSpeedAvg, labels.speedUnit)} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <TableMetricCell
                      value={`${formatNumber(stage.requestsPerSecond, 2)} req/s`}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {!stage.complete ? (
                      <Badge variant="secondary">运行中</Badge>
                    ) : stage.failed > 0 ? (
                      <Badge variant="danger">有失败</Badge>
                    ) : (
                      <Badge variant="success">正常</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </section>
  )
}

function signedPercentChange(value: number | null, target: number): string | null {
  if (value === null || target <= 0) return null
  const change = (value - target) / target
  if (Math.abs(change) < 0.0005) return '与目标一致'
  return `${change > 0 ? '+' : ''}${formatPercent(change)}`
}

function CollapsibleSection(props: {
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}) {
  return (
    <details className="surface-card group overflow-hidden">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 bg-(--cf-surface-elevated) px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 className="text-ui-sm font-medium text-muted-foreground">{props.title}</h2>
          <span className="text-ui-2xs text-muted-foreground">{props.description}</span>
        </div>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none" />
      </summary>
      <div className="border-t border-(--cf-line) bg-card px-4 py-4">
        {props.children}
      </div>
    </details>
  )
}

function CoreResults(props: {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
}) {
  const { detail, labels } = props
  const { summary } = detail
  const active = isRunActive(detail.status)
  const failed = summary.failed > 0
  const successRate = summary.total === 0 ? null : summary.success / summary.total
  const ResultIcon = active ? ActivityIcon : failed ? XCircleIcon : CheckCircle2Icon
  const resultTone = active ? 'info' : failed ? 'danger' : 'success'
  const resultCopy = active
    ? '测试运行中，以下为当前累计结果。'
    : summary.total === 0
      ? '还没有正式请求结果。'
      : failed
        ? `${summary.failed} 条正式请求失败，先排查网关稳定性。`
        : '本次正式请求全部成功。'
  const resultDetail = [
    summary.latencyP50Ms === null
      ? null
      : `${labels.latencyLabel} P50 ${formatMs(summary.latencyP50Ms)}，P95 ${formatMs(summary.latencyP95Ms)}。`,
    summary.generationSpeedP50 === null
      ? null
      : `生成速度 P50 ${formatSpeed(summary.generationSpeedP50, labels.speedUnit)}，目标 ${formatSpeed(summary.expectedGenerationSpeed, labels.speedUnit)}。`,
    summary.gatewayLatencyP95Ms === null
      ? null
      : `网关额外延迟 P95 ${formatMs(summary.gatewayLatencyP95Ms)}。`,
  ].filter((item): item is string => item !== null).join(' ')
  const latencyTargetChange = signedPercentChange(
    summary.latencyP50Ms,
    summary.expectedLatencyMs,
  )
  const speedTargetChange = signedPercentChange(
    summary.generationSpeedP50,
    summary.expectedGenerationSpeed,
  )

  return (
    <SurfaceCard
      title="核心结果"
      description={`优先展示成功率、${labels.latencyLabel}、生成速度与网关额外开销`}
      bodyClassName="p-4"
    >
      <div className={`flex items-start gap-3 border-l-2 pl-3 ${resultTone === 'info'
        ? 'border-info text-info'
        : resultTone === 'danger'
          ? 'border-danger text-danger'
          : 'border-success text-success'}`}
      >
        <ResultIcon className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="text-ui-sm font-medium text-foreground">{resultCopy}</p>
          <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
            {resultDetail || '正式请求写入后，这里会汇总测试结论。'}
          </p>
        </div>
      </div>

      <StatGroup columns={4} className="mt-4">
        <Stat
          icon={CheckCircle2Icon}
          label="请求成功率"
          value={formatPercent(successRate)}
          hint={`${summary.success} / ${summary.total} 条正式请求成功`}
          tone={failed ? 'warning' : 'success'}
        />
        <Stat
          icon={Clock3Icon}
          label={`${labels.latencyLabel} P50`}
          value={formatMs(summary.latencyP50Ms)}
          hint={[
            `目标 ${formatMs(summary.expectedLatencyMs)}`,
            latencyTargetChange === null ? null : `偏差 ${latencyTargetChange}`,
            `P95 ${formatMs(summary.latencyP95Ms)}`,
          ].filter(Boolean).join(' · ')}
        />
        <Stat
          icon={GaugeIcon}
          label="生成速度 P50"
          value={formatSpeed(summary.generationSpeedP50, labels.speedUnit)}
          hint={[
            `目标 ${formatSpeed(summary.expectedGenerationSpeed, labels.speedUnit)}`,
            speedTargetChange === null ? null : `偏差 ${speedTargetChange}`,
            `均值 ${formatSpeed(summary.generationSpeedAvg, labels.speedUnit)}`,
          ].filter(Boolean).join(' · ')}
        />
        <Stat
          icon={ServerIcon}
          label="网关额外延迟 P95"
          value={formatMs(summary.gatewayLatencyP95Ms)}
          hint={`P50 ${formatMs(summary.gatewayLatencyP50Ms)} · 均值 ${formatMs(summary.gatewayLatencyAvgMs)}`}
        />
      </StatGroup>

      <div className="mt-3 border-t border-border pt-3 text-ui-2xs text-muted-foreground">
        {detail.formalRequestCount} 条正式请求 · {detail.baselineRequestCount} 条基础探测 · {detail.warmupRequestCount} 条预热
        {' · '}
        {active
          ? `开始于 ${formatDate(detail.startedTime)}`
          : `完成于 ${formatDate(detail.finishedTime)}`}
      </div>
    </SurfaceCard>
  )
}

function DetailedMetrics(props: {
  readonly summary: RunSummary
  readonly labels: MeasurementLabels
}) {
  const { summary, labels } = props

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">{labels.latencyLabel}分布</h3>
        <StatGroup columns={4}>
          <Stat label="平均" value={formatMs(summary.latencyAvgMs)} hint="未扣除任何耗时" />
          <Stat label="P50" value={formatMs(summary.latencyP50Ms)} hint="中位数" />
          <Stat label="P90" value={formatMs(summary.latencyP90Ms)} hint="90% 分位" />
          <Stat label="P95" value={formatMs(summary.latencyP95Ms)} hint="95% 分位" />
          <Stat label="P99" value={formatMs(summary.latencyP99Ms)} hint="99% 分位" />
          <Stat label="最大值" value={formatMs(summary.latencyMaxMs)} hint="最慢的首包响应" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">网关与基础探测</h3>
        <StatGroup columns={4}>
          <Stat label="网关延迟平均" value={formatMs(summary.gatewayLatencyAvgMs)} hint="扣除模拟耗时与基础延迟" />
          <Stat label="网关延迟 P50" value={formatMs(summary.gatewayLatencyP50Ms)} hint="校正后的中位数" />
          <Stat label="网关延迟 P95" value={formatMs(summary.gatewayLatencyP95Ms)} hint="校正后的 95% 分位" />
          <Stat label="基础延迟 P50" value={formatMs(summary.baselineP50Ms)} hint="同协议最小合法响应" />
          <Stat label="基础延迟 P95" value={formatMs(summary.baselineP95Ms)} hint="同协议最小合法响应" />
          <Stat
            label="基础探测失败率"
            value={formatPercent(summary.baselineErrorRate)}
            hint="未执行基础探测时为空"
          />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">速度、端到端耗时与计量</h3>
        <StatGroup columns={4}>
          <Stat label="生成速度平均" value={formatSpeed(summary.generationSpeedAvg, labels.speedUnit)} hint={`输出 ${labels.usageLabel} / 生成耗时`} />
          <Stat label="生成速度 P50" value={formatSpeed(summary.generationSpeedP50, labels.speedUnit)} hint="生成阶段中位数" />
          <Stat label="吞吐速度平均" value={formatSpeed(summary.throughputSpeedAvg, labels.speedUnit)} hint={`（输入 + 输出 ${labels.usageLabel}）/ 生成耗时`} />
          <Stat label="吞吐速度 P50" value={formatSpeed(summary.throughputSpeedP50, labels.speedUnit)} hint="逐请求中位数" />
          <Stat label="端到端 P50" value={formatMs(summary.totalP50Ms)} hint="首包 + 完整生成" />
          <Stat label="端到端 P95" value={formatMs(summary.totalP95Ms)} hint="首包 + 完整生成" />
          <Stat label="端到端 P99" value={formatMs(summary.totalP99Ms)} hint="首包 + 完整生成" />
          <Stat
            label="请求吞吐"
            value={`${formatNumber(summary.requestsPerSecond, 2)} req/s`}
            hint={`执行 ${formatDuration(summary.durationMs)}`}
          />
          <Stat label={labels.inputLabel} value={summary.inputUnits} hint="成功正式请求合计" />
          <Stat label={labels.outputLabel} value={summary.outputUnits} hint="成功正式请求合计" />
          <Stat label={labels.totalLabel} value={summary.totalUnits} hint="输入 + 输出" />
        </StatGroup>
      </section>
    </div>
  )
}

export function ReportDetailPage({
  search,
  data,
}: WebRouteComponentProps<'detail', ReportDetailSearch, TestRunDetail>) {
  const { runId } = search
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<TestRunDetail | null>(data)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState<'markdown' | 'csv' | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)

  async function refresh(initial: boolean, minimumFeedbackMs = 0) {
    const current = ++requestId.current
    const startedAt = performance.now()
    if (initial) {
      setLoading(true)
      setError(null)
    } else {
      setRefreshing(true)
    }
    try {
      const next = await mimicaiService.getRun(runId)
      if (current !== requestId.current) return
      setDetail(next)
      setError(null)
    } catch (cause) {
      if (current === requestId.current) setError(cause)
    } finally {
      if (current === requestId.current) {
        if (minimumFeedbackMs > 0) {
          const remaining = minimumFeedbackMs - (performance.now() - startedAt)
          if (remaining > 0) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, remaining)
            })
          }
        }
        if (current !== requestId.current) return
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    setDetail(data)
    setLoading(false)
    setError(null)
    void mimicaiService.loadTasks()
    return () => {
      requestId.current += 1
    }
  }, [data, mimicaiService, runId])

  const active = detail !== null && isRunActive(detail.status)

  useEffect(() => {
    if (!active) return
    let disposed = false
    let timer: number | undefined

    const schedule = () => {
      timer = window.setTimeout(() => {
        void mimicaiService.getRun(runId)
          .then((next) => {
            if (disposed) return
            setDetail(next)
            setError(null)
            if (isRunActive(next.status)) schedule()
          })
          .catch((cause: unknown) => {
            if (disposed) return
            setError(cause)
            schedule()
          })
      }, POLL_INTERVAL_MS)
    }

    schedule()
    return () => {
      disposed = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [active, mimicaiService, runId])

  async function cancel() {
    if (detail === null) return
    setCancelling(true)
    try {
      const cancelled = await mimicaiService.cancelRun(detail.id)
      toaster.success(cancelled ? '已取消测试运行' : '任务已结束，无需取消')
      await refresh(false)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setCancelling(false)
    }
  }

  async function exportReport(format: 'markdown' | 'csv') {
    setExporting(format)
    try {
      const file = await mimicaiService.exportRun(runId, format)
      downloadTextFile(file.filename, file.content, file.contentType)
      toaster.success(format === 'markdown' ? '已导出 Markdown 报告' : '已导出 CSV 原始数据')
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const currentStatus = detail?.status ?? ''
  const selectedProtocol = tasks.protocols.find((protocol) => (
    protocol.id === detail?.config.protocol
  ))
  const labels = measurementLabels(selectedProtocol, detail?.config.streaming ?? true)

  return (
    <ManageContent
      title={detail?.taskName ?? '测试报告'}
      description={detail === null ? '查看测试运行状态、指标与逐请求明细。' : (
        <span className="inline-flex flex-wrap items-center gap-2">
          <StatusText tone={statusTone(currentStatus)} size="sm">
            {runStatusLabel(currentStatus)}
          </StatusText>
          <Badge variant={detail.trigger === 'schedule' ? 'info' : 'secondary'}>
            {runTriggerLabel(detail.trigger)}
          </Badge>
          <IdCell value={detail.id} />
        </span>
      )}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <ResponsiveActionButton
            type="button"
            variant="outline"
            icon={<ArrowLeftIcon />}
            label="返回列表"
            onClick={() => navigate({ to: '/reports' })}
          />
          {detail === null ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={exporting !== null}>
                  <DownloadIcon />
                  {exporting === null ? '导出报告' : '正在导出…'}
                  <ChevronDownIcon className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportReport('markdown') }}
                >
                  <FileTextIcon />
                  Markdown 报告
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportReport('csv') }}
                >
                  <FileSpreadsheetIcon />
                  CSV 原始数据
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <RefreshButton
            label="刷新"
            loading={refreshing}
            onClick={() => { void refresh(false, MIN_REFRESH_FEEDBACK_MS) }}
          />
          {active ? (
            <LoadingButton
              as={Button}
              type="button"
              variant="destructive"
              size="sm"
              loading={cancelling}
              loadingText="正在取消…"
              onClick={() => { void cancel() }}
            >
              取消运行
            </LoadingButton>
          ) : null}
        </div>
      )}
    >
      {loading && detail === null ? (
        <LoadingState title="正在加载报告" description="读取运行状态、逐请求记录和实时聚合指标。" />
      ) : error !== null && detail === null ? (
        <ErrorDetails
          error={error}
          title="测试报告加载失败"
          action={(
            <Button variant="outline" size="sm" onClick={() => { void refresh(true) }}>
              重试
            </Button>
          )}
        />
      ) : detail === null ? null : (
        <div className="space-y-5">
          {error === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>
                状态刷新失败：{getErrorMessage(error)}。页面会继续自动重试。
              </AlertDescription>
            </Alert>
          )}

          {detail.errorMessage === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>{detail.errorMessage}</AlertDescription>
            </Alert>
          )}

          {active && detail.requestCount === 0 ? (
            <Alert variant="muted">
              <AlertDescription>
                运行中的报告每 2 秒自动刷新，首条基础探测写入后会立即出现在这里。
              </AlertDescription>
            </Alert>
          ) : null}

          <CoreResults detail={detail} labels={labels} />

          {detail.summary.turbo === null ? null : (
            <TurboSummarySection turbo={detail.summary.turbo} labels={labels} />
          )}

          <CollapsibleSection
            title="详细指标"
            description={`${labels.latencyLabel}分位数、网关开销、基础探测、速度分布与${labels.usageLabel}计量`}
          >
            <DetailedMetrics summary={detail.summary} labels={labels} />
          </CollapsibleSection>

          <ReportSampleCharts
            requests={detail.requests}
            formalRequestCount={detail.formalRequestCount}
            baselineRequestCount={detail.baselineRequestCount}
            labels={labels}
          />

          <ReportRequestTable
            requests={detail.requests}
            totalCount={detail.requestCount}
            loading={loading || refreshing}
            labels={labels}
          />

          <CollapsibleSection
            title="任务配置"
            description="本次运行使用的目标网关、协议、请求内容与负载参数"
          >
            <JsonView value={detail.config} readonly minHeight={160} />
          </CollapsibleSection>
        </div>
      )}
    </ManageContent>
  )
}
