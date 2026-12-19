import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleSlash2Icon,
  Clock3Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GaugeIcon,
  TimerIcon,
  TriangleAlertIcon,
  ZapIcon,
} from 'lucide-react'

import {
  useCore,
  useNavigate,
  useServiceState,
  type DefaultSearch,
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
  SurfaceCardBody,
  SurfaceCardHeader,
  SurfaceCardShell,
} from '@taicode/common-web/components'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  formatDuration,
  formatMs,
  formatNumber,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { MetricBand } from '@root/base/metric-band'
import {
  availabilityColorOf,
  availabilityLevelOf,
  availabilityRateOf,
} from '@root/base/monitor-availability'
import {
  GatewayReference,
  ProtocolReference,
} from '@root/base/reference'
import {
  formatCompactSpeed,
  formatOptionalDateTime,
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayEmptyLossLabel,
  gatewayLossLabel,
  gatewayPayloadLossLabel,
  measurementLabels,
  turboStopReasonLabel,
  type MeasurementLabels,
} from '@root/measurement'
import { useServices } from '@root/services/core'

import { ReportRequestTable } from './widgets/report-request-table'
import { ReportTrends } from './widgets/report-trends'
import {
  useReportFormalRequests,
  type ReportFormalRequest,
} from './widgets/use-report-formal-requests'

import type { RunSummary, TestRunDetail } from '@root/services/mimicai'

const POLL_INTERVAL_MILLISECONDS = 2_000
const MIN_REFRESH_FEEDBACK_MILLISECONDS = 400

type UiTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral'

interface FailureGroup {
  readonly code: string
  readonly count: number
}

interface ReportOutcome {
  readonly title: string
  readonly summary: string
  readonly tone: UiTone
  readonly icon: ComponentType<{ readonly className?: string }>
}

