import { useEffect, useRef, useState } from 'react'

import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { LoadingState, Stat, StatGroup, StatusText } from '@taicode/common-web/components'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { JsonView } from '@taicode/common-web/components/json-view'
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@taicode/common-web/ui'

import { formatDate, formatDuration, formatMs, formatNumber, formatPercent, statusTone } from '@root/format'
import { useServices } from '@root/services/core'

import { ReportSampleCharts } from './report-charts'

import type { RunSummary, TestRunDetail, TestRunView } from '@root/services/mimicai'

interface ReportDetailDialogProps {
  readonly open: boolean
  readonly run: TestRunView | null
  readonly cancelling: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onCancel: (run: TestRunView) => void
}

function statusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return '等待中'
    case 'running':
      return '运行中'
    case 'success':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    default:
      return status
  }
}

function SummaryMetrics(props: { readonly summary: RunSummary }) {
  const { summary } = props

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">执行概览</h3>
        <StatGroup columns={4}>
          <Stat label="总请求" value={summary.total} hint="参与汇总的正式请求" />
          <Stat label="成功请求" value={summary.success} hint="HTTP 与响应解析均成功" tone="success" />
          <Stat label="失败请求" value={summary.failed} hint={`失败率 ${formatPercent(summary.errorRate)}`} tone={summary.failed > 0 ? 'warning' : 'default'} />
          <Stat label="执行耗时" value={formatDuration(summary.durationMs)} hint="正式请求阶段总耗时" />
          <Stat label="吞吐" value={`${formatNumber(summary.throughput)} req/s`} hint="按实际执行耗时计算" />
          <Stat label="输出 Tokens" value={summary.outputTokens} hint="所有正式请求累计" />
          <Stat label="期望 TTFT" value={formatMs(summary.expectedTtftMs)} hint="任务配置值" />
          <Stat label="期望 TPS" value={`${formatNumber(summary.expectedTps)} tokens/s`} hint="任务配置值" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">TTFT</h3>
        <StatGroup columns={3}>
          <Stat label="平均 TTFT" value={formatMs(summary.ttftAvg)} hint="正式请求平均值" />
          <Stat label="P50" value={formatMs(summary.ttftP50)} hint="中位数" />
          <Stat label="P90" value={formatMs(summary.ttftP90)} hint="90% 分位" />
          <Stat label="P95" value={formatMs(summary.ttftP95)} hint="95% 分位" />
          <Stat label="P99" value={formatMs(summary.ttftP99)} hint="99% 分位" />
          <Stat label="最大值" value={formatMs(summary.ttftMax)} hint="最慢首 token 时间" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">总耗时与网关增量</h3>
        <StatGroup columns={4}>
          <Stat label="总耗时 P50" value={formatMs(summary.totalP50)} hint="端到端中位数" />
          <Stat label="总耗时 P95" value={formatMs(summary.totalP95)} hint="端到端 95% 分位" />
          <Stat label="总耗时 P99" value={formatMs(summary.totalP99)} hint="端到端 99% 分位" />
          <Stat label="TTFT 比率 P50" value={summary.ttftRatioP50 === null ? '-' : `${formatNumber(summary.ttftRatioP50, 2)}x`} hint="实测 / 期望" />
          <Stat label="额外耗时 P50" value={formatMs(summary.overheadP50Ms)} hint="相对期望 TTFT" />
          <Stat label="额外耗时 P95" value={formatMs(summary.overheadP95Ms)} hint="相对期望 TTFT" />
          <Stat label="网关增量 P50" value={formatMs(summary.gatewayOverheadP50Ms)} hint="扣除 nop 基线" />
          <Stat label="网关增量 P95" value={formatMs(summary.gatewayOverheadP95Ms)} hint="扣除 nop 基线" />
        </StatGroup>
      </section>

      <section className="space-y-3">
        <h3 className="text-ui-sm font-semibold text-foreground">nop 基线与 TPS</h3>
        <StatGroup columns={4}>
          <Stat label="基线 P50" value={formatMs(summary.baselineP50Ms)} hint="目标网关空状态延迟" />
          <Stat label="基线 P95" value={formatMs(summary.baselineP95Ms)} hint="目标网关空状态延迟" />
          <Stat label="基线失败率" value={formatPercent(summary.baselineErrorRate)} hint="nop 探测失败比例" />
          <Stat
            label="平均 TPS"
            value={formatNumber(summary.tpsAvg)}
            hint={`TPS P50 ${formatNumber(summary.tpsP50)} tokens/s`}
          />
        </StatGroup>
      </section>
    </div>
  )
}

