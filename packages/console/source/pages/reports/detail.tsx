import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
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
  TimerIcon,
  TriangleAlertIcon,
  ZapIcon,
} from 'lucide-react'

import {
  useCore,
  useServiceState,
  type DefaultSearch,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  CollapsibleSurface,
  DescriptionList,
  IdCell,
  LoadingState,
  MetricBand,
  Stat,
  StatGroup,
  StatusText,
  SurfaceCard,
  type DescriptionListItem,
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
import {
  MetricTooltip,
  type MetricTooltipDirection,
} from '@root/base/metric-tooltip'
import { validityReasonHeadline } from '@root/base/evidence-table/validity-reason-copy'
import {
  GatewayReference,
  ProtocolReference,
} from '@root/base/reference'
import {
  formatCompactSpeed,
  formatOptionalDateTime,
  formatSpeed,
  isExecutionActive,
  executionTriggerLabel,
} from '@root/format'
import {
  failureRateExplanation,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayDurationLossDirection,
  gatewayDurationLossLabel,
  gatewayDurationLossExplanation,
  gatewayEmptyLossDirection,
  gatewayEmptyLossLabel,
  gatewayLatencyLossDirection,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  gatewayPayloadLossDirection,
  gatewayPayloadLossLabel,
  generationSpeedLossDirection,
  generationSpeedLossExplanation,
  measurementLabels,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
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

import type { TestExecutionSummary, TestExecutionDetail } from '@root/services/mimicai'
import { joinSentences, translate, useLocaleNavigate } from '@root/locale'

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
      ?? (request.statusCode === null ? translate("未知错误") : `HTTP ${request.statusCode}`)
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((left, right) => right.count - left.count)
}

function outcomeFor(detail: TestExecutionDetail): ReportOutcome {
  const { summary } = detail
  const status = detail.status.toLowerCase()

  if (isExecutionActive(detail.status)) {
    let copy = translate("正在准备测试请求，结果会自动更新。")
    if (detail.requestCount > 0 && summary.total === 0) {
      copy = translate("正在准备第一批测试请求。")
    } else if (summary.total > 0) {
      copy = summary.failed > 0
        ? translate("已收到 {value0} 条测试请求：成功 {value1}，失败 {value2}。页面会自动更新。", {
            value0: summary.total,
            value1: summary.success,
            value2: summary.failed,
          })
        : translate("已收到 {value0} 条测试请求，全部成功。页面会自动更新。", {
            value0: summary.total,
          })
    }
    return {
      title: status === 'pending' ? translate("等待开始") : translate("正在测量"),
      summary: copy,
      tone: 'info',
      icon: status === 'pending' ? Clock3Icon : ActivityIcon,
    }
  }

  if (status === 'cancelled') {
    const copy = summary.total === 0
      ? translate("任务在发送测试请求前已取消。")
      : summary.failed > 0
        ? translate("任务已取消，取消前记录了 {value0} 条测试请求：成功 {value1}，失败 {value2}。", {
            value0: summary.total,
            value1: summary.success,
            value2: summary.failed,
          })
        : translate("任务已取消，取消前记录了 {value0} 条测试请求且全部成功。", {
            value0: summary.total,
          })
    return {
      title: translate("测量已取消"),
      summary: copy,
      tone: 'warning',
      icon: CircleSlash2Icon,
    }
  }

  if (summary.failed > 0) {
    const copy = summary.success === 0
      ? translate("已记录 {value0} 条测试请求，均未成功。", { value0: (summary.total) })
      : translate("已记录 {value0} 条测试请求，其中 {value1} 条失败（{value2}）。", { value0: (summary.total), value1: (summary.failed), value2: (formatPercent(summary.errorRate)) })
    return {
      title: summary.success === 0 ? translate("未获得有效样本") : translate("发现失败请求"),
      summary: joinSentences([copy, translate("失败请求不参与损失计算")]),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }

  if (status === 'failed') {
    return {
      title: translate("测量已中断"),
      summary: detail.errorMessage ?? translate("任务在完成前中断，未形成完整测量结果。"),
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
      title: translate("MimicAI 运行异常，当前结果不可用"),
      summary: joinSentences(instrumentReasons.map(validityReasonHeadline)),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }
  if (instrumentReasons.length > 0) {
    return {
      title: translate("MimicAI 运行有波动"),
      summary: translate("{value0}。结果仍可参考，但精度下降。", { value0: joinSentences(instrumentReasons.map(validityReasonHeadline)) }),
      tone: 'warning',
      icon: TriangleAlertIcon,
    }
  }

  if (summary.total === 0) {
    return {
      title: translate("没有测试请求"),
      summary: translate("没有收到测试请求，无法计算损失。"),
      tone: 'warning',
      icon: Clock3Icon,
    }
  }

  const attributionReasons = summary.attribution.validityReasons
  if (summary.attribution.validity === 'invalid') {
    return {
      title: translate("部分损失结果不可用"),
      summary: attributionReasons.length === 0
        ? translate("部分测试请求缺少同批探测，无法计算损失。")
        : joinSentences(attributionReasons.map(validityReasonHeadline)),
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }
  if (summary.attribution.validity === 'degraded') {
    return {
      title: translate("结果可用，但精度下降"),
      summary: attributionReasons.length === 0
        ? translate("部分测试请求缺少同批探测，系统只计算完整样本。")
        : translate("{value0}。系统只计算完整样本。", { value0: joinSentences(attributionReasons.map(validityReasonHeadline)) }),
      tone: 'warning',
      icon: TriangleAlertIcon,
    }
  }

  return {
    title: translate("结果可用"),
    summary: translate("已完成 {value0} 条测试请求，结果可用。", { value0: (summary.total) }),
    tone: 'neutral',
    icon: ActivityIcon,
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

interface ReportConclusionProps {
  readonly detail: TestExecutionDetail
  readonly protocolTitle: string
}

function reportOutcomeNeedsAttention(detail: TestExecutionDetail): boolean {
  const status = detail.status.toLowerCase()
  return isExecutionActive(detail.status)
    || status === 'cancelled'
    || status === 'failed'
    || detail.summary.failed > 0
    || detail.summary.total === 0
    || detail.summary.attribution.validity !== 'valid'
    || detail.summary.attribution.validityReasons.length > 0
}

function ReportConclusion(props: ReportConclusionProps) {
  const { detail } = props
  const outcome = outcomeFor(detail)
  const OutcomeIcon = outcome.icon
  const toneColor = TONE_COLOR[outcome.tone]
  const showOutcome = reportOutcomeNeedsAttention(detail)
  const execution = detail.testSpecification.executionConfiguration
  const timeField = detail.finishedTime !== null
    ? { label: translate("完成时间"), value: formatOptionalDateTime(detail.finishedTime) }
    : detail.startedTime !== null
      ? { label: translate("开始时间"), value: formatOptionalDateTime(detail.startedTime) }
      : { label: translate("运行时间"), value: '—' }
  const items: readonly DescriptionListItem[] = [
    {
      key: 'gateway',
      label: translate("被测网关"),
      value: (
        <GatewayReference
          name={detail.environment.gatewayName}
          fields={[
            { label: translate("网关标识"), value: detail.environment.gatewayId, mono: true },
            { label: translate("网关地址"), value: detail.environment.gatewayBaseUrl, mono: true },
          ]}
        />
      ),
    },
    {
      key: 'protocol',
      label: translate("协议"),
      value: (
        <ProtocolReference
          protocol={detail.environment.requestProtocol}
          label={props.protocolTitle}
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
      key: 'request-dataset',
      label: translate("请求数据集"),
      value: detail.testSpecification.requestDatasetRevision?.datasetName
        ?? translate("使用协议默认请求"),
    },
    {
      key: 'response-source',
      label: translate("响应来源"),
      value: detail.testSpecification.responseSource === 'generated'
        ? translate("自动生成")
        : translate("指定响应样本 · {value0} · {value1}", {
            value0: detail.testSpecification.responseSample === null
              ? '-'
              : `${detail.testSpecification.responseSample.datasetName} #${detail.testSpecification.responseSample.sequence}`,
            value1: detail.testSpecification.responseSample?.protocol ?? '-',
          }),
    },
    {
      key: 'trigger',
      label: translate("触发方式"),
      value: executionTriggerLabel(detail.trigger),
    },
    {
      key: 'load',
      label: translate("负载"),
      value: execution.turbo
        ? translate("Turbo 阶梯，起始 {value0} 并发", { value0: (execution.concurrency) })
        : translate("{value0} 并发 · {value1} 次请求", { value0: (execution.concurrency), value1: (execution.requestsPerStage) }),
    },
    {
      key: 'time',
      label: timeField.label,
      value: timeField.value,
    },
    {
      key: 'run-id',
      label: translate("运行 ID"),
      value: <IdCell value={detail.id} />,
    },
  ]

  return (
    <SurfaceCard
      title={translate("测试概览")}
      bodyClassName="p-4"
    >
      {showOutcome ? (
        <div className="mb-4 flex min-w-0 items-start gap-3">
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

interface ReportMetricBandProps {
  readonly detail: TestExecutionDetail
}

function ReportMetricBand(props: ReportMetricBandProps) {
  const { summary } = props.detail
  const gatewayName = props.detail.environment.gatewayName
  const latency = summary.attribution.gatewayLatency
  const duration = summary.attribution.gatewayDuration
  const generation = summary.attribution.generationSpeedLoss
  const throughput = summary.attribution.throughputSpeedLoss

  return (
    <section aria-label={translate("报告核心概览")} className="min-w-0">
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
            value: displaySignedMilliseconds(duration.averageMilliseconds),
            accent: 'var(--chart-cat-5)',
            icon: Clock3Icon,
            details: [
              { label: 'P50', value: displaySignedMilliseconds(duration.p50Milliseconds) },
              { label: 'P95', value: displaySignedMilliseconds(duration.p95Milliseconds) },
              { label: 'P99', value: displaySignedMilliseconds(duration.p99Milliseconds) },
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
  readonly detail: TestExecutionDetail
  readonly failures: readonly FailureGroup[]
}

function ErrorDistributionPanel(props: ErrorDistributionPanelProps) {
  const maximum = Math.max(1, ...props.failures.map((item) => item.count))
  return (
    <SurfaceCard
      title={translate("错误分布")}
      description={translate("测试请求 {value0} 条：成功 {value1}，失败 {value2}", { value0: (props.detail.summary.total), value1: (props.detail.summary.success), value2: (props.detail.summary.failed) })}
      bodyClassName="px-4 py-2"
    >
      {props.failures.length === 0 ? (
        <div className="flex min-h-9 items-center justify-center rounded-(--radius-ui-md) bg-muted/40 px-4 text-ui-xs text-muted-foreground">
          {' '}{translate("本次运行没有失败请求")}{' '}</div>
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

interface TurboSectionProps {
  readonly turbo: NonNullable<TestExecutionSummary['turbo']>
  readonly labels: MeasurementLabels
}

function TurboSection(props: TurboSectionProps) {
  const { turbo, labels } = props

  return (
    <SurfaceCard
      title={translate("Turbo 最大负载")}
      description={translate("逐级加压，直到吞吐下降、出现失败或达到并发上限")}
      bodyClassName="p-0"
    >
      <div className="p-4">
        <StatGroup columns={3}>
          <Stat
            label={translate("最大稳定并发")}
            value={turbo.maxStableConcurrency ?? '—'}
            hint={translate("无失败且吞吐未下降的最高并发")}
          />
          <Stat
            label={translate("峰值吞吐")}
            value={displayCompactSpeed(turbo.peakThroughputSpeed, labels.speedUnit)}
            hint={translate("各并发级别中的最高吞吐")}
            icon={ZapIcon}
          />
          <Stat
            label={translate("停止原因")}
            value={turboStopReasonLabel(turbo.stopReason)}
            hint={translate("共 {value0} 个并发级别", { value0: (turbo.stages.length) })}
          />
        </StatGroup>
      </div>

      <Table
        className="min-w-[620px] [&_td]:h-10 [&_td]:px-4 [&_td]:py-2 [&_td]:text-ui-xs [&_th]:h-9 [&_th]:bg-(--cf-surface-recessed) [&_th]:px-4 [&_th]:py-2 [&_th]:text-ui-2xs"
        containerClassName="border-t border-(--cf-line)"
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{translate("并发")}</TableHead>
            <TableHead scope="col" className="text-right">
              <MetricTooltip
                title={translate("失败率")}
                description={failureRateExplanation()}
                color="var(--destructive)"
              >
                <span
                  tabIndex={0}
                  className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {translate("失败率")}
                </span>
              </MetricTooltip>
            </TableHead>
            <TableHead scope="col" className="text-right">{translate("吞吐 P50")}</TableHead>
            <TableHead scope="col" className="text-right">{translate("请求吞吐")}</TableHead>
            <TableHead scope="col" className="text-right">{translate("阶段")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {turbo.stages.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                {' '}{translate("尚未产生并发阶段结果")}{' '}</TableCell>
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
                title={translate("阶段平均 {value0}", { value0: (displaySpeed(stage.throughputSpeedAverage, labels.speedUnit)) })}
              >
                {displaySpeed(stage.throughputSpeedP50, labels.speedUnit)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {formatNumber(stage.requestsPerSecond, 2)} req/s
              </TableCell>
              <TableCell className="text-right">
                {!stage.complete ? (
                  <StatusText tone="info" size="xs">{translate("运行中")}</StatusText>
                ) : stage.failed > 0 ? (
                  <StatusText tone="danger" size="xs">{translate("含失败")}</StatusText>
                ) : (
                  <StatusText tone="neutral" size="xs">{translate("完成")}</StatusText>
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
  readonly detail: TestExecutionDetail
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
        active={isExecutionActive(detail.status)}
        gatewayName={detail.environment.gatewayName}
      />

      {detail.summary.turbo === null ? null : (
        <TurboSection turbo={detail.summary.turbo} labels={labels} />
      )}

      {props.failures.length === 0 ? null : (
        <ErrorDistributionPanel detail={detail} failures={props.failures} />
      )}
    </>
  )
}

interface MetricRow {
  readonly label: string
  readonly value: ReactNode
  readonly title?: string
  readonly direction?: MetricTooltipDirection
}

interface MetricGroupProps {
  readonly title: string
  readonly rows: readonly MetricRow[]
}

function MetricGroup(props: MetricGroupProps) {
  const items: readonly DescriptionListItem[] = props.rows.map((row) => ({
    key: row.label,
    label: row.title === undefined ? row.label : (
      <MetricTooltip
        title={row.label}
        description={row.title}
        direction={row.direction}
      >
        <span
          tabIndex={0}
          className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {row.label}
        </span>
      </MetricTooltip>
    ),
    value: row.value,
    mono: true,
  }))

  return (
    <section className="min-w-0">
      <h3 className="text-ui-xs font-semibold text-foreground">{props.title}</h3>
      <DescriptionList
        variant="label-strips"
        columns={1}
        items={items}
        itemClassName="grid-cols-[128px_minmax(0,1fr)]"
        className="mt-2"
      />
    </section>
  )
}

interface DetailedMetricsProps {
  readonly summary: TestExecutionSummary
  readonly labels: MeasurementLabels
  readonly gatewayName: string
}

function DetailedMetrics(props: DetailedMetricsProps) {
  const { summary, labels, gatewayName } = props
  const { attribution } = summary

  return (
    <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
      <MetricGroup
        title={translate("原始测量")}
        rows={[
          { label: translate("{value0}平均", { value0: (labels.latencyLabel) }), value: displayMilliseconds(summary.latencyAverageMilliseconds) },
          { label: `${labels.latencyLabel} P50`, value: displayMilliseconds(summary.latencyP50Milliseconds) },
          { label: `${labels.latencyLabel} P90`, value: displayMilliseconds(summary.latencyP90Milliseconds) },
          { label: `${labels.latencyLabel} P95`, value: displayMilliseconds(summary.latencyP95Milliseconds) },
          { label: `${labels.latencyLabel} P99`, value: displayMilliseconds(summary.latencyP99Milliseconds) },
          { label: translate("最大值"), value: displayMilliseconds(summary.latencyMaxMilliseconds) },
          { label: translate("端到端 P50"), value: displayMilliseconds(summary.totalDurationP50Milliseconds) },
          { label: translate("端到端 P95"), value: displayMilliseconds(summary.totalDurationP95Milliseconds) },
          { label: translate("端到端 P99"), value: displayMilliseconds(summary.totalDurationP99Milliseconds) },
          { label: translate("生成速度平均"), value: displaySpeed(summary.generationSpeedAverage, labels.speedUnit) },
          { label: translate("生成速度 P50"), value: displaySpeed(summary.generationSpeedP50, labels.speedUnit) },
          { label: translate("吞吐速度平均"), value: displaySpeed(summary.throughputSpeedAverage, labels.speedUnit) },
          { label: translate("吞吐速度 P50"), value: displaySpeed(summary.throughputSpeedP50, labels.speedUnit) },
          { label: translate("请求吞吐"), value: `${formatNumber(summary.requestsPerSecond, 2)} req/s` },
        ]}
      />
      <MetricGroup
        title={translate("模拟基准与探测")}
        rows={[
          { label: translate("模拟基准延迟"), value: displayMilliseconds(attribution.plan.latencyAverageMilliseconds) },
          {
            label: translate("模拟基准生成速度"),
            value: displaySpeed(attribution.plan.generationSpeedAverage, labels.speedUnit),
          },
          {
            label: translate("模拟基准吞吐速度"),
            value: displaySpeed(attribution.plan.throughputSpeedAverage, labels.speedUnit),
          },
          {
            label: translate("MimicAI 自测基准均值"),
            value: displayMilliseconds(attribution.mimicaiServiceLatency.averageMilliseconds),
            title: translate("MimicAI 直接访问模拟上游的耗时"),
          },
          {
            label: translate("{value0}均值", { value0: (gatewayEmptyLossLabel(gatewayName)) }),
            value: displaySignedMilliseconds(attribution.gatewayEmptyLatency.averageMilliseconds),
            title: translate("同批空请求经网关比 MimicAI 直连多出的耗时"),
            direction: gatewayEmptyLossDirection(),
          },
          {
            label: translate("{value0}均值", { value0: (gatewayPayloadLossLabel(gatewayName)) }),
            value: displaySignedMilliseconds(attribution.gatewayPayloadLatency.averageMilliseconds),
            title: translate("测试请求比同批空请求和模拟请求多出的延迟"),
            direction: gatewayPayloadLossDirection(),
          },
          {
            label: translate("同批探测完整率"),
            value: `${attribution.comparisons.complete} / ${attribution.comparisons.total}`,
            title: translate("同时完成两条同批探测的测试请求数 / 测试请求总数"),
          },
          {
            label: translate("目标网关同批探测"),
            value: `${attribution.probes.gatewaySuccessful} / ${attribution.probes.gatewayTotal}`,
            title: translate("参与损失计算；同一批只计一次，启动预检不计入"),
          },
          {
            label: translate("MimicAI 自测探测"),
            value: `${attribution.probes.mimicaiSuccessful} / ${attribution.probes.mimicaiTotal}`,
            title: translate("参与损失计算；同一批只计一次，启动预检不计入"),
          },
        ]}
      />
      <MetricGroup
        title={translate("运行统计")}
        rows={[
          { label: translate("执行耗时"), value: formatDuration(summary.durationMilliseconds) },
          { label: labels.inputLabel, value: formatNumber(summary.inputUnits, 0) },
          { label: labels.outputLabel, value: formatNumber(summary.outputUnits, 0) },
          { label: labels.totalLabel, value: formatNumber(summary.totalUnits, 0) },
        ]}
      />
    </div>
  )
}

interface SupplementalDataProps {
  readonly detail: TestExecutionDetail
  readonly labels: MeasurementLabels
}

function SupplementalData(props: SupplementalDataProps) {
  return (
    <CollapsibleSurface
      title={translate("测量明细")}
      description={translate("模拟基准、探测与运行统计")}
    >
      <DetailedMetrics
        summary={props.detail.summary}
        labels={props.labels}
        gatewayName={props.detail.environment.gatewayName}
      />
    </CollapsibleSurface>
  )
}

export function ReportDetailPage(props: WebRouteComponentProps<'reports/:executionId', DefaultSearch, TestExecutionDetail>) {
  const { data, params } = props
  const { executionId } = params
  const { toaster } = useCore()
  const navigate = useLocaleNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<TestExecutionDetail | null>(data)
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
      const next = await mimicaiService.getExecution(executionId)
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
  }, [data, mimicaiService, executionId])

  const active = detail !== null && isExecutionActive(detail.status)

  useEffect(() => {
    if (!active) return
    let disposed = false
    let timer: number | undefined

    const schedule = () => {
      timer = window.setTimeout(() => {
        void mimicaiService.getExecution(executionId)
          .then((next) => {
            if (disposed) return
            setDetail(next)
            setDataVersion((version) => version + 1)
            setError(null)
            if (isExecutionActive(next.status)) schedule()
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
  }, [active, mimicaiService, executionId])

  async function cancel() {
    if (detail === null) return
    setCancelling(true)
    try {
      const cancelled = await mimicaiService.cancelExecution(detail.id)
      toaster.success(cancelled ? translate("已取消测试运行") : translate("任务已结束，无需取消"))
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
      const file = await mimicaiService.exportExecution(executionId, format)
      downloadTextFile(file.filename, file.content, file.contentType)
      toaster.success(format === 'markdown' ? translate("已导出 Markdown 报告") : translate("已导出 CSV"))
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const selectedProtocol = tasks.protocols.find((protocol) => (
    protocol.id === detail?.testSpecification.gatewayEndpoint.protocol
  ))
  const labels = measurementLabels(
    selectedProtocol,
    true,
  )
  const protocolTitle = selectedProtocol?.title
    ?? (detail === null
      ? '—'
      : detail.testSpecification.gatewayEndpoint.protocol)
  const formalRequests = useReportFormalRequests({
    enabled: detail !== null,
    formalTotal: detail?.summary.total ?? 0,
    preview: detail?.requests ?? [],
    refreshVersion: dataVersion,
    executionId,
  })
  const failures = detail === null ? [] : formalFailureGroups(formalRequests)

  return (
    <ManageContent
      title={detail?.taskName ?? translate("测试报告")}
      description={detail === null
        ? translate("正在读取测试结果")
        : translate("{value0} · {value1} 条测试请求", { value0: (executionTriggerLabel(detail.trigger)), value1: (detail.formalRequestCount) })}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <ResponsiveActionButton
            type="button"
            variant="outline"
            icon={<ArrowLeftIcon />}
            label={translate("返回列表")}
            onClick={() => navigate({ to: '/reports' })}
          />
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
            label={translate("刷新")}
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
              loadingText={translate("正在取消…")}
              onClick={() => { void cancel() }}
            >
              {' '}{translate("取消运行")}{' '}</LoadingButton>
          ) : null}
        </div>
      )}
    >
      {loading && detail === null ? (
        <LoadingState
          title={translate("正在加载报告")}
          description={translate("正在读取测试结果与请求记录。")}
        />
      ) : error !== null && detail === null ? (
        <ErrorDetails
          error={error}
          title={translate("测试报告加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void refresh(true) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      ) : detail === null ? null : (
        <>
          {error === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>
                {' '}{translate("状态刷新失败：")}{getErrorMessage(error)}{translate("。页面会继续自动重试。")}{' '}</AlertDescription>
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
            key={executionId}
            executionId={executionId}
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
          />
        </>
      )}
    </ManageContent>
  )
}