const TONE_COLOR: Readonly<Record<UiTone, string>> = {
  success: 'var(--cf-success)',
  danger: 'var(--cf-danger)',
  warning: 'var(--cf-warning)',
  info: 'var(--cf-info)',
  neutral: 'var(--cf-ink)',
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

function formalFailureGroups(requests: readonly ReportFormalRequest[]): FailureGroup[] {
  const counts = new Map<string, number>()
  for (const request of requests) {
    if (request.phase !== 'formal' || request.succeeded) continue
    const code = request.errorCode
      ?? (request.statusCode === null ? '未知错误' : `HTTP ${request.statusCode}`)
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((left, right) => right.count - left.count)
}

function outcomeFor(detail: TestRunDetail): ReportOutcome {
  const { summary } = detail
  const status = detail.status.toLowerCase()

  if (isRunActive(detail.status)) {
    let copy = '正在准备测量，启动预检或首批请求结果写入后会自动更新。'
    if (detail.requestCount > 0 && summary.total === 0) {
      copy = '正在建立测试基线并准备第一批正式请求。'
    } else if (summary.total > 0) {
      copy = `已收到 ${summary.total} 条正式请求，${summary.success} 条成功${
        summary.failed > 0 ? `，${summary.failed} 条失败` : ''
      }。数据会持续刷新。`
    }
    return {
      title: status === 'pending' ? '等待开始' : '正在测量',
      summary: copy,
      tone: 'info',
      icon: status === 'pending' ? Clock3Icon : ActivityIcon,
    }
  }

  if (status === 'cancelled') {
    const copy = summary.total === 0
      ? '任务在产生正式请求前被取消，未形成可用的延迟与速度结论。'
      : `任务已取消，取消前记录到 ${summary.total} 条正式请求，${summary.success} 条成功${
        summary.failed > 0 ? `，${summary.failed} 条失败` : ''
      }。`
    return {
      title: '测量已取消',
      summary: copy,
      tone: 'warning',
      icon: CircleSlash2Icon,
    }
  }

  if (summary.failed > 0) {
    const copy = summary.success === 0
      ? `已记录 ${summary.total} 条正式请求，均未成功。`
      : `已记录 ${summary.total} 条正式请求，其中 ${summary.failed} 条失败，失败率 ${formatPercent(summary.errorRate)}。`
    return {
      title: summary.success === 0 ? '未获得有效样本' : '发现失败请求',
      summary: `${copy}错误类型见下方错误分布，失败请求不参与延迟与速度损失测算。`,
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }

  if (status === 'failed') {
    return {
      title: '测量已中断',
      summary: detail.errorMessage ?? '任务在完成前中断，未形成完整测量结果。',
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }

  const instrumentReasons = summary.attribution.validityReasons.filter((reason) => (
    reason.code.startsWith('INSTRUMENT_')
    || reason.code.startsWith('OBSERVATION_')
  ))
  if (instrumentReasons.some((reason) => reason.severity === 'error')) {
    return {
      title: '测量环境异常，当前结论不可信',
      summary: instrumentReasons
        .map((reason) => reason.message)
        .join('；'),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }
  if (instrumentReasons.length > 0) {
    return {
      title: '测量环境已降级',
      summary: `${instrumentReasons.map((reason) => reason.message).join('；')}。结果仍保留，但可信度已降低。`,
      tone: 'warning',
      icon: TriangleAlertIcon,
    }
  }

  if (summary.total === 0) {
    return {
      title: '没有正式样本',
      summary: '正式请求阶段未写入样本，无法计算延迟损失与速度损失。',
      tone: 'warning',
      icon: Clock3Icon,
    }
  }

  const attributionReasons = summary.attribution.validityReasons
  if (summary.attribution.validity === 'invalid') {
    return {
      title: '测量已完成，部分损失结果不可用',
      summary: attributionReasons.length === 0
        ? '正式请求已经写入，但缺少完整的批前对照：同批需要同时具备经目标网关空任务探测与 MimicAI 自测探测。'
        : attributionReasons.map((reason) => reason.message).join('；'),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }
  if (summary.attribution.validity === 'degraded') {
    return {
      title: '测量已完成，结果精度下降',
      summary: attributionReasons.length === 0
        ? '部分样本未形成完整测算，已写入的样本仍会保留，展开完整测量数据可查看测量范围。'
        : `${attributionReasons.map((reason) => reason.message).join('；')}。已写入的样本仍会保留，展开完整测量数据可查看测量范围。`,
      tone: 'warning',
      icon: TriangleAlertIcon,
    }
  }

  return {
    title: '测量有效',
    summary: `已完成 ${summary.total} 条正式请求采样，同批批前对照完整，核心损失结果可用。`,
    tone: 'neutral',
    icon: ActivityIcon,
  }
}

function measurementValidityOf(detail: TestRunDetail): {
  readonly label: string
  readonly tone: Exclude<UiTone, 'info'>
} | null {
  if (isRunActive(detail.status)) return null
  switch (detail.summary.attribution.validity) {
    case 'valid':
      return { label: '损失可用', tone: 'success' }
    case 'degraded':
      return { label: '测量降级', tone: 'warning' }
    case 'invalid':
      return { label: '测量异常', tone: 'danger' }
  }
}

function displayMilliseconds(value: number | null): string {
  return value === null ? '—' : formatMs(value)
}

function displaySignedMilliseconds(value: number | null): string {
  return value === null ? '—' : formatSignedMilliseconds(value)
}

function displaySpeed(value: number | null, unit: string): string {
  return value === null ? '—' : formatSpeed(value, unit)
}

function displayCompactSpeed(value: number | null, unit: string): string {
  return value === null ? '—' : formatCompactSpeed(value, unit)
}

function displayPercent(value: number | null): string {
  return value === null ? '—' : formatPercent(value)
}

interface ReportConclusionProps {
  readonly detail: TestRunDetail
  readonly protocolTitle: string
}

function ReportConclusion(props: ReportConclusionProps) {
  const { detail } = props
  const outcome = outcomeFor(detail)
  const OutcomeIcon = outcome.icon
  const toneColor = TONE_COLOR[outcome.tone]
  const validity = measurementValidityOf(detail)
  const timeLabel = detail.finishedTime !== null
    ? `完成于 ${formatOptionalDateTime(detail.finishedTime)}`
    : detail.startedTime !== null
      ? `开始于 ${formatOptionalDateTime(detail.startedTime)}`
      : null

  return (
    <SurfaceCard
      title="测量结论"
      description="运行结果、测量有效性与结果边界"
      bodyClassName="p-4"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0" style={{ color: toneColor }} aria-hidden="true">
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

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-(--cf-line) pt-3 text-ui-xs">
        <StatusText tone={statusTone(detail.status)}>
          {runStatusLabel(detail.status)}
        </StatusText>
        {validity === null ? null : (
          <StatusText tone={validity.tone}>{validity.label}</StatusText>
        )}
        <GatewayReference
          name={detail.environment.gatewayName}
          fields={[
            { label: '网关标识', value: detail.environment.gatewayId, mono: true },
            { label: '网关地址', value: detail.environment.gatewayBaseUrl, mono: true },
          ]}
        />
        <ProtocolReference
          protocol={detail.environment.protocol}
          label={props.protocolTitle}
          fields={[
            {
              label: '请求路径',
              value: detail.experimentSpecification.resolvedPath,
              mono: true,
            },
            {
              label: '响应方式',
              value: detail.experimentSpecification.requestConfiguration.streaming
                ? 'SSE 流式'
                : 'JSON 非流式',
            },
          ]}
        />
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <GaugeIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {runTriggerLabel(detail.trigger)}
            {' · '}
            {detail.experimentSpecification.executionConfiguration.turbo
              ? `Turbo 阶梯，起始 ${detail.experimentSpecification.executionConfiguration.concurrency} 并发`
              : `${detail.experimentSpecification.executionConfiguration.concurrency} 并发 · ${detail.experimentSpecification.executionConfiguration.requestsPerStage} 次请求`}
          </span>
        </span>
        {timeLabel === null ? null : (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Clock3Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{timeLabel}</span>
          </span>
        )}
        <IdCell value={detail.id} />
      </div>
    </SurfaceCard>
  )
}

interface ReportMetricBandProps {
  readonly detail: TestRunDetail
}

function ReportMetricBand(props: ReportMetricBandProps) {
  const { summary } = props.detail
  const gatewayName = props.detail.environment.gatewayName
  const availability = summary.availability
  const availabilityRate = availabilityRateOf(availability)
  const availabilityLevel = availabilityLevelOf(availability)
  const availabilityTone = availabilityLevel === 'success'
    ? 'success'
    : availabilityLevel === 'warning'
      ? 'warning'
      : availabilityLevel === 'danger'
        ? 'danger'
        : 'neutral'
  const latency = summary.attribution.gatewayLatency
  const generation = summary.attribution.generationSpeedLoss
  const throughput = summary.attribution.throughputSpeedLoss

  return (
    <section aria-label="报告核心概览" className="min-w-0">
      <MetricBand
        items={[
          {
            key: 'availability',
            label: '目标网关可用性',
            value: availabilityRate === null ? '无数据' : formatPercent(availabilityRate),
            accent: availabilityColorOf(availabilityLevel),
            tone: availabilityTone,
            icon: ActivityIcon,
            details: [
              { label: '成功', value: formatNumber(availability.success, 0) },
              { label: '失败', value: formatNumber(availability.failed, 0) },
              { label: '目标网关请求', value: formatNumber(availability.total, 0) },
            ],
          },
          {
            key: 'latency',
            label: `${gatewayLossLabel(gatewayName)} · 均值`,
            value: displaySignedMilliseconds(latency.averageMilliseconds),
            accent: 'var(--chart-cat-2)',
            icon: TimerIcon,
            details: [
              { label: 'P50', value: displaySignedMilliseconds(latency.p50Milliseconds) },
              { label: 'P95', value: displaySignedMilliseconds(latency.p95Milliseconds) },
              { label: 'P99', value: displaySignedMilliseconds(latency.p99Milliseconds) },
            ],
          },
          {
            key: 'generation',
            label: '生成速度损失 · 均值',
            value: formatSignedRatio(generation.average),
            accent: 'var(--chart-cat-1)',
            icon: ZapIcon,
            details: [
              { label: 'P50', value: formatSignedRatio(generation.p50) },
              { label: 'P95', value: formatSignedRatio(generation.p95) },
              { label: 'P99', value: formatSignedRatio(generation.p99) },
            ],
          },
          {
            key: 'throughput',
            label: '吞吐速度损失 · 均值',
            value: formatSignedRatio(throughput.average),
            accent: 'var(--chart-cat-5)',
            icon: GaugeIcon,
            details: [
              { label: 'P50', value: formatSignedRatio(throughput.p50) },
              { label: 'P95', value: formatSignedRatio(throughput.p95) },
              { label: 'P99', value: formatSignedRatio(throughput.p99) },
            ],
          },
        ]}
      />
    </section>
  )
}

interface ErrorDistributionPanelProps {
  readonly detail: TestRunDetail
  readonly failures: readonly FailureGroup[]
}

function ErrorDistributionPanel(props: ErrorDistributionPanelProps) {
  const maximum = Math.max(1, ...props.failures.map((item) => item.count))
  return (
    <SurfaceCard
      title="错误分布"
      description={`本次运行正式请求 ${props.detail.summary.total} 条：成功 ${props.detail.summary.success}，失败 ${props.detail.summary.failed}`}
      bodyClassName="px-4 py-2"
    >
      {props.failures.length === 0 ? (
        <div className="flex min-h-9 items-center justify-center rounded-(--radius-ui-md) bg-muted/40 px-4 text-ui-xs text-muted-foreground">
          本次运行没有失败请求
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {props.failures.map((item) => (
            <li
              key={item.code}
              className="grid gap-2 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(120px,0.8fr)_56px] sm:items-center sm:gap-4"
            >
              <code className="min-w-0 break-all font-mono text-ui-xs text-destructive">
                {item.code}
              </code>
              <Progress
                value={(item.count / maximum) * 100}
                className="h-1.5"
                aria-label={`${item.code} 占最高错误数的比例`}
              />
              <span className="text-right font-mono text-ui-xs text-muted-foreground">
                {item.count} 次
              </span>
            </li>
          ))}
        </ul>
      )}
    </SurfaceCard>
  )
}

interface TurboSectionProps {
  readonly turbo: NonNullable<RunSummary['turbo']>
  readonly labels: MeasurementLabels
}

function TurboSection(props: TurboSectionProps) {
  const { turbo, labels } = props

  return (
    <SurfaceCard
      title="Turbo 最大负载"
      description="逐级增加并发，连续两级吞吐 P50 下降、出现失败请求或达到并发上限时停止"
      bodyClassName="p-0"
    >
      <div className="p-4">
        <StatGroup columns={3}>
          <Stat
            label="最大稳定并发"
            value={turbo.maxStableConcurrency ?? '—'}
            hint="吞吐未下降且没有失败的最高并发级别"
          />
          <Stat
            label="峰值吞吐"
            value={displayCompactSpeed(turbo.peakThroughputSpeed, labels.speedUnit)}
            hint="稳定级别中的最高吞吐速度 P50"
            icon={ZapIcon}
          />
          <Stat
            label="停止原因"
            value={turboStopReasonLabel(turbo.stopReason)}
            hint={`共 ${turbo.stages.length} 个并发级别`}
          />
        </StatGroup>
      </div>

      <Table
        className="min-w-[620px] [&_td]:h-10 [&_td]:px-4 [&_td]:py-2 [&_td]:text-ui-xs [&_th]:h-9 [&_th]:bg-(--cf-surface-recessed) [&_th]:px-4 [&_th]:py-2 [&_th]:text-ui-2xs"
        containerClassName="border-t border-(--cf-line)"
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">并发</TableHead>
            <TableHead scope="col" className="text-right">失败率</TableHead>
            <TableHead scope="col" className="text-right">吞吐 P50</TableHead>
            <TableHead scope="col" className="text-right">请求吞吐</TableHead>
            <TableHead scope="col" className="text-right">阶段</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {turbo.stages.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                尚未产生并发阶段结果
              </TableCell>
            </TableRow>
          ) : turbo.stages.map((stage) => (
            <TableRow key={stage.concurrency} className="border-b border-(--cf-line) last:border-0">
              <TableCell className="font-mono font-medium tabular-nums text-foreground">
                {stage.concurrency}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {stage.total === 0 ? '—' : formatPercent(stage.failed / stage.total)}
                <span className="ml-1.5 text-ui-2xs text-muted-foreground">
                  {stage.failed}/{stage.total}
                </span>
              </TableCell>
              <TableCell
                className="text-right font-mono tabular-nums"
                title={`阶段平均 ${displaySpeed(stage.throughputSpeedAverage, labels.speedUnit)}`}
              >
                {displaySpeed(stage.throughputSpeedP50, labels.speedUnit)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {formatNumber(stage.requestsPerSecond, 2)} req/s
              </TableCell>
              <TableCell className="text-right">
                {!stage.complete ? (
                  <StatusText tone="info" size="xs">运行中</StatusText>
                ) : stage.failed > 0 ? (
                  <StatusText tone="danger" size="xs">含失败</StatusText>
                ) : (
                  <StatusText tone="neutral" size="xs">完成</StatusText>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </SurfaceCard>
  )
}

interface ReportAnalysisProps {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
  readonly failures: readonly FailureGroup[]
  readonly protocolTitle: string
  readonly requests: readonly ReportFormalRequest[]
}

function ReportAnalysis(props: ReportAnalysisProps) {
  const { detail, labels } = props

  return (
    <>
      <ReportConclusion detail={detail} protocolTitle={props.protocolTitle} />

      <ReportMetricBand detail={detail} />

      <ReportTrends
        availabilityBuckets={detail.availabilityBuckets}
        attribution={detail.summary.attribution}
        requests={props.requests}
        active={isRunActive(detail.status)}
        gatewayName={detail.environment.gatewayName}
      />

      {detail.summary.turbo === null ? null : (
        <TurboSection turbo={detail.summary.turbo} labels={labels} />
      )}

      <ErrorDistributionPanel detail={detail} failures={props.failures} />
    </>
  )
}

interface MetricRow {
  readonly label: string
  readonly value: ReactNode
  readonly title?: string
}

interface MetricGroupProps {
  readonly title: string
  readonly rows: readonly MetricRow[]
}

function MetricGroup(props: MetricGroupProps) {
  return (
    <section className="min-w-0">
      <h3 className="text-ui-xs font-semibold text-foreground">{props.title}</h3>
      <dl className="mt-2">
        {props.rows.map((row) => (
          <div
            key={row.label}
            className="flex items-baseline justify-between gap-3 border-b border-(--cf-line) py-1.5 last:border-0"
            title={row.title}
          >
            <dt className="min-w-0 text-ui-xs text-muted-foreground">{row.label}</dt>
            <dd className="shrink-0 font-mono text-ui-xs font-medium tabular-nums text-foreground">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

interface DetailedMetricsProps {
  readonly summary: RunSummary
  readonly labels: MeasurementLabels
  readonly gatewayName: string
}

function DetailedMetrics(props: DetailedMetricsProps) {
  const { summary, labels, gatewayName } = props
  const { attribution } = summary

  return (
    <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
      <MetricGroup
        title="核心损失分布"
        rows={[
          {
            label: `${gatewayLossLabel(gatewayName)}平均`,
            value: displaySignedMilliseconds(attribution.gatewayLatency.averageMilliseconds),
            title: `${gatewayEmptyLossLabel(gatewayName)} + ${gatewayPayloadLossLabel(gatewayName)}`,
          },
          { label: `${gatewayLossLabel(gatewayName)} P50`, value: displaySignedMilliseconds(attribution.gatewayLatency.p50Milliseconds) },
          { label: `${gatewayLossLabel(gatewayName)} P90`, value: displaySignedMilliseconds(attribution.gatewayLatency.p90Milliseconds) },
          { label: `${gatewayLossLabel(gatewayName)} P95`, value: displaySignedMilliseconds(attribution.gatewayLatency.p95Milliseconds) },
          { label: `${gatewayLossLabel(gatewayName)} P99`, value: displaySignedMilliseconds(attribution.gatewayLatency.p99Milliseconds) },
          {
            label: '生成速度损失平均',
            value: formatSignedRatio(attribution.generationSpeedLoss.average),
          },
          {
            label: '生成速度损失 P50',
            value: formatSignedRatio(attribution.generationSpeedLoss.p50),
          },
          {
            label: '生成速度损失 P95',
            value: formatSignedRatio(attribution.generationSpeedLoss.p95),
          },
          {
            label: '吞吐速度损失平均',
            value: formatSignedRatio(attribution.throughputSpeedLoss.average),
          },
          {
            label: '吞吐速度损失 P50',
            value: formatSignedRatio(attribution.throughputSpeedLoss.p50),
          },
          {
            label: '吞吐速度损失 P95',
            value: formatSignedRatio(attribution.throughputSpeedLoss.p95),
          },
        ]}
      />
      <MetricGroup
        title="原始测量与吞吐"
        rows={[
          { label: `${labels.latencyLabel}平均`, value: displayMilliseconds(summary.latencyAverageMilliseconds) },
          { label: `${labels.latencyLabel} P50`, value: displayMilliseconds(summary.latencyP50Milliseconds) },
          { label: `${labels.latencyLabel} P90`, value: displayMilliseconds(summary.latencyP90Milliseconds) },
          { label: `${labels.latencyLabel} P95`, value: displayMilliseconds(summary.latencyP95Milliseconds) },
          { label: `${labels.latencyLabel} P99`, value: displayMilliseconds(summary.latencyP99Milliseconds) },
          { label: '最大值', value: displayMilliseconds(summary.latencyMaxMilliseconds) },
          { label: '端到端 P50', value: displayMilliseconds(summary.totalDurationP50Milliseconds) },
          { label: '端到端 P95', value: displayMilliseconds(summary.totalDurationP95Milliseconds) },
          { label: '端到端 P99', value: displayMilliseconds(summary.totalDurationP99Milliseconds) },
          { label: '生成速度平均', value: displaySpeed(summary.generationSpeedAverage, labels.speedUnit) },
          { label: '生成速度 P50', value: displaySpeed(summary.generationSpeedP50, labels.speedUnit) },
          { label: '吞吐速度平均', value: displaySpeed(summary.throughputSpeedAverage, labels.speedUnit) },
          { label: '吞吐速度 P50', value: displaySpeed(summary.throughputSpeedP50, labels.speedUnit) },
          { label: '请求吞吐', value: `${formatNumber(summary.requestsPerSecond, 2)} req/s` },
        ]}
      />
      <MetricGroup
        title="模拟计划与测量依据"
        rows={[
          { label: '模拟基准延迟', value: displayMilliseconds(attribution.plan.latencyAverageMilliseconds) },
          {
            label: '模拟基准生成速度',
            value: displaySpeed(attribution.plan.generationSpeedAverage, labels.speedUnit),
          },
          {
            label: '模拟基准吞吐速度',
            value: displaySpeed(attribution.plan.throughputSpeedAverage, labels.speedUnit),
          },
          {
            label: 'MimicAI 自测基准均值',
            value: displayMilliseconds(attribution.mimicaiServiceLatency.averageMilliseconds),
            title: 'MimicAI 直接访问模拟上游的总耗时，作为同批延迟测算的扣除基线',
          },
          {
            label: `${gatewayEmptyLossLabel(gatewayName)}均值`,
            value: displaySignedMilliseconds(attribution.gatewayEmptyLatency.averageMilliseconds),
            title: '经目标网关空任务探测耗时 - MimicAI 自测基准耗时',
          },
          {
            label: `${gatewayPayloadLossLabel(gatewayName)}均值`,
            value: displaySignedMilliseconds(attribution.gatewayPayloadLatency.averageMilliseconds),
            title: '正式请求延迟 - 模拟基准延迟 - 经目标网关空任务探测耗时',
          },
          {
            label: '完整批前对照（正式请求）',
            value: `${attribution.comparisons.complete} / ${attribution.comparisons.total}`,
            title: '具备同批经目标网关空任务探测与 MimicAI 自测探测，并形成损失测算的正式请求数 / 正式请求总数',
          },
          {
            label: '经目标网关批前探测',
            value: `${attribution.probes.gatewaySuccessful} / ${attribution.probes.gatewayTotal}`,
            title: '参与正式请求损失测算的经目标网关空任务探测；按物理请求去重，同一批正式请求共享的一组探测只计一次，启动预检不计入',
          },
          {
            label: 'MimicAI 自测探测',
            value: `${attribution.probes.mimicaiSuccessful} / ${attribution.probes.mimicaiTotal}`,
            title: '参与正式请求损失测算的 MimicAI 自测探测；按物理请求去重，同一批正式请求共享的一组探测只计一次，启动预检不计入',
          },
          { label: '执行耗时', value: formatDuration(summary.durationMilliseconds) },
          { label: labels.inputLabel, value: formatNumber(summary.inputUnits, 0) },
          { label: labels.outputLabel, value: formatNumber(summary.outputUnits, 0) },
          { label: labels.totalLabel, value: formatNumber(summary.totalUnits, 0) },
          { label: '失败请求', value: `${summary.failed} / ${summary.total}` },
          { label: '失败率', value: displayPercent(summary.total === 0 ? null : summary.errorRate) },
        ]}
      />
    </div>
  )
}

interface ConfigItemProps {
  readonly label: string
  readonly children: ReactNode
  readonly mono?: boolean
}

function ConfigItem(props: ConfigItemProps) {
  return (
    <div className="min-w-0">
      <dt className="text-ui-2xs text-muted-foreground">{props.label}</dt>
      <dd
        className={`mt-0.5 break-words text-ui-xs text-foreground ${
          props.mono === true ? 'font-mono' : ''
        }`}
      >
        {props.children}
      </dd>
    </div>
  )
}

interface RunConfigurationProps {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
  readonly protocolTitle: string
}

function RunConfiguration(props: RunConfigurationProps) {
  const { environment, experimentSpecification: specification } = props.detail
  const { executionConfiguration: execution, measurementConfiguration: measurement } = specification
  const { requestConfiguration: request } = specification

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
        <ConfigItem label="被测网关">{environment.gatewayName}</ConfigItem>
        <ConfigItem label="网关地址" mono>{environment.gatewayBaseUrl}</ConfigItem>
        <ConfigItem label="协议">{props.protocolTitle}</ConfigItem>
        <ConfigItem label="请求路径" mono>{specification.resolvedPath}</ConfigItem>
        <ConfigItem label="响应方式">
          {request.streaming ? 'SSE 流式' : 'JSON 非流式'}
        </ConfigItem>
        <ConfigItem label="超时时间">
          {formatMs(execution.timeoutMilliseconds)}
        </ConfigItem>
        <ConfigItem label="数据集" mono>
          {specification.datasetRevision?.datasetName ?? environment.datasetName ?? '使用默认数据'}
        </ConfigItem>
        <ConfigItem label="时延预设" mono>
          {measurement.timingPresetName ?? '无'}
        </ConfigItem>
        <ConfigItem label="并发策略">
          {execution.turbo
            ? `Turbo 阶梯，起始 ${execution.concurrency}`
            : `${execution.concurrency} 并发`}
        </ConfigItem>
        <ConfigItem label={execution.turbo ? '每级请求数' : '请求总数'}>
          {execution.requestsPerStage}
        </ConfigItem>
        <ConfigItem label="启动预检组">{measurement.startupComparisonGroupCount}</ConfigItem>
        <ConfigItem label="批前双探测">经目标网关空任务 + MimicAI 自测探测</ConfigItem>
        <ConfigItem label="模拟基准延迟">
          {formatMs(measurement.expectedLatencyMilliseconds)}
          {' ± '}
          {formatMs(measurement.expectedLatencyJitter)}
        </ConfigItem>
        <ConfigItem label="模拟基准生成速度">
          {formatSpeed(measurement.expectedGenerationSpeed, props.labels.speedUnit)}
          {' '}±{' '}
          {formatSpeed(measurement.expectedGenerationSpeedJitter, props.labels.speedUnit)}
        </ConfigItem>
      </dl>
      {request.prompt === null ? null : (
        <div className="min-w-0">
          <p className="text-ui-2xs text-muted-foreground">提示词覆盖</p>
          <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-(--radius-ui-sm) bg-muted p-3 font-mono text-ui-xs leading-5 text-foreground">
            {request.prompt}
          </pre>
        </div>
      )}
    </div>
  )
}

interface CollapsibleSurfaceProps {
  readonly title: string
  readonly description: string
  readonly children: ReactNode
}

function CollapsibleSurface(props: CollapsibleSurfaceProps) {
  const [open, setOpen] = useState(false)
  const contentId = useId()

  return (
    <SurfaceCardShell>
      <SurfaceCardHeader contentInset={open}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
          className="flex h-full w-full min-w-0 cursor-pointer items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="shrink-0 text-ui-sm font-medium text-muted-foreground">
            {props.title}
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground sm:block">
            {props.description}
          </span>
          <ChevronRightIcon
            className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${
              open ? 'rotate-90' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      </SurfaceCardHeader>
      <SurfaceCardBody id={contentId} contentInset hidden={!open}>
        {props.children}
      </SurfaceCardBody>
    </SurfaceCardShell>
  )
}

interface SupplementalDataProps {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
  readonly protocolTitle: string
}

interface InstrumentHealthDisplay {
  readonly sampleCount: number
  readonly validity: 'valid' | 'degraded' | 'invalid'
}

interface InstrumentHealthPanelProps {
  readonly units: TestRunDetail['summary']['attribution']['units']
}

function instrumentHealthLabel(input: InstrumentHealthDisplay): string {
  if (input.sampleCount === 0) return '未采样'
  if (input.validity === 'valid') return '正常'
  if (input.validity === 'degraded') return '降级'
  return '失效'
}

function instrumentHealthTone(input: InstrumentHealthDisplay): 'neutral' | 'danger' | 'warning' {
  if (input.sampleCount === 0) return 'neutral'
  if (input.validity === 'invalid') return 'danger'
  if (input.validity === 'degraded') return 'warning'
  return 'neutral'
}

function InstrumentHealthPanel(props: InstrumentHealthPanelProps) {
  if (props.units.length === 0) {
    return (
      <p className="text-ui-xs text-muted-foreground">
        当前运行没有可匹配到实验单元的仪器健康样本。
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <Table
        className="min-w-[820px] [&_td]:h-10 [&_td]:px-4 [&_td]:py-2 [&_td]:text-ui-xs [&_th]:h-9 [&_th]:bg-(--cf-surface-recessed) [&_th]:px-4 [&_th]:py-2 [&_th]:text-ui-2xs"
        containerClassName="overflow-x-auto rounded-(--radius-ui-sm) border border-(--cf-line)"
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">实验单元</TableHead>
            <TableHead scope="col">状态</TableHead>
            <TableHead scope="col" className="text-right">样本</TableHead>
            <TableHead scope="col" className="text-right">事件循环 P95</TableHead>
            <TableHead scope="col" className="text-right">定时漂移</TableHead>
            <TableHead scope="col" className="text-right">观测队列</TableHead>
            <TableHead scope="col" className="text-right">写入耗时</TableHead>
            <TableHead scope="col" className="text-right">CPU / 内存</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.units.map((unit) => {
            const health = unit.instrumentHealth
            const metrics = health.metrics
            const dropped = Math.max(
              metrics.queueOverflowCount,
              metrics.queueDroppedCount,
              metrics.instrumentBufferDroppedCount,
            )
            const unitLabel = unit.context === null
              ? unit.key
              : `${unit.context.stage}${unit.context.concurrency === null ? '' : ` · ${unit.context.concurrency} 并发`}`
            return (
              <TableRow key={unit.key} className="border-b border-(--cf-line) last:border-0">
                <TableCell className="max-w-64">
                  <span className="block truncate font-medium text-foreground" title={unitLabel}>
                    {unitLabel}
                  </span>
                </TableCell>
                <TableCell>
                  <StatusText
                    tone={instrumentHealthTone(health)}
                    size="xs"
                  >
                    {instrumentHealthLabel(health)}
                  </StatusText>
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {health.sampleCount}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {displayMilliseconds(metrics.eventLoopDelayMilliseconds)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {displayMilliseconds(metrics.timerDriftMilliseconds)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {metrics.queueDepth === null
                    ? '—'
                    : metrics.queueCapacity === null
                      ? metrics.queueDepth
                      : `${metrics.queueDepth}/${metrics.queueCapacity}`}
                  {dropped > 0 ? (
                    <span className="ml-1 text-destructive">溢出 {dropped}</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {displayMilliseconds(metrics.writeLatencyMilliseconds)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {metrics.cpuPercent === null ? '—' : `${formatNumber(metrics.cpuPercent, 0)}%`}
                  {' / '}
                  {metrics.memoryUsedRatio === null ? '—' : formatPercent(metrics.memoryUsedRatio)}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <p className="text-ui-2xs leading-5 text-muted-foreground">
        健康策略 {props.units[0]?.instrumentHealth.policyVersion ?? '—'}。仪器样本按实验上下文或时间窗口匹配；队列溢出、事件循环阻塞或调度漂移会使结果降级或失效。
      </p>
    </div>
  )
}

function SupplementalData(props: SupplementalDataProps) {
  const instrumentUnits = props.detail.summary.attribution.units
  return (
    <>
      <CollapsibleSurface
        title="完整测量数据"
        description="核心损失分布、原始测量、模拟计划与批前对照"
      >
        <DetailedMetrics
          summary={props.detail.summary}
          labels={props.labels}
          gatewayName={props.detail.environment.gatewayName}
        />
      </CollapsibleSurface>
      <CollapsibleSurface
        title="任务配置"
        description="本次运行使用的网关、协议、请求参数与负载目标"
      >
        <RunConfiguration
          detail={props.detail}
          labels={props.labels}
          protocolTitle={props.protocolTitle}
        />
      </CollapsibleSurface>
      <CollapsibleSurface
        title="测量仪器健康"
        description="事件循环、调度漂移、观测队列、落库耗时与资源压力证据"
      >
        <InstrumentHealthPanel units={instrumentUnits} />
      </CollapsibleSurface>
    </>
  )
}

export function ReportDetailPage(props: WebRouteComponentProps<'reports/:runId', DefaultSearch, TestRunDetail>) {
  const { data, params } = props
  const { runId } = params
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<TestRunDetail | null>(data)
  const [dataVersion, setDataVersion] = useState(0)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState<'markdown' | 'csv' | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)

  async function refresh(initial: boolean, minimumFeedbackMilliseconds = 0) {
    const current = ++requestId.current
    const startedMilliseconds = performance.now()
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
      setDataVersion((version) => version + 1)
      setError(null)
    } catch (cause) {
      if (current === requestId.current) setError(cause)
    } finally {
      if (current === requestId.current) {
        if (minimumFeedbackMilliseconds > 0) {
          const remaining = minimumFeedbackMilliseconds - (performance.now() - startedMilliseconds)
          if (remaining > 0) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, remaining)
            })
          }
        }
        if (current === requestId.current) {
          setLoading(false)
          setRefreshing(false)
        }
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
            setDataVersion((version) => version + 1)
            setError(null)
            if (isRunActive(next.status)) schedule()
          })
          .catch((cause: unknown) => {
            if (disposed) return
            setError(cause)
            schedule()
          })
      }, POLL_INTERVAL_MILLISECONDS)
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
      toaster.success(format === 'markdown' ? '已导出 Markdown 报告' : '已导出 CSV')
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const selectedProtocol = tasks.protocols.find((protocol) => (
    protocol.id === detail?.experimentSpecification.gatewayEndpoint.protocol
  ))
  const labels = measurementLabels(
    selectedProtocol,
    detail?.experimentSpecification.requestConfiguration.streaming ?? true,
  )
  const protocolTitle = selectedProtocol?.title
    ?? (detail === null
      ? '—'
      : detail.experimentSpecification.gatewayEndpoint.protocol)
  const formalRequests = useReportFormalRequests({
    enabled: detail !== null,
    formalTotal: detail?.summary.total ?? 0,
    preview: detail?.requests ?? [],
    refreshVersion: dataVersion,
    runId,
  })
  const failures = detail === null ? [] : formalFailureGroups(formalRequests)

  return (
    <ManageContent
      title={detail?.taskName ?? '测试报告'}
      description={detail === null
        ? '读取运行状态、测量结果、请求记录与实时聚合指标。'
        : `${runTriggerLabel(detail.trigger)} · ${detail.requestCount} 条请求记录 · ${detail.formalRequestCount} 条正式请求`}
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
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportReport('markdown') }}
                >
                  <FileTextIcon />
                  Markdown
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={exporting !== null}
                  onSelect={() => { void exportReport('csv') }}
                >
                  <FileSpreadsheetIcon />
                  CSV
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <RefreshButton
            label="刷新"
            loading={refreshing}
            onClick={() => { void refresh(false, MIN_REFRESH_FEEDBACK_MILLISECONDS) }}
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
        <LoadingState
          title="正在加载报告"
          description="读取运行状态、逐请求记录和实时聚合指标。"
        />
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
        <>
          {error === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>
                状态刷新失败：{getErrorMessage(error)}。页面会继续自动重试。
              </AlertDescription>
            </Alert>
          )}

          <ReportAnalysis
            detail={detail}
            labels={labels}
            failures={failures}
            protocolTitle={protocolTitle}
            requests={formalRequests}
          />

          <ReportRequestTable
            key={runId}
            runId={runId}
            refreshVersion={dataVersion}
            labels={labels}
            protocolTitle={protocolTitle}
            protocolIconKey={selectedProtocol?.iconKey}
            gatewayName={detail.environment.gatewayName}
            showConcurrency={detail.summary.turbo !== null}
            concurrencyOptions={[...new Set(
              detail.summary.turbo?.stages.map((stage) => stage.concurrency) ?? [],
            )].sort((left, right) => left - right)}
          />

          <SupplementalData
            detail={detail}
            labels={labels}
            protocolTitle={protocolTitle}
          />
        </>
      )}
    </ManageContent>
  )
}
