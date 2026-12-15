import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
} from 'lucide-react'

import { useCore, useNavigate, type WebRouteComponentProps } from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { IdCell, LoadingState, Stat, StatGroup, SurfaceCard } from '@taicode/common-web/components'
import { JsonView } from '@taicode/common-web/components/json-view'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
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
import { StatusText } from '@root/base/status-text'
import {
  formatDate,
  formatDuration,
  formatMs,
  formatNumber,
  formatPercent,
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { useServices } from '@root/services/core'

import { ReportSampleCharts } from './widgets/report-charts'
import { ReportRequestTable } from './widgets/report-request-table'

import type { RunSummary, TestRunDetail } from '@root/services/mimicai'

const POLL_INTERVAL_MS = 2_000

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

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

function TurboSummarySection(props: { readonly turbo: NonNullable<RunSummary['turbo']> }) {
  const { turbo } = props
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
          value={formatSpeed(turbo.peakThroughputSpeed)}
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
                    <TableMetricCell value={formatSpeed(stage.throughputSpeedAvg)} />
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

function SummaryMetrics(props: { readonly summary: RunSummary }) {
  const { summary } = props

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">执行概览</h3>
        <StatGroup columns={4}>
          <Stat label="正式请求" value={summary.total} hint="参与报告汇总的请求" />
          <Stat label="成功请求" value={summary.success} hint="HTTP 2xx 且响应体完整读取" tone="success" />
          <Stat
            label="失败请求"
            value={summary.failed}
            hint={`失败率 ${formatPercent(summary.errorRate)}`}
            tone={summary.failed > 0 ? 'warning' : 'default'}
          />
          <Stat label="执行耗时" value={formatDuration(summary.durationMs)} hint="正式请求阶段总耗时" />
          <Stat
            label="请求吞吐"
            value={`${formatNumber(summary.requestsPerSecond, 2)} req/s`}
            hint="按正式请求阶段实际耗时计算"
          />
          <Stat
            label="总 Tokens"
            value={summary.totalTokens}
            hint={`输入 ${summary.inputTokens} · 输出 ${summary.outputTokens}`}
          />
          <Stat label="期望延迟" value={formatMs(summary.expectedLatencyMs)} hint="任务配置值" />
          <Stat
            label="期望生成速度"
            value={formatSpeed(summary.expectedGenerationSpeed)}
            hint="任务配置值"
          />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">网关真实延迟</h3>
        <StatGroup columns={3}>
          <Stat
            label="真实延迟平均"
            value={formatMs(summary.gatewayLatencyAvgMs)}
            hint="逐请求扣除 MimicAI 模拟耗时与基础延迟 P50"
          />
          <Stat
            label="真实延迟 P50"
            value={formatMs(summary.gatewayLatencyP50Ms)}
            hint="按校正后的正式请求分布计算"
          />
          <Stat
            label="真实延迟 P95"
            value={formatMs(summary.gatewayLatencyP95Ms)}
            hint="按校正后的正式请求分布计算"
          />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">原始延迟</h3>
        <StatGroup columns={3}>
          <Stat label="平均延迟" value={formatMs(summary.latencyAvgMs)} hint="未扣除任何耗时的原始值" />
          <Stat label="P50" value={formatMs(summary.latencyP50Ms)} hint="中位数" />
          <Stat label="P90" value={formatMs(summary.latencyP90Ms)} hint="90% 分位" />
          <Stat label="P95" value={formatMs(summary.latencyP95Ms)} hint="95% 分位" />
          <Stat label="P99" value={formatMs(summary.latencyP99Ms)} hint="99% 分位" />
          <Stat label="最大值" value={formatMs(summary.latencyMaxMs)} hint="最慢的首段响应时间" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">基础探测与端到端耗时</h3>
        <StatGroup columns={3}>
          <Stat label="基础延迟 P50" value={formatMs(summary.baselineP50Ms)} hint="同协议最小合法响应" />
          <Stat label="基础延迟 P95" value={formatMs(summary.baselineP95Ms)} hint="同协议最小合法响应" />
          <Stat
            label="基础探测失败率"
            value={formatPercent(summary.baselineErrorRate)}
            hint="未执行基础探测时为空"
          />
          <Stat label="总耗时 P50" value={formatMs(summary.totalP50Ms)} hint="正式请求端到端中位数" />
          <Stat label="总耗时 P95" value={formatMs(summary.totalP95Ms)} hint="正式请求端到端 95% 分位" />
          <Stat label="总耗时 P99" value={formatMs(summary.totalP99Ms)} hint="正式请求端到端 99% 分位" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">生成速度与吞吐速度</h3>
        <StatGroup columns={4}>
          <Stat
            label="平均生成速度"
            value={formatSpeed(summary.generationSpeedAvg)}
            hint="仅计算首段响应之后的生成阶段"
          />
          <Stat
            label="生成速度 P50"
            value={formatSpeed(summary.generationSpeedP50)}
            hint="生成阶段速度中位数"
          />
          <Stat
            label="平均吞吐速度"
            value={formatSpeed(summary.throughputSpeedAvg)}
            hint="（输入 + 输出 Tokens）/ 生成阶段耗时"
          />
          <Stat
            label="吞吐速度 P50"
            value={formatSpeed(summary.throughputSpeedP50)}
            hint="逐请求吞吐速度中位数"
          />
        </StatGroup>
      </section>
    </div>
  )
}

export function ReportDetailPage({ params }: WebRouteComponentProps<'reports/:runId'>) {
  const { runId } = params
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const [detail, setDetail] = useState<TestRunDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState<'markdown' | 'csv' | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)

  async function refresh(initial: boolean) {
    const current = ++requestId.current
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
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    setDetail(null)
    void refresh(true)
    return () => {
      requestId.current += 1
    }
    // runId 变化时重置页面，异步结果由 requestId 隔离。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mimicaiService, runId])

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
      toaster.error(errorMessage(cause))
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
      toaster.error(errorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const currentStatus = detail?.status ?? ''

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
            onClick={() => { void refresh(false) }}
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
                状态刷新失败：{errorMessage(error)}。页面会继续自动重试。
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

          <StatGroup columns={4}>
            <Stat
              label="运行状态"
              value={(
                <StatusText tone={statusTone(detail.status)} size="md">
                  {runStatusLabel(detail.status)}
                </StatusText>
              )}
              hint={`触发方式 ${runTriggerLabel(detail.trigger)}`}
            />
            <Stat
              label="请求总数"
              value={detail.requestCount}
              hint={`正式 ${detail.formalRequestCount} · 基础 ${detail.baselineRequestCount} · 预热 ${detail.warmupRequestCount}`}
            />
            <Stat label="开始时间" value={formatDate(detail.startedTime)} hint={`创建 ${formatDate(detail.createdTime)}`} />
            <Stat label="完成时间" value={formatDate(detail.finishedTime)} hint="任务结束时间" />
          </StatGroup>

          <SummaryMetrics summary={detail.summary} />

          {detail.summary.turbo === null ? null : (
            <TurboSummarySection turbo={detail.summary.turbo} />
          )}

          <ReportSampleCharts
            requests={detail.requests}
            formalRequestCount={detail.formalRequestCount}
            baselineRequestCount={detail.baselineRequestCount}
          />

          <ReportRequestTable
            requests={detail.requests}
            totalCount={detail.requestCount}
            loading={loading || refreshing}
          />

          <SurfaceCard
            title="任务配置"
            description="本次运行使用的目标网关、协议、请求内容与负载参数"
            bodyClassName="p-4"
          >
            <JsonView value={detail.config} readonly minHeight={160} />
          </SurfaceCard>
        </div>
      )}
    </ManageContent>
  )
}