export function ReportDetailDialog(props: ReportDetailDialogProps) {
  const { open, run, cancelling, onOpenChange, onCancel } = props
  const mimicaiService = useServices().mimicai
  const [detail, setDetail] = useState<TestRunDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)

  useEffect(() => {
    if (!open || run === null) {
      setDetail(null)
      setError(null)
      setLoading(false)
      return
    }

    let active = true
    const load = (initial: boolean) => {
      const currentRequest = ++requestId.current
      if (initial) setLoading(true)
      void mimicaiService.getRun(run.id)
        .then((next) => {
          if (!active || currentRequest !== requestId.current) return
          setDetail(next)
          setError(null)
        })
        .catch((cause: unknown) => {
          if (!active || currentRequest !== requestId.current) return
          setError(cause)
        })
        .finally(() => {
          if (active && currentRequest === requestId.current) setLoading(false)
        })
    }

    load(true)
    const timer = window.setInterval(() => load(false), 8_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [mimicaiService, open, run])

  const currentStatus = detail?.status ?? run?.status ?? ''
  const cancellable = currentStatus === 'Pending' || currentStatus === 'Running'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(94dvh,64rem)] sm:max-w-(--dialog-width-2xl)">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{detail?.taskName ?? run?.taskName ?? '测试报告'}</DialogTitle>
          <DialogDescription className="font-mono">
            {detail?.id ?? run?.id ?? ''}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="min-h-0 overflow-y-auto p-5">
          {loading && detail === null ? (
            <LoadingState title="正在加载报告" description="读取汇总指标和请求样本。" />
          ) : error !== null && detail === null ? (
            <ErrorDetails
              error={error}
              title="测试报告加载失败"
              action={(
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (run === null) return
                    setLoading(true)
                    void mimicaiService.getRun(run.id)
                      .then((next) => {
                        setDetail(next)
                        setError(null)
                      })
                      .catch((cause: unknown) => setError(cause))
                      .finally(() => setLoading(false))
                  }}
                >
                  重试
                </Button>
              )}
            />
          ) : detail === null ? null : (
            <div className="space-y-5">
              {detail.errorMessage === null ? null : (
                <Alert variant="destructive">
                  <AlertDescription>{detail.errorMessage}</AlertDescription>
                </Alert>
              )}

              <StatGroup columns={4}>
                <Stat
                  label="运行状态"
                  value={(
                    <StatusText tone={statusTone(detail.status)}>
                      {statusLabel(detail.status)}
                    </StatusText>
                  )}
                  hint={`触发方式 ${detail.trigger}`}
                />
                <Stat label="样本数" value={detail.sampleCount} hint={`已返回 ${detail.samples.length} 条`} />
                <Stat label="开始时间" value={formatDate(detail.startedTime)} hint={`创建 ${formatDate(detail.createdTime)}`} />
                <Stat label="完成时间" value={formatDate(detail.finishedTime)} hint="任务结束时间" />
              </StatGroup>

              {detail.summary === null ? (
                <Alert variant="muted">
                  <AlertDescription>
                    状态：{statusLabel(detail.status)}，当前样本数：{detail.sampleCount}。任务完成后会生成完整汇总指标。
                  </AlertDescription>
                </Alert>
              ) : (
                <SummaryMetrics summary={detail.summary} />
              )}

              <ReportSampleCharts samples={detail.samples} />

              <section className="space-y-2">
                <h3 className="text-ui-sm font-semibold text-foreground">任务配置</h3>
                <JsonView value={detail.config} readonly minHeight={160} />
              </section>
            </div>
          )}
        </DialogBody>
        <DialogFooter className="border-t border-border px-5">
          {cancellable && run !== null ? (
            <LoadingButton
              as={Button}
              type="button"
              variant="destructive"
              loading={cancelling}
              loadingText="正在取消…"
              onClick={() => onCancel(run)}
            >
              取消运行
            </LoadingButton>
          ) : null}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
