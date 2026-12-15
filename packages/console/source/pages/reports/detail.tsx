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
  CpuIcon,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  GatewayReference,
  ProtocolReference,
  protocolLabel,
} from '@root/base/reference'
import {
  formatOptionalDateTime,
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { measurementLabels, type MeasurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import { ReportRequestTable } from './widgets/report-request-table'
import { ReportTrends } from './widgets/report-trends'

import type { RunSample, RunSummary, TestRunDetail } from '@root/services/mimicai'

const POLL_INTERVAL_MS = 2_000
const MIN_REFRESH_FEEDBACK_MS = 400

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

function turboStopReasonLabel(reason: string | null): string {
  if (reason === 'request_failure') return '出现失败请求'
  if (reason === 'throughput_drop') return '吞吐速度下降'
  if (reason === 'concurrency_limit') return '达到并发上限'
  return '—'
}

function formalFailureGroups(requests: readonly RunSample[]): FailureGroup[] {
  const counts = new Map<string, number>()
  for (const request of requests) {
    if (request.phase !== 'test' || request.ok) continue
    const code = request.errorCode
      ?? (request.statusCode === null ? '未知错误' : `HTTP ${request.statusCode}`)
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((left, right) => right.count - left.count)
}

function failureSummary(groups: readonly FailureGroup[]): string {
  const parts = groups.slice(0, 2).map((item) => `${item.code} 出现 ${item.count} 次`)
  if (groups.length > 2) parts.push(`另有 ${groups.length - 2} 类错误`)
  return parts.join('，')
}

function outcomeFor(detail: TestRunDetail, failures: readonly FailureGroup[], labels: MeasurementLabels): ReportOutcome {
  const { summary } = detail
  const status = detail.status.toLowerCase()
  const failureText = failureSummary(failures)

  if (isRunActive(detail.status)) {
    let copy = '正在执行基础探测，首条结果写入后会自动更新。'
    if (detail.requestCount > 0 && summary.total === 0) {
      copy = '基础探测与预热已经开始，正在等待第一批正式请求。'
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
        summary.failed > 0 ? `，${summary.failed} 条失败${failureText === '' ? '' : `（${failureText}）`}` : ''
      }。`
    return {
      title: '测量已取消',
      summary: copy,
      tone: 'warning',
      icon: CircleSlash2Icon,
    }
  }

  if (summary.failed > 0) {
    const baselineNote = detail.baselineRequestCount > 0 && summary.baselineErrorRate !== null
      ? `基础探测 ${detail.baselineRequestCount} 条，失败率 ${formatPercent(summary.baselineErrorRate)}。`
      : ''
    const copy = summary.success === 0
      ? `已记录 ${summary.total} 条正式请求，均未成功：${failureText}。${baselineNote}`.trim()
      : `已记录 ${summary.total} 条正式请求，其中 ${summary.failed} 条失败，失败率 ${formatPercent(summary.errorRate)}。${failureText}。${baselineNote}`.trim()
    return {
      title: summary.success === 0 ? '未获得有效样本' : '发现失败请求',
      summary: copy,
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

  if (summary.baselineErrorRate !== null && summary.baselineErrorRate > 0) {
    return {
      title: '测量已完成，基础探测异常',
      summary: `正式请求全部成功，但基础探测失败率为 ${formatPercent(summary.baselineErrorRate)}，延迟扣除结果可能不准确。`,
      tone: 'warning',
      icon: TriangleAlertIcon,
    }
  }

  if (summary.total === 0) {
    return {
      title: '没有正式样本',
      summary: '正式请求阶段未写入样本，无法计算网关额外延迟与速度指标。',
      tone: 'warning',
      icon: Clock3Icon,
    }
  }

  const evidence = [
    summary.gatewayLatencyP50Ms === null
      ? null
      : `网关额外延迟 P50 ${formatMs(summary.gatewayLatencyP50Ms)}`,
    summary.generationSpeedAvg === null
      ? null
      : `生成速度 ${formatSpeed(summary.generationSpeedAvg, labels.speedUnit)}`,
    summary.throughputSpeedAvg === null
      ? null
      : `吞吐速度 ${formatSpeed(summary.throughputSpeedAvg, labels.speedUnit)}`,
  ].filter((item): item is string => item !== null)

  return {
    title: '网关性能测量已完成',
    summary: `已完成 ${summary.total} 条正式请求采样${
      evidence.length === 0 ? '' : `，${evidence.join('，')}`
    }。`,
    tone: 'neutral',
    icon: GaugeIcon,
  }
}

function displayMs(value: number | null): string {
  return value === null ? '—' : formatMs(value)
}

function displaySpeed(value: number | null, unit: string): string {
  return value === null ? '—' : formatSpeed(value, unit)
}

function displayPercent(value: number | null): string {
  return value === null ? '—' : formatPercent(value)
}

interface FailureCodeListProps {
  readonly groups: readonly FailureGroup[]
}

function FailureCodeList(props: FailureCodeListProps) {
  if (props.groups.length === 0) return null

  return (
    <ul
      aria-label="失败错误分组"
      className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1"
    >
      {props.groups.slice(0, 4).map((group) => (
        <li
          key={group.code}
          className="inline-flex min-w-0 max-w-64 items-baseline gap-1.5 text-ui-xs"
          title={`${group.code} · ${group.count} 次`}
        >
          <code className="min-w-0 truncate font-mono text-foreground">
            {group.code}
          </code>
          <span className="shrink-0 font-mono text-ui-2xs font-semibold text-destructive tabular-nums">
            {group.count}
          </span>
        </li>
      ))}
      {props.groups.length > 4 ? (
        <li className="text-ui-2xs text-muted-foreground">
          另有 {props.groups.length - 4} 类
        </li>
      ) : null}
    </ul>
  )
}

interface ReportHeroProps {
  readonly detail: TestRunDetail
  readonly failures: readonly FailureGroup[]
  readonly labels: MeasurementLabels
  readonly selectedProtocolTitle: string | null
}

function ReportHero(props: ReportHeroProps) {
  const { detail } = props
  const outcome = outcomeFor(detail, props.failures, props.labels)
  const OutcomeIcon = outcome.icon
  const toneColor = TONE_COLOR[outcome.tone]
  const timeLabel = detail.finishedTime !== null
    ? `完成于 ${formatOptionalDateTime(detail.finishedTime)}`
    : detail.startedTime !== null
      ? `开始于 ${formatOptionalDateTime(detail.startedTime)}`
      : null

  return (
    <SurfaceCard
      title="测试概览"
      description={`${runTriggerLabel(detail.trigger)}触发 · 网关性能测量`}
      actions={(
        <StatusText tone={statusTone(detail.status)}>
          {runStatusLabel(detail.status)}
        </StatusText>
      )}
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
          <FailureCodeList groups={props.failures} />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-(--cf-line) pt-3 text-ui-xs">
        <IdCell value={detail.id} />
        {timeLabel === null ? null : (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Clock3Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{timeLabel}</span>
          </span>
        )}
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <CpuIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">模型</span>
          <code className="max-w-52 truncate font-mono text-foreground" title={detail.config.model}>
            {detail.config.model}
          </code>
        </span>
        <ProtocolReference
          protocol={detail.config.protocol}
          label={props.selectedProtocolTitle ?? protocolLabel(detail.config.protocol)}
          fields={[
            { label: '模型', value: detail.config.model, mono: true },
            { label: '请求路径', value: detail.config.path, mono: true },
            {
              label: '响应方式',
              value: detail.config.streaming ? 'SSE 流式' : 'JSON 非流式',
            },
          ]}
        />
        <GatewayReference
          name={detail.gatewayName}
          fields={[
            { label: '网关标识', value: detail.config.gatewayId, mono: true },
            { label: '请求地址', value: detail.config.gatewayBaseUrl, mono: true },
          ]}
        />
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <GaugeIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {detail.config.turbo
              ? `Turbo 阶梯，起始 ${detail.config.concurrency} 并发`
              : `${detail.config.concurrency} 并发`}
          </span>
        </span>
      </div>
    </SurfaceCard>
  )
}

interface KeyReadingsProps {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
}

function KeyReadings(props: KeyReadingsProps) {
  const { summary } = props.detail
  const gatewayLatencyHint = [
    summary.gatewayLatencyAvgMs === null
      ? null
      : `平均 ${formatMs(summary.gatewayLatencyAvgMs)}`,
    summary.gatewayLatencyP95Ms === null
      ? null
      : `P95 ${formatMs(summary.gatewayLatencyP95Ms)}`,
  ].filter((item): item is string => item !== null).join(' · ')
  const generationSpeedHint = summary.generationSpeedAvg === null
    ? '当前没有可用的生成速度样本'
    : `P50 ${formatNumber(summary.generationSpeedP50, 1)} · 基准 ${displaySpeed(summary.expectedGenerationSpeed, props.labels.speedUnit)}`
  const throughputSpeedHint = summary.throughputSpeedAvg === null
    ? '当前没有可用的吞吐速度样本'
    : `P50 ${displaySpeed(summary.throughputSpeedP50, props.labels.speedUnit)}`

  return (
    <section aria-label="网关测量结论" className="min-w-0">
      <StatGroup columns={4}>
        <Stat
          icon={TimerIcon}
          label="网关额外延迟 P50"
          value={displayMs(summary.gatewayLatencyP50Ms)}
          hint={gatewayLatencyHint || '已扣除模拟耗时与基础探测'}
        />
        <Stat
          icon={ZapIcon}
          label="生成速度"
          value={displaySpeed(summary.generationSpeedAvg, props.labels.speedUnit)}
          hint={generationSpeedHint}
        />
        <Stat
          icon={ActivityIcon}
          label="吞吐速度"
          value={displaySpeed(summary.throughputSpeedAvg, props.labels.speedUnit)}
          hint={throughputSpeedHint}
        />
        <Stat
          icon={TriangleAlertIcon}
          label="失败请求"
          value={`${summary.failed} 条`}
          hint={summary.total === 0
            ? '暂无正式请求'
            : `失败率 ${formatPercent(summary.errorRate)} · 共 ${summary.total} 条`}
          tone={summary.failed > 0 ? 'warning' : 'default'}
        />
      </StatGroup>
    </section>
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
      description="逐级增加并发，直到吞吐下降、出现失败请求或达到并发上限"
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
            value={displaySpeed(turbo.peakThroughputSpeed, labels.speedUnit)}
            hint="稳定级别中的最高平均吞吐速度"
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
            <TableHead scope="col" className="text-right">吞吐速度</TableHead>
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
              <TableCell className="text-right font-mono tabular-nums">
                {displaySpeed(stage.throughputSpeedAvg, labels.speedUnit)}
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
  readonly selectedProtocolTitle: string | null
}

function ReportAnalysis(props: ReportAnalysisProps) {
  const { detail, labels } = props

  return (
    <>
      <ReportHero
        detail={detail}
        failures={props.failures}
        labels={labels}
        selectedProtocolTitle={props.selectedProtocolTitle}
      />

      <KeyReadings detail={detail} labels={labels} />

      <ReportTrends
        requests={detail.requests}
        labels={labels}
        active={isRunActive(detail.status)}
      />

      {detail.summary.turbo === null ? null : (
        <TurboSection turbo={detail.summary.turbo} labels={labels} />
      )}
    </>
  )
}

interface MetricRow {
  readonly label: string
  readonly value: ReactNode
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
}

function DetailedMetrics(props: DetailedMetricsProps) {
  const { summary, labels } = props

  return (
    <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
      <MetricGroup
        title="网关额外延迟"
        rows={[
          { label: '平均', value: displayMs(summary.gatewayLatencyAvgMs) },
          { label: 'P50', value: displayMs(summary.gatewayLatencyP50Ms) },
          { label: 'P95', value: displayMs(summary.gatewayLatencyP95Ms) },
          { label: '失败请求', value: summary.failed },
          {
            label: '失败率',
            value: displayPercent(summary.total === 0 ? null : summary.errorRate),
          },
        ]}
      />
      <MetricGroup
        title="生成与吞吐速度"
        rows={[
          {
            label: '生成速度平均',
            value: displaySpeed(summary.generationSpeedAvg, labels.speedUnit),
          },
          {
            label: '生成速度 P50',
            value: displaySpeed(summary.generationSpeedP50, labels.speedUnit),
          },
          {
            label: '模拟基准生成速度',
            value: displaySpeed(summary.expectedGenerationSpeed, labels.speedUnit),
          },
          {
            label: '吞吐速度平均',
            value: displaySpeed(summary.throughputSpeedAvg, labels.speedUnit),
          },
          {
            label: '吞吐速度 P50',
            value: displaySpeed(summary.throughputSpeedP50, labels.speedUnit),
          },
        ]}
      />
      <MetricGroup
        title="实测延迟与端到端耗时"
        rows={[
          { label: `${labels.latencyLabel}平均`, value: displayMs(summary.latencyAvgMs) },
          { label: `${labels.latencyLabel} P50`, value: displayMs(summary.latencyP50Ms) },
          { label: 'P90', value: displayMs(summary.latencyP90Ms) },
          { label: 'P95', value: displayMs(summary.latencyP95Ms) },
          { label: 'P99', value: displayMs(summary.latencyP99Ms) },
          { label: '最大值', value: displayMs(summary.latencyMaxMs) },
          { label: '端到端 P50', value: displayMs(summary.totalP50Ms) },
          { label: '端到端 P95', value: displayMs(summary.totalP95Ms) },
          { label: '端到端 P99', value: displayMs(summary.totalP99Ms) },
        ]}
      />
      <MetricGroup
        title="基础探测与执行"
        rows={[
          { label: '基础探测 P50', value: displayMs(summary.baselineP50Ms) },
          { label: '基础探测 P95', value: displayMs(summary.baselineP95Ms) },
          { label: '基础探测失败率', value: displayPercent(summary.baselineErrorRate) },
          { label: '执行耗时', value: formatDuration(summary.durationMs) },
          {
            label: '请求吞吐',
            value: `${formatNumber(summary.requestsPerSecond, 2)} req/s`,
          },
          { label: labels.inputLabel, value: formatNumber(summary.inputUnits, 0) },
          { label: labels.outputLabel, value: formatNumber(summary.outputUnits, 0) },
          { label: labels.totalLabel, value: formatNumber(summary.totalUnits, 0) },
          { label: '模拟基准延迟', value: displayMs(summary.expectedLatencyMs) },
          {
            label: '模拟基准生成速度',
            value: displaySpeed(summary.expectedGenerationSpeed, labels.speedUnit),
          },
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

interface RunConfigProps {
  readonly detail: TestRunDetail
  readonly labels: MeasurementLabels
  readonly protocolTitle: string
}

function RunConfig(props: RunConfigProps) {
  const config = props.detail.config

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
        <ConfigItem label="被测网关">{config.gatewayName}</ConfigItem>
        <ConfigItem label="网关地址" mono>{config.gatewayBaseUrl}</ConfigItem>
        <ConfigItem label="协议">{props.protocolTitle}</ConfigItem>
        <ConfigItem label="模型" mono>{config.model}</ConfigItem>
        <ConfigItem label="请求路径" mono>{config.path}</ConfigItem>
        <ConfigItem label="响应方式">
          {config.streaming ? 'SSE 流式' : 'JSON 非流式'}
        </ConfigItem>
        <ConfigItem label="超时时间">{formatMs(config.timeoutMs)}</ConfigItem>
        <ConfigItem label="数据集" mono>{config.cassetteName ?? '使用默认数据'}</ConfigItem>
        <ConfigItem label="时延预设" mono>{config.timingProfileName ?? '无'}</ConfigItem>
        <ConfigItem label="并发策略">
          {config.turbo ? `Turbo 阶梯，起始 ${config.concurrency}` : `${config.concurrency} 并发`}
        </ConfigItem>
        <ConfigItem label="每级请求数">{config.requestsPerStage}</ConfigItem>
        <ConfigItem label="预热请求">{config.warmupRequests}</ConfigItem>
        <ConfigItem label="基础探测">{config.baselineRequests}</ConfigItem>
        <ConfigItem label="模拟基准延迟">
          {formatMs(config.expectedLatencyMs)} ± {formatMs(config.expectedLatencyJitter)}
        </ConfigItem>
        <ConfigItem label="模拟基准生成速度">
          {formatSpeed(config.expectedGenerationSpeed, props.labels.speedUnit)}
          {' '}±{' '}
          {formatSpeed(config.expectedGenerationSpeedJitter, props.labels.speedUnit)}
        </ConfigItem>
      </dl>
      {config.prompt === null ? null : (
        <div className="min-w-0">
          <p className="text-ui-2xs text-muted-foreground">提示词覆盖</p>
          <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-(--radius-ui-sm) bg-muted p-3 font-mono text-ui-xs leading-5 text-foreground">
            {config.prompt}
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

function SupplementalData(props: SupplementalDataProps) {
  return (
    <>
      <CollapsibleSurface
        title="详细指标"
        description="网关额外延迟、生成速度、吞吐速度、实测分布、基础探测与执行信息"
      >
        <DetailedMetrics
          summary={props.detail.summary}
          labels={props.labels}
        />
      </CollapsibleSurface>
      <CollapsibleSurface
        title="任务配置"
        description="本次运行使用的网关、协议、请求参数与负载目标"
      >
        <RunConfig
          detail={props.detail}
          labels={props.labels}
          protocolTitle={props.protocolTitle}
        />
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
      toaster.success(format === 'markdown' ? '已导出 Markdown 报告' : '已导出 CSV')
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setExporting(null)
    }
  }

  const selectedProtocol = tasks.protocols.find((protocol) => (
    protocol.id === detail?.config.protocol
  ))
  const labels = measurementLabels(selectedProtocol, detail?.config.streaming ?? true)
  const protocolTitle = selectedProtocol?.title
    ?? (detail === null ? '—' : protocolLabel(detail.config.protocol))
  const failures = detail === null ? [] : formalFailureGroups(detail.requests)

  return (
    <ManageContent
      title={detail?.taskName ?? '测试报告'}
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

          {detail.errorMessage === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>{detail.errorMessage}</AlertDescription>
            </Alert>
          )}

          <ReportAnalysis
            detail={detail}
            labels={labels}
            failures={failures}
            selectedProtocolTitle={protocolTitle}
          />

          <ReportRequestTable
            requests={detail.requests}
            totalCount={detail.requestCount}
            loading={loading || refreshing}
            labels={labels}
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
