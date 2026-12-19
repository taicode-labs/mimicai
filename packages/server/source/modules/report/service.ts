import { UserError } from '@errors'
import type { ExecutionTrigger } from '@modules/execution'
import {
  experimentSpecificationViewInclude,
  experimentSpecificationViewOf,
} from '@modules/experiment'
import type {
  AttributedObservation,
  DurationDistribution,
  DurationEstimate,
  ObservationAttributionUnit,
  RatioDistribution,
} from '@modules/measurement'
import {
  AttributionConclusionSchema,
  storedGatewayAvailabilityOf,
  summarizeGatewayAvailability,
} from '@modules/measurement'
import type {
  ObservationDetailsRow,
  ObservationFactRow,
} from '@modules/observation'
import {
  loadRunObservationFacts,
  observationApiDetails,
  observationDetailsInclude,
  probePurposeOf,
  refreshRunAnalysis,
  refreshRunAnalysisFromFacts,
} from '@modules/observation'
import type { RunRequestPhase, RunSummaryMetrics } from '@modules/report/summary'
import {
  RunEnvironmentSchema,
  type RunStatus,
  RunTurboOutcomeSchema,
} from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import { getBuiltinProtocol } from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import {
  metricRowsByRun,
  refreshRunListProjection,
  type RunListProjectionData,
  summarizeRunMetrics,
} from './projection'
import type {
  QueryTestRunBody,
  QueryTestRunRequestBody,
  RunExportBody,
  RunRequestAttributionStatus,
  TestRunBase,
  TestRunDetail,
  TestRunListItem,
  TestRunRequestSortKey,
  TestRunRequestSummary,
  TestRunRequestView,
} from './schema'

export type ReportService = ReturnType<typeof createReportService>

const PREVIEW_LIMIT = 500
const BASELINE_PREVIEW_LIMIT = 200
const AVAILABILITY_BUCKET_TARGET_COUNT = 40
const PHASE_ORDER: Readonly<Record<RunRequestPhase, number>> = {
  probe: 0,
  formal: 1,
}

interface PhaseRow {
  phase: string
}

interface PhaseCounts {
  requestCount: number
  formalRequestCount: number
  probeRequestCount: number
}

function isTargetGatewayObservation(
  row: Pick<ObservationFactRow, 'phase' | 'probeEndpoint'>,
): boolean {
  return row.phase === 'Formal'
    || (row.phase === 'Probe' && row.probeEndpoint === 'TargetGateway')
}

function availabilityBucketsOf(
  rows: readonly ObservationFactRow[],
): TestRunDetail['availabilityBuckets'] {
  const targetRows = rows
    .filter(isTargetGatewayObservation)
    .sort((left, right) => (
      left.startedTime.getTime() - right.startedTime.getTime()
      || left.sequence - right.sequence
    ))
  if (targetRows.length === 0) return []

  const bucketSize = Math.max(
    1,
    Math.ceil(targetRows.length / AVAILABILITY_BUCKET_TARGET_COUNT),
  )
  const buckets: TestRunDetail['availabilityBuckets'] = []
  for (let offset = 0; offset < targetRows.length; offset += bucketSize) {
    const rowsInBucket = targetRows.slice(offset, offset + bucketSize)
    const firstRow = rowsInBucket[0]
    if (firstRow === undefined) continue
    const availability = summarizeGatewayAvailability(
      rowsInBucket.map((row) => storedGatewayAvailabilityOf(row.gatewayAvailability)),
    )
    const firstRequest = offset + 1
    const lastRequest = offset + rowsInBucket.length
    buckets.push({
      startTime: firstRow.startedTime.toISOString(),
      label: firstRequest === lastRequest
        ? `#${firstRequest}`
        : `#${firstRequest}–#${lastRequest}`,
      ...availability,
    })
  }
  return buckets
}

const runViewInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const satisfies Prisma.ExperimentRunInclude

type RunViewSource = Prisma.ExperimentRunGetPayload<{ include: typeof runViewInclude }>

interface RequestFactRow {
  readonly id: string
  readonly requestId: string
  readonly runId: string | null
  readonly phase: string
  readonly stage: string
  readonly sequence: number
  readonly concurrency: number | null
  readonly comparisonGroupId: string | null
  readonly comparisonGroup: {
    readonly purpose: 'Startup' | 'Measurement'
  } | null
  readonly probeEndpoint: 'TargetGateway' | 'MimicaiService' | null
  readonly succeeded: boolean
  readonly gatewayAvailability: 'Available' | 'GatewayFailed' | 'SimulatorUnavailable' | 'MeasurementInvalid' | 'NotSent' | 'Interrupted' | 'Inconclusive' | 'NotApplicable'
  readonly statusCode: number | null
  readonly errorCode: string | null
  readonly method: string
  readonly path: string
  readonly model: string
  readonly protocol: string
  readonly timing: {
    readonly latencyMilliseconds: number | null
    readonly totalDurationMilliseconds: number | null
  } | null
}

interface IndexedRequestSummary {
  readonly summary: TestRunRequestSummary
  readonly startedTimeMilliseconds: number
  readonly phaseOrder: number
  readonly searchText: string
  readonly identifiers: readonly string[]
}

type RunExportInput = RunExportBody & { readonly runId: string }

function runRequestPhaseOf(value: string): RunRequestPhase | null {
  if (value === 'Probe') return 'probe'
  if (value === 'Formal') return 'formal'
  return null
}

function requestPhaseLabel(phase: RunRequestPhase): string {
  if (phase === 'probe') return '空任务探测'
  return '正式'
}

function requestAttributionStatusLabel(status: RunRequestAttributionStatus | null): string {
  if (status === 'valid') return '损耗可用'
  if (status === 'degraded') return '测量降级'
  if (status === 'invalid') return '测量异常'
  if (status === 'unavailable') return '暂无可比损耗'
  if (status === 'not_applicable') return '不适用'
  return ''
}

function requestAvailabilityLabel(
  availability: ReturnType<typeof storedGatewayAvailabilityOf>,
): string {
  switch (availability) {
    case 'available':
      return '网关可用'
    case 'gateway_failed':
      return '网关故障'
    case 'simulator_unavailable':
      return '模拟环境不可用 已排除'
    case 'measurement_invalid':
      return '测量无效 已排除'
    case 'not_sent':
      return '请求未发出 已排除'
    case 'interrupted':
      return '请求中断 已排除'
    case 'inconclusive':
      return '无法判定 已排除'
    case 'not_applicable':
      return '不适用'
  }
}

function requestStageLabel(stage: string): string {
  switch (stage) {
    case 'startup':
      return '启动预检'
    case 'fixed':
      return '固定并发'
    case 'turbo':
      return 'Turbo 阶梯'
    case 'monitor':
      return '实时监控'
    default:
      return stage
  }
}

function requestProbeEndpointLabel(endpoint: RequestFactRow['probeEndpoint']): string {
  if (endpoint === 'TargetGateway') return '经目标网关空任务'
  if (endpoint === 'MimicaiService') return 'MimicAI 自测探测'
  return ''
}

function requestPurposeLabel(
  row: Pick<RequestFactRow, 'phase' | 'stage' | 'probeEndpoint' | 'comparisonGroup'>,
): string {
  if (row.phase === 'Probe') {
    const endpoint = requestProbeEndpointLabel(row.probeEndpoint)
    const purpose = probePurposeOf(row)
    if (purpose === 'startup') {
      return `启动预检 · ${endpoint}（仅确认链路，不参与损耗测算）`
    }
    if (purpose === 'measurement') {
      return `批前测量 · ${endpoint}（与本批正式请求共享基线）`
    }
    return `空任务探测 · ${endpoint}（未记录测算用途）`
  }
  if (row.phase === 'Monitor') return '实时监控采样'
  if (row.stage === 'turbo') return 'Turbo 阶梯正式测量'
  return '固定并发正式测量'
}

function requestAttributionStatusOf(row: RequestFactRow, phase: RunRequestPhase, attribution: AttributedObservation | null): RunRequestAttributionStatus {
  if (phase !== 'formal') return 'not_applicable'
  if (!row.succeeded || attribution === null) return 'unavailable'
  if (!attribution.planAssociationValid || attribution.validity === 'invalid') return 'invalid'
  return attribution.validity
}

function requestSummaryOf(row: RequestFactRow, phase: RunRequestPhase, attribution: AttributedObservation | null): TestRunRequestSummary {
  const attributionStatus = requestAttributionStatusOf(row, phase, attribution)
  const attributed = attributionStatus === 'valid' || attributionStatus === 'degraded'
  return {
    id: row.id,
    phase,
    stage: row.stage,
    sequence: row.sequence,
    concurrency: row.concurrency,
    succeeded: row.succeeded,
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    statusCode: row.statusCode,
    errorCode: row.errorCode,
    attributionStatus,
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint === 'TargetGateway'
      ? 'gateway'
      : row.probeEndpoint === 'MimicaiService'
        ? 'mimicai'
        : null,
    probePurpose: probePurposeOf(row),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    mimicaiServiceLatencyMilliseconds: attributed
      ? attribution?.mimicaiServiceLatencyMilliseconds ?? null
      : null,
    gatewayEmptyLatencyMilliseconds: attributed
      ? attribution?.gatewayEmptyLatencyMilliseconds ?? null
      : null,
    gatewayPayloadLatencyMilliseconds: attributed
      ? attribution?.gatewayPayloadLatencyMilliseconds ?? null
      : null,
    gatewayLatencyMilliseconds: attributed
      ? attribution?.gatewayLatencyMilliseconds ?? null
      : null,
    generationSpeedLoss: attributed
      ? attribution?.generationSpeedLoss ?? null
      : null,
    throughputSpeedLoss: attributed
      ? attribution?.throughputSpeedLoss ?? null
      : null,
  }
}

function requestSearchTextOf(row: RequestFactRow, phase: RunRequestPhase, summary: TestRunRequestSummary, attribution: AttributedObservation | null): string {
  const reasons = attribution?.validityReasons ?? []
  return [
    row.method,
    row.path,
    row.model,
    row.protocol,
    row.statusCode === null ? '' : 'http',
    row.errorCode ?? '',
    row.concurrency === null ? '' : '并发',
    phase,
    requestPhaseLabel(phase),
    row.stage,
    requestStageLabel(row.stage),
    requestPurposeLabel(row),
    row.probeEndpoint === null ? '' : requestProbeEndpointLabel(row.probeEndpoint),
    row.probeEndpoint === 'TargetGateway' ? '网关空任务' : '',
    row.probeEndpoint === 'MimicaiService' ? 'MimicAI 自测探测 直连 MimicAI 空任务' : '',
    row.succeeded ? '成功 succeeded success' : '失败 failed failure',
    row.gatewayAvailability,
    requestAvailabilityLabel(storedGatewayAvailabilityOf(row.gatewayAvailability)),
    summary.attributionStatus ?? '',
    requestAttributionStatusLabel(summary.attributionStatus),
    ...reasons.flatMap((reason) => [reason.code, reason.message]),
  ].join('\n').toLocaleLowerCase()
}

function requestIdentifiersOf(row: RequestFactRow): readonly string[] {
  return [row.id, row.requestId, row.runId ?? '']
    .filter((value) => value !== '')
    .map((value) => value.toLocaleLowerCase())
}

function sequenceNumberOfToken(token: string): number | null {
  const match = /^(?:#|请求\s*#?)\s*(\d+)$/u.exec(token)
  if (match === null) return null
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function matchesRequestKeywordToken(item: IndexedRequestSummary, token: string): boolean {
  const sequenceNumber = sequenceNumberOfToken(token)
  if (sequenceNumber !== null) {
    return item.summary.sequence + 1 === sequenceNumber
  }

  if (/^\d+$/u.test(token)) {
    const numericValue = Number(token)
    if (
      item.summary.sequence + 1 === numericValue
      || item.summary.statusCode === numericValue
      || item.summary.concurrency === numericValue
    ) {
      return true
    }
  }

  return item.searchText.includes(token)
    || (token.length >= 8 && item.identifiers.some((identifier) => identifier.includes(token)))
}

function requestSortValueOf(item: IndexedRequestSummary, key: TestRunRequestSortKey): number | null {
  switch (key) {
    case 'startedTime':
      return item.startedTimeMilliseconds
    case 'sequence':
      return item.summary.sequence
    case 'concurrency':
      return item.summary.concurrency
    case 'latencyMilliseconds':
      return item.summary.latencyMilliseconds
    case 'latencyOrProbeDurationMilliseconds':
      if (item.summary.phase === 'probe') {
        return item.summary.totalDurationMilliseconds ?? item.summary.latencyMilliseconds
      }
      return item.summary.phase === 'formal'
        ? item.summary.gatewayLatencyMilliseconds
        : null
    case 'mimicaiServiceLatencyMilliseconds':
      return item.summary.mimicaiServiceLatencyMilliseconds
    case 'gatewayEmptyLatencyMilliseconds':
      return item.summary.gatewayEmptyLatencyMilliseconds
    case 'gatewayPayloadLatencyMilliseconds':
      return item.summary.gatewayPayloadLatencyMilliseconds
    case 'gatewayLatencyMilliseconds':
      return item.summary.gatewayLatencyMilliseconds
    case 'speedLoss':
      return item.summary.generationSpeedLoss ?? item.summary.throughputSpeedLoss
    case 'generationSpeedLoss':
      return item.summary.generationSpeedLoss
    case 'throughputSpeedLoss':
      return item.summary.throughputSpeedLoss
  }
}

function compareRequestSort(left: IndexedRequestSummary, right: IndexedRequestSummary, key: TestRunRequestSortKey, order: 'ASC' | 'DESC'): number {
  const leftValue = requestSortValueOf(left, key)
  const rightValue = requestSortValueOf(right, key)
  if (leftValue === rightValue) return 0
  if (leftValue === null) return 1
  if (rightValue === null) return -1
  return (leftValue - rightValue) * (order === 'ASC' ? 1 : -1)
}

function requestView(row: ObservationDetailsRow, phase: RunRequestPhase, attribution: AttributedObservation | null): TestRunRequestView {
  if (row.runId === null) {
    throw new Error('Run report observation is missing runId')
  }
  return {
    ...requestSummaryOf(row, phase, attribution),
    runId: row.runId,
    offsetMilliseconds: row.timing?.offsetMilliseconds ?? 0,
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    protocol: row.protocol,
    model: row.model,
    streaming: row.streaming,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    attribution: phase === 'formal' ? attribution : null,
    details: observationApiDetails(row),
  }
}

function phaseCounts(rows: readonly PhaseRow[]): PhaseCounts {
  const probeRequestCount = rows.filter((row) => row.phase === 'probe').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: probeRequestCount + formalRequestCount,
    formalRequestCount,
    probeRequestCount,
  }
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function markdownCell(value: unknown): string {
  if (value === null || value === undefined) return '-'
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}

function markdownRow(label: string, value: unknown): string {
  return `| ${markdownCell(label)} | ${markdownCell(value)} |`
}

function metric(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value}${suffix}`
}

function percentMetric(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`
}

function decimalMetric(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value.toFixed(2)}${suffix}`
}

function durationDistributionText(distribution: DurationDistribution): string {
  return [
    decimalMetric(distribution.averageMilliseconds, ' ms'),
    decimalMetric(distribution.p50Milliseconds, ' ms'),
    decimalMetric(distribution.p95Milliseconds, ' ms'),
  ].join(' / ')
}

function ratioDistributionText(distribution: RatioDistribution): string {
  return [
    percentMetric(distribution.average),
    percentMetric(distribution.p50),
    percentMetric(distribution.p95),
  ].join(' / ')
}

function durationEstimateText(estimate: DurationEstimate | null): string {
  if (estimate === null) return '-'
  const interval = estimate.lowerMilliseconds === null || estimate.upperMilliseconds === null
    ? 'CI 不可用'
    : `95% CI ${estimate.lowerMilliseconds.toFixed(2)} ~ ${estimate.upperMilliseconds.toFixed(2)} ms`
  return `${estimate.estimateMilliseconds.toFixed(2)} ms（${interval}；n=${estimate.sampleSize}）`
}

function validityLabel(value: ObservationAttributionUnit['result']['validity']): string {
  if (value === 'valid') return '损耗可用'
  if (value === 'degraded') return '测量降级'
  return '测量异常'
}

function instrumentHealthLabel(unit: ObservationAttributionUnit): string {
  if (unit.instrumentHealth.sampleCount === 0) return '未采样'
  if (unit.instrumentHealth.validity === 'valid') return '正常'
  if (unit.instrumentHealth.validity === 'degraded') return '降级'
  return '失效'
}

function optionalMilliseconds(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(1)} ms`
}

function optionalPercent(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(1)}%`
}

function optionalCpuPercent(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(1)}%`
}

function instrumentQueueText(unit: ObservationAttributionUnit): string {
  const { queueDepth, queueCapacity, queueOverflowCount, queueDroppedCount } = unit.instrumentHealth.metrics
  const depth = queueDepth === null
    ? '-'
    : queueCapacity === null
      ? String(queueDepth)
      : `${queueDepth}/${queueCapacity}`
  const dropped = Math.max(queueOverflowCount, queueDroppedCount)
  return dropped > 0 ? `${depth}（溢出 ${dropped}）` : depth
}

function instrumentHealthReasonsText(unit: ObservationAttributionUnit): string {
  const reasons = unit.instrumentHealth.issues
    .filter((reason) => reason.code.startsWith('INSTRUMENT_') || reason.code.startsWith('OBSERVATION_'))
    .map((reason) => `${reason.severity}:${reason.code}${reason.message === undefined ? '' : `:${reason.message}`}`)
  return reasons.length === 0 ? '-' : reasons.join('; ')
}

function unitContextText(unit: ObservationAttributionUnit): string {
  const context = unit.context
  if (context === null) return '缺少上下文'
  return `${context.stage} / ${context.protocol} / ${context.method} ${context.path} / ${context.concurrency === null ? '无并发' : `并发 ${context.concurrency}`}`
}

function unitReasonsText(unit: ObservationAttributionUnit): string {
  if (unit.result.validityReasons.length === 0) return '-'
  return unit.result.validityReasons
    .map((reason) => `${reason.severity}:${reason.code}`)
    .join('; ')
}

function summaryReasonsText(summary: RunSummaryMetrics['attribution']): string {
  if (summary.validityReasons.length === 0) return '-'
  return summary.validityReasons
    .map((reason) => `${reason.severity}:${reason.code}:${reason.message}`)
    .join('; ')
}

function turboStopReasonLabel(reason: string | null): string {
  if (reason === 'request_failure') return '出现失败请求'
  if (reason === 'throughput_drop') return '连续两级吞吐 P50 下降'
  if (reason === 'concurrency_limit') return '达到并发上限'
  return '-'
}

function runStatusLabel(status: RunStatus): string {
  switch (status) {
    case 'Pending':
      return '等待中'
    case 'Running':
      return '运行中'
    case 'Success':
      return '已完成'
    case 'Failed':
      return '失败'
    case 'Cancelled':
      return '已取消'
  }
}

function runTriggerLabel(trigger: ExecutionTrigger): string {
  switch (trigger) {
    case 'manual':
      return '手动'
    case 'schedule':
      return '定时'
  }
}

function measurementOf(protocolId: string) {
  return getBuiltinProtocol(protocolId)?.measurement ?? {
    usageUnit: 'unit',
    usageLabel: '计量',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  }
}

function createMarkdown(run: TestRunBase, summary: RunSummaryMetrics): string {
  const environment = run.environment
  const specification = run.experimentSpecification
  const request = specification.requestConfiguration
  const execution = specification.executionConfiguration
  const measurementConfiguration = specification.measurementConfiguration
  const gateway = `${environment.gatewayName} (${environment.gatewayBaseUrl})`
  const measurement = measurementOf(environment.protocol)
  const latencyLabel = request.streaming
    ? measurement.streamingLatencyLabel
    : measurement.latencyLabel
  const attribution = summary.attribution
  const units = attribution.units
  const gatewayName = environment.gatewayName
  const planSpeedSuffix = ` ${measurement.usageUnit}/s`
  const lines = [
    `# MimicAI 测试报告：${run.taskName}`,
    '',
    `> 报告编号 \`${run.id}\` · 状态 ${runStatusLabel(run.status)} · 触发方式 ${runTriggerLabel(run.trigger)}`,
    '',
    '## 运行概览',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('开始时间', run.startedTime ?? '-'),
    markdownRow('完成时间', run.finishedTime ?? '-'),
    markdownRow('请求总数', run.requestCount),
    markdownRow('空任务探测（含启动预检）', run.probeRequestCount),
    markdownRow('正式请求', run.formalRequestCount),
    markdownRow(
      '目标网关可用性',
      summary.availability.total === 0
        ? '-'
        : `${percentMetric(summary.availability.successRate)}（${summary.availability.success} 成功 / ${summary.availability.failed} 失败 / ${summary.availability.excluded} 已排除 / ${summary.availability.total} 目标网关请求）`,
    ),
    '',
    '## 任务配置',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('目标网关', gateway),
    markdownRow('协议', environment.protocol),
    markdownRow('模型', request.model),
    markdownRow('请求路径', specification.resolvedPath),
    markdownRow('测试数据', specification.datasetRevision?.datasetName ?? '通用 Prompt'),
    markdownRow('时延预设', measurementConfiguration.timingPresetName ?? '自定义'),
    markdownRow('计量单位', `${measurement.usageLabel} (${measurement.usageUnit})`),
    markdownRow('负载模式', execution.turbo ? 'Turbo 阶梯压测' : '固定并发'),
    markdownRow(execution.turbo ? '起始并发' : '并发', execution.concurrency),
    ...(execution.turbo ? [markdownRow('每级请求数', execution.requestsPerStage)] : []),
    markdownRow('启动预检组', measurementConfiguration.startupComparisonGroupCount),
    markdownRow('响应方式', request.streaming ? 'SSE 流式' : 'JSON 非流式'),
    '',
    '## 网关损耗测算',
    '',
    '测算只读取实际执行的不可变 SimulationPlan 与观测事实，不读取任务配置中的期望值。',
    '',
    '### 测算摘要',
    '',
    '| 项目 | 均值 / P50 / P95 |',
    '| --- | --- |',
    markdownRow('测量状态', validityLabel(attribution.validity)),
    markdownRow('测量异常或降级原因', summaryReasonsText(attribution)),
    markdownRow('MimicAI 自测基准', durationDistributionText(attribution.mimicaiServiceLatency)),
    markdownRow(`${gatewayName}空任务损失`, durationDistributionText(attribution.gatewayEmptyLatency)),
    markdownRow(`${gatewayName}实际任务损失`, durationDistributionText(attribution.gatewayPayloadLatency)),
    markdownRow(`${gatewayName}损失`, durationDistributionText(attribution.gatewayLatency)),
    markdownRow('生成速度损失', ratioDistributionText(attribution.generationSpeedLoss)),
    markdownRow('吞吐速度损失', ratioDistributionText(attribution.throughputSpeedLoss)),
    markdownRow(
      '实际计划均值',
      `延迟 ${decimalMetric(attribution.plan.latencyAverageMilliseconds, ' ms')}，生成速度 ${decimalMetric(attribution.plan.generationSpeedAverage, planSpeedSuffix)}，吞吐速度 ${decimalMetric(attribution.plan.throughputSpeedAverage, planSpeedSuffix)}`,
    ),
    markdownRow('方法版本', attribution.methodologyVersion ?? '-'),
    '',
    '### 批前对照与探测',
    '',
    '| 项目 | 成功 / 总数 |',
    '| --- | --- |',
    markdownRow(
      '完整批前对照（正式请求）',
      `${attribution.comparisons.complete} / ${attribution.comparisons.total}`,
    ),
    markdownRow(
      '经目标网关批前探测（参与测算）',
      `${attribution.probes.gatewaySuccessful} / ${attribution.probes.gatewayTotal}`,
    ),
    markdownRow(
      'MimicAI 自测探测（参与测算）',
      `${attribution.probes.mimicaiSuccessful} / ${attribution.probes.mimicaiTotal}`,
    ),
    '',
    '- 批前探测按物理请求去重；同一批正式请求共享的一组双探测只计一次。',
    '- 启动预检不进入以上统计，也不进入损耗公式。',
    '',
  ]
  if (units.length === 0) {
    lines.push('当前没有可用于损耗测算的正式请求。', '')
  } else {
    lines.push(
      '### 实验单元',
      '',
      `| 实验单元 | 阶段与语义请求 | 测量状态 | MimicAI 自测基准 | ${gatewayName}空任务损失 | ${gatewayName}实际任务损失 | ${gatewayName}损失 | 完整批前对照（正式请求） | 生成速度损失 | 吞吐速度损失 | 原因 | 方法版本 |`,
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...units.map((unit) => [
        '|',
        markdownCell(unit.key),
        '|',
        markdownCell(unitContextText(unit)),
        '|',
        validityLabel(unit.result.validity),
        '|',
        markdownCell(durationEstimateText(unit.result.mimicaiServiceLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayEmptyLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayPayloadLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayLatency)),
        '|',
        `${unit.result.counts.comparisonComplete}/${unit.result.counts.comparisonTotal}`,
        '|',
        percentMetric(unit.result.speedLoss.generation?.estimate ?? null),
        '|',
        percentMetric(unit.result.speedLoss.throughput?.estimate ?? null),
        '|',
        markdownCell(unitReasonsText(unit)),
        '|',
        markdownCell(unit.result.methodologyVersion),
        '|',
      ].join(' ')),
      '',
    )
  }
  lines.push(
    '### 测量仪器诊断',
    '',
    '| 实验单元 | 状态 | 样本数 | 事件循环 P95 | 定时漂移 | 观测队列 | 写入耗时 | CPU | 内存 | 原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...units.map((unit) => [
      '|',
      markdownCell(unit.key),
      '|',
      instrumentHealthLabel(unit),
      '|',
      unit.instrumentHealth.sampleCount,
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.eventLoopDelayMilliseconds),
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.timerDriftMilliseconds),
      '|',
      markdownCell(instrumentQueueText(unit)),
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.writeLatencyMilliseconds),
      '|',
      optionalCpuPercent(unit.instrumentHealth.metrics.cpuPercent),
      '|',
      optionalPercent(unit.instrumentHealth.metrics.memoryUsedRatio),
      '|',
      markdownCell(instrumentHealthReasonsText(unit)),
      '|',
    ].join(' ')),
    '',
    `- 健康策略版本：${units[0]?.instrumentHealth.policyVersion ?? '-'}`,
    '- 事件循环、定时漂移、写入耗时、CPU 与内存仅用于解释测量环境，不直接决定延迟与速度损失是否可信。',
    '- 观测队列溢出、仪器缓冲溢出和观测写入失败会造成样本缺失，仍会使对应实验单元失效。',
    '',
  )
  lines.push(
    '## 指标明细',
    '',
    '### 请求执行',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('执行耗时', metric(summary.durationMilliseconds, ' ms')),
    markdownRow('请求吞吐', metric(summary.requestsPerSecond, ' req/s')),
    markdownRow(`输入 ${measurement.usageLabel}`, summary.inputUnits),
    markdownRow(`输出 ${measurement.usageLabel}`, summary.outputUnits),
    markdownRow(`总 ${measurement.usageLabel}`, summary.totalUnits),
    markdownRow('失败请求', `${summary.failed} / ${summary.total}`),
    markdownRow('失败率', percentMetric(summary.errorRate)),
    '',
    `### ${latencyLabel}`,
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('平均延迟', metric(summary.latencyAverageMilliseconds, ' ms')),
    markdownRow('P50', metric(summary.latencyP50Milliseconds, ' ms')),
    markdownRow('P90', metric(summary.latencyP90Milliseconds, ' ms')),
    markdownRow('P95', metric(summary.latencyP95Milliseconds, ' ms')),
    markdownRow('P99', metric(summary.latencyP99Milliseconds, ' ms')),
    markdownRow('最大值', metric(summary.latencyMaxMilliseconds, ' ms')),
    '',
    '### 端到端耗时',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('端到端总耗时 P50 / P95 / P99', `${metric(summary.totalDurationP50Milliseconds)} / ${metric(summary.totalDurationP95Milliseconds)} / ${metric(summary.totalDurationP99Milliseconds)} ms`),
    '',
    '### 生成速度与吞吐速度',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('生成速度平均 / P50', `${metric(summary.generationSpeedAverage)} / ${metric(summary.generationSpeedP50)} ${measurement.usageLabel}/s`),
    markdownRow('吞吐速度平均 / P50', `${metric(summary.throughputSpeedAverage)} / ${metric(summary.throughputSpeedP50)} ${measurement.usageLabel}/s`),
  )
  if (summary.turbo !== null && summary.turbo.enabled) {
    lines.push(
      '## Turbo 阶梯压测',
      '',
      `- 最大稳定并发：${metric(summary.turbo.maxStableConcurrency)}`,
      `- 峰值吞吐速度 P50：${metric(summary.turbo.peakThroughputSpeed, ` ${measurement.usageLabel}/s`)}`,
      `- 停止原因：${turboStopReasonLabel(summary.turbo.stopReason)}`,
      '',
      '| 并发 | 成功 / 总数 | 吞吐速度 P50 | 请求吞吐 | 状态 |',
      '| --- | --- | --- | --- | --- |',
      ...summary.turbo.stages.map((stage) => {
        const status = !stage.complete
          ? '运行中'
          : stage.failed > 0
            ? '有失败'
            : '正常'
        return `| ${stage.concurrency} | ${stage.success} / ${stage.total} | ${metric(stage.throughputSpeedP50, ` ${measurement.usageLabel}/s`)} | ${metric(stage.requestsPerSecond, ' req/s')} | ${status} |`
      }),
      '',
    )
  }
  lines.push(
    '## 计算口径',
    '',
    '```text',
    'streaming plannedLatencyMilliseconds = plan.timing.latencyMilliseconds',
    'nonStreaming plannedLatencyMilliseconds = plan.timing.totalDurationMilliseconds',
    '每批正式请求发送前先并发发送经目标网关空任务探测和 MimicAI 自测探测，本批共享这组基线',
    'mimicaiServiceLatencyMilliseconds = directMimicaiProbeDurationMilliseconds',
    `${gatewayName}EmptyLatencyMilliseconds = gatewayProbeDurationMilliseconds - directMimicaiProbeDurationMilliseconds`,
    `${gatewayName}PayloadLatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - gatewayProbeDurationMilliseconds`,
    `${gatewayName}LatencyMilliseconds = ${gatewayName}EmptyLatencyMilliseconds + ${gatewayName}PayloadLatencyMilliseconds`,
    `${gatewayName}LatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - mimicaiServiceLatencyMilliseconds`,
    '目标网关可用性 = Available / (Available + GatewayFailed)',
    'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    '```',
    '',
    '- 实验单元按阶段、并发、连接方式、协议、方法、路径、流式方式与语义请求摘要 `requestDigest` 分组；批次标识不参与分组。',
    '- 每批正式请求发送前先并发执行经目标网关空任务探测与 MimicAI 自测探测，本批共享这组当下基线，避免探测请求与被测负载争抢网关并发。',
    '- MimicAI 自测基准包含执行器直连 MimicAI 的网络与处理成本；经网关空任务探测与 MimicAI 自测基准的差值表示网关空任务损失。',
    `- ${gatewayName}损失 = 空任务损失 + 实际任务损失；实际任务损失表示正式请求相对同一时刻经网关空任务探测多出的耗时，并已扣除模拟计划延迟。`,
    '- 所有损失保留正负号。正延迟表示增加耗时，负延迟表示实测快于对应参照；正速度损失表示变慢，负速度损失表示变快。',
    '- 损失与速度损失均给出 95% 置信区间。至少需要 3 条具备完整批前对照的正式请求；缺任一侧探测时不会回填全局均值，只会减少参与计算的完整样本数。',
    '- 启动预检用于确认启动阶段的链路与网络状态，不替代每批正式请求前的批前双探测基线。',
    '- 目标网关可用性只统计模拟环境健康且请求已发出的样本；模拟器不可用、测量无效、未发出、中断和无法判定的样本保留为已排除，不进入成功率分母。',
    '',
  )
  return lines.join('\n')
}

function csvAttributionValue(row: TestRunRequestView, key: string): unknown {
  const attribution = row.attribution
  switch (key) {
    case 'attributionUnitKey':
      return attribution?.unitKey
    case 'plannedLatencyMilliseconds':
      return attribution?.plannedLatencyMilliseconds
    case 'plannedGenerationSpeed':
      return attribution?.plannedGenerationSpeed
    case 'plannedThroughputSpeed':
      return attribution?.plannedThroughputSpeed
    case 'mimicaiServiceLatencyMilliseconds':
      return attribution?.mimicaiServiceLatencyMilliseconds
    case 'gatewayEmptyLatencyMilliseconds':
      return attribution?.gatewayEmptyLatencyMilliseconds
    case 'gatewayPayloadLatencyMilliseconds':
      return attribution?.gatewayPayloadLatencyMilliseconds
    case 'gatewayLatencyMilliseconds':
      return attribution?.gatewayLatencyMilliseconds
    case 'generationSpeedLoss':
      return attribution?.generationSpeedLoss
    case 'throughputSpeedLoss':
      return attribution?.throughputSpeedLoss
    case 'planAssociationValid':
      return attribution?.planAssociationValid
    case 'attributionValidity':
      return attribution?.validity
    case 'attributionValidityReasons':
      return attribution?.validityReasons.map((reason) => reason.code).join(';')
    case 'methodologyVersion':
      return attribution?.methodologyVersion
    default:
      return undefined
  }
}

function csvInstrumentHealthValue(health: ObservationAttributionUnit['instrumentHealth'] | undefined, key: string): unknown {
  if (health === undefined) return undefined
  switch (key) {
    case 'instrumentHealthValidity':
      return health.sampleCount === 0 ? 'unobserved' : health.validity
    case 'instrumentHealthSampleCount':
      return health.sampleCount
    case 'instrumentEventLoopP95Milliseconds':
      return health.metrics.eventLoopDelayMilliseconds
    case 'instrumentTimerDriftMilliseconds':
      return health.metrics.timerDriftMilliseconds
    case 'instrumentQueueDepth':
      return health.metrics.queueDepth
    case 'instrumentQueueCapacity':
      return health.metrics.queueCapacity
    case 'instrumentQueueOverflowCount':
      return health.metrics.queueOverflowCount
    case 'instrumentBufferOverflowCount':
      return health.metrics.instrumentBufferOverflowCount
    case 'instrumentBufferDroppedCount':
      return health.metrics.instrumentBufferDroppedCount
    case 'instrumentWriteLatencyMilliseconds':
      return health.metrics.writeLatencyMilliseconds
    case 'instrumentCpuPercent':
      return health.metrics.cpuPercent
    case 'instrumentMemoryUsedRatio':
      return health.metrics.memoryUsedRatio
    case 'instrumentHealthPolicyVersion':
      return health.policyVersion
    case 'instrumentHealthReasons':
      return health.issues
        .filter((issue) => issue.code.startsWith('INSTRUMENT_') || issue.code.startsWith('OBSERVATION_'))
        .map((issue) => issue.code)
        .join(';')
    default:
      return undefined
  }
}

function createCsv(rows: readonly TestRunRequestView[], usageUnit: string, healthByUnit: ReadonlyMap<string, ObservationAttributionUnit['instrumentHealth']>): string {
  const headers = [
    'phase',
    'stage',
    'sequence',
    'offsetMilliseconds',
    'startedTime',
    'finishedTime',
    'method',
    'path',
    'protocol',
    'model',
    'streaming',
    'concurrency',
    'requestBytes',
    'responseBytes',
    'statusCode',
    'succeeded',
    'gatewayAvailability',
    'latencyMilliseconds',
    'totalDurationMilliseconds',
    'inputUnits',
    'outputUnits',
    'generationSpeed',
    'throughputSpeed',
    'comparisonGroupId',
    'probeEndpoint',
    'probePurpose',
    'attributionUnitKey',
    'plannedLatencyMilliseconds',
    'plannedGenerationSpeed',
    'plannedThroughputSpeed',
    'mimicaiServiceLatencyMilliseconds',
    'gatewayEmptyLatencyMilliseconds',
    'gatewayPayloadLatencyMilliseconds',
    'gatewayLatencyMilliseconds',
    'generationSpeedLoss',
    'throughputSpeedLoss',
    'planAssociationValid',
    'attributionValidity',
    'attributionValidityReasons',
    'methodologyVersion',
    'instrumentHealthValidity',
    'instrumentHealthSampleCount',
    'instrumentEventLoopP95Milliseconds',
    'instrumentTimerDriftMilliseconds',
    'instrumentQueueDepth',
    'instrumentQueueCapacity',
    'instrumentQueueOverflowCount',
    'instrumentBufferOverflowCount',
    'instrumentBufferDroppedCount',
    'instrumentWriteLatencyMilliseconds',
    'instrumentCpuPercent',
    'instrumentMemoryUsedRatio',
    'instrumentHealthPolicyVersion',
    'instrumentHealthReasons',
    'errorCode',
    'details',
    'usageUnit',
  ] as const
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => {
      if (key === 'usageUnit') return csvCell(usageUnit)
      const health = row.attribution === null
        ? undefined
        : healthByUnit.get(row.attribution.unitKey)
      const healthValue = csvInstrumentHealthValue(health, key)
      if (healthValue !== undefined) return csvCell(healthValue)
      const attributionValue = csvAttributionValue(row, key)
      return csvCell(
        attributionValue === undefined
          ? (row as unknown as Record<string, unknown>)[key]
          : attributionValue,
      )
    }).join(',')),
  ]
  return `${lines.join('\n')}\n`
}

export function createReportService(db: Database) {
  function viewOf(run: RunViewSource, environment: ReturnType<typeof RunEnvironmentSchema.parse>, experimentSpecification: ReturnType<typeof experimentSpecificationViewOf>, summary: RunSummaryMetrics, counts: PhaseCounts): TestRunBase {
    return {
      id: run.id,
      taskId: run.taskId,
      taskName: run.taskName,
      trigger: run.trigger,
      status: run.status,
      startedTime: run.startedTime?.toISOString() ?? null,
      finishedTime: run.finishedTime?.toISOString() ?? null,
      environment,
      experimentSpecification,
      summary,
      errorMessage: run.errorMessage,
      createdTime: run.createdTime.toISOString(),
      ...counts,
    }
  }

  async function listRuns(
    options: QueryTestRunBody,
  ): Promise<{ total: number; list: TestRunListItem[] }> {
    const where: Prisma.ExperimentRunWhereInput = {
      ...(options.filter.taskId === undefined ? {} : { taskId: options.filter.taskId }),
      ...(options.filter.gatewayId === undefined
        ? {}
        : {
            environment: {
              path: ['gatewayId'],
              equals: options.filter.gatewayId,
            },
          }),
      ...(options.filter.status === undefined ? {} : { status: options.filter.status }),
    }
    const requestedOrder = (options.sort ?? [{ key: 'createdTime' as const, order: 'DESC' as const }])
      .map(({ key, order }) => ({ [key]: order.toLowerCase() as 'asc' | 'desc' }))
    const tieBreakerOrder = (options.sort?.at(-1)?.order ?? 'DESC').toLowerCase() as 'asc' | 'desc'
    const orderBy = [
      ...requestedOrder,
      { id: tieBreakerOrder },
    ] as Prisma.ExperimentRunOrderByWithRelationInput[]
    const skip = (options.paging.index - 1) * options.paging.size
    const [total, runs] = await Promise.all([
      db.experimentRun.count({ where }),
      db.experimentRun.findMany({
        where,
        orderBy,
        skip,
        take: options.paging.size,
        select: {
          id: true,
          taskId: true,
          taskName: true,
          trigger: true,
          status: true,
          startedTime: true,
          finishedTime: true,
          environment: true,
          errorMessage: true,
          createdTime: true,
          listProjection: true,
        },
      }),
    ])

    const refreshIds = runs
      .filter((run) => (
        run.listProjection === null
        || run.status === 'Pending'
        || run.status === 'Running'
      ))
      .map((run) => run.id)
    const refreshed = new Map<string, RunListProjectionData>()
    await Promise.all(refreshIds.map(async (runId) => {
      refreshed.set(runId, await refreshRunListProjection(db, runId))
    }))

    const list = runs.map((run): TestRunListItem => {
      const environment = RunEnvironmentSchema.parse(run.environment)
      const projection = refreshed.get(run.id) ?? (
        run.listProjection === null
          ? null
          : {
              conclusion: AttributionConclusionSchema.parse(run.listProjection.conclusion),
              turbo: run.listProjection.turbo === null
                ? null
                : RunTurboOutcomeSchema.parse(run.listProjection.turbo),
              requestCount: run.listProjection.requestCount,
              formalRequestCount: run.listProjection.formalRequestCount,
              probeRequestCount: run.listProjection.probeRequestCount,
            }
      )
      if (projection === null) {
        throw new Error(`Missing list projection for run ${run.id}`)
      }
      return {
        id: run.id,
        taskId: run.taskId,
        taskName: run.taskName,
        gatewayId: environment.gatewayId,
        gatewayName: environment.gatewayName,
        protocol: environment.protocol,
        trigger: run.trigger,
        status: run.status,
        startedTime: run.startedTime?.toISOString() ?? null,
        finishedTime: run.finishedTime?.toISOString() ?? null,
        createdTime: run.createdTime.toISOString(),
        errorMessage: run.errorMessage,
        requestCount: projection.requestCount,
        formalRequestCount: projection.formalRequestCount,
        probeRequestCount: projection.probeRequestCount,
        conclusion: projection.conclusion,
        turbo: projection.turbo,
      }
    })
    return { total, list }
  }

  async function requireRun(runId: string) {
    const run = await db.experimentRun.findUnique({
      where: { id: runId },
      include: runViewInclude,
    })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    return run
  }

  async function queryRunRequests(runId: string, options: QueryTestRunRequestBody): Promise<{ total: number; list: TestRunRequestSummary[] }> {
    await requireRun(runId)
    const rows = await loadRunObservationFacts(db, runId)
    const analysis = await refreshRunAnalysisFromFacts(db, runId, rows)

    const indexed: IndexedRequestSummary[] = []
    for (const row of rows) {
      const phase = runRequestPhaseOf(row.phase)
      if (phase === null) continue
      const attribution = phase === 'formal'
        ? analysis.observations.get(row.id) ?? null
        : null
      const summary = requestSummaryOf(row, phase, attribution)
      indexed.push({
        summary,
        startedTimeMilliseconds: row.startedTime.getTime(),
        phaseOrder: PHASE_ORDER[phase],
        searchText: requestSearchTextOf(row, phase, summary, attribution),
        identifiers: requestIdentifiersOf(row),
      })
    }

    const phaseFilter = options.filter.phases === undefined
      ? null
      : new Set<RunRequestPhase>(options.filter.phases)
    const keywordPhrase = options.filter.keyword === undefined
      ? null
      : options.filter.keyword.toLocaleLowerCase().replace(/\s+/gu, ' ').trim()
    const sequenceNumber = keywordPhrase === null
      ? null
      : sequenceNumberOfToken(keywordPhrase)
    const keywordTokens = keywordPhrase === null || sequenceNumber !== null
      ? []
      : keywordPhrase.split(' ').filter(Boolean)
    const filtered = indexed.filter((item) => {
      if (phaseFilter !== null && !phaseFilter.has(item.summary.phase)) return false
      if (
        options.filter.probeEndpoint !== undefined
        && item.summary.probeEndpoint !== options.filter.probeEndpoint
      ) {
        return false
      }
      if (
        options.filter.probePurpose !== undefined
        && item.summary.probePurpose !== options.filter.probePurpose
      ) {
        return false
      }
      if (
        options.filter.result !== undefined
        && item.summary.succeeded !== (options.filter.result === 'succeeded')
      ) {
        return false
      }
      if (
        options.filter.attribution !== undefined
        && item.summary.attributionStatus !== options.filter.attribution
      ) {
        return false
      }
      if (
        options.filter.concurrency !== undefined
        && item.summary.concurrency !== options.filter.concurrency
      ) {
        return false
      }
      if (
        sequenceNumber !== null
        && item.summary.sequence + 1 !== sequenceNumber
      ) {
        return false
      }
      return keywordTokens.every((token) => matchesRequestKeywordToken(item, token))
    })

    const sorts = options.sort ?? [{ key: 'startedTime' as const, order: 'ASC' as const }]
    const sorted = [...filtered].sort((left, right) => {
      for (const sort of sorts) {
        const comparison = compareRequestSort(left, right, sort.key, sort.order)
        if (comparison !== 0) return comparison
      }
      return (
        left.startedTimeMilliseconds - right.startedTimeMilliseconds
        || left.phaseOrder - right.phaseOrder
        || left.summary.sequence - right.summary.sequence
        || left.summary.id.localeCompare(right.summary.id)
      )
    })
    const start = (options.paging.index - 1) * options.paging.size
    return {
      total: sorted.length,
      list: sorted
        .slice(start, start + options.paging.size)
        .map((item) => item.summary),
    }
  }

  async function getRunRequest(observationId: string): Promise<TestRunRequestView> {
    const row = await db.observation.findUnique({
      where: { id: observationId },
      include: observationDetailsInclude,
    })
    if (row === null || row.runId === null) {
      throw new UserError('TEST_RUN_REQUEST_NOT_FOUND', { observationId })
    }
    const phase = runRequestPhaseOf(row.phase)
    if (phase === null) {
      throw new UserError('TEST_RUN_REQUEST_NOT_FOUND', { observationId })
    }
    const attribution = phase === 'formal'
      ? (await refreshRunAnalysis(db, row.runId)).observations.get(row.id) ?? null
      : null
    return requestView(row, phase, attribution)
  }

  async function getRun(runId: string): Promise<TestRunDetail> {
    const run = await requireRun(runId)
    const environment = RunEnvironmentSchema.parse(run.environment)
    const experimentSpecification = experimentSpecificationViewOf(run.experimentSpecification)
    const facts = await loadRunObservationFacts(db, runId)
    const analysis = await refreshRunAnalysisFromFacts(db, runId, facts)
    const metrics = metricRowsByRun(facts).get(runId) ?? []
    const probe = facts
      .filter((row) => row.phase === 'Probe')
      .sort((left, right) => left.sequence - right.sequence)
      .slice(0, BASELINE_PREVIEW_LIMIT)
    const formal = facts
      .filter((row) => row.phase === 'Formal')
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, PREVIEW_LIMIT)
    const counts: PhaseCounts = {
      requestCount: facts.length,
      formalRequestCount: facts.filter((row) => row.phase === 'Formal').length,
      probeRequestCount: facts.filter((row) => row.phase === 'Probe').length,
    }
    const previewRows = [
      ...probe.map((row) => requestView(row, 'probe', null)),
      ...formal.map((row) => requestView(
        row,
        'formal',
        analysis.observations.get(row.id) ?? null,
      )),
    ]
      .sort((left, right) => (
        new Date(left.startedTime).getTime() - new Date(right.startedTime).getTime()
        || PHASE_ORDER[left.phase] - PHASE_ORDER[right.phase]
        || left.sequence - right.sequence
      ))
    return {
      ...viewOf(
        run,
        environment,
        experimentSpecification,
        summarizeRunMetrics(experimentSpecification.executionConfiguration, metrics, analysis),
        counts,
      ),
      requests: previewRows,
      availabilityBuckets: availabilityBucketsOf(facts),
    }
  }

  async function exportRun(body: RunExportInput): Promise<{
    filename: string
    contentType: string
    content: string
  }> {
    const run = await requireRun(body.runId)
    const environment = RunEnvironmentSchema.parse(run.environment)
    const experimentSpecification = experimentSpecificationViewOf(run.experimentSpecification)
    const facts = await loadRunObservationFacts(db, body.runId)
    const analysis = await refreshRunAnalysisFromFacts(db, body.runId, facts)
    const sources = {
      probe: facts.filter((row) => row.phase === 'Probe'),
      formal: facts.filter((row) => row.phase === 'Formal'),
    }
    const rows = [
      ...sources.probe.map((row) => requestView(row, 'probe', null)),
      ...sources.formal.map((row) => requestView(
        row,
        'formal',
        analysis.observations.get(row.id) ?? null,
      )),
    ]
    const metrics = metricRowsByRun([
      ...sources.probe,
      ...sources.formal,
    ]).get(body.runId) ?? []
    const summary = summarizeRunMetrics(experimentSpecification.executionConfiguration, metrics, analysis)
    const view = viewOf(run, environment, experimentSpecification, summary, phaseCounts(rows))
    const suffix = run.id.slice(0, 8)
    if (body.format === 'csv') {
      const healthByUnit = new Map(
        analysis.units.map((unit) => [unit.key, unit.instrumentHealth]),
      )
      return {
        filename: `mimicai-report-${suffix}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: createCsv(
          rows,
          measurementOf(environment.protocol).usageUnit,
          healthByUnit,
        ),
      }
    }
    return {
      filename: `mimicai-report-${suffix}.md`,
      contentType: 'text/markdown; charset=utf-8',
      content: createMarkdown(view, summary),
    }
  }

  return {
    listRuns,
    getRun,
    queryRunRequests,
    getRunRequest,
    exportRun,
    async dispose() {},
  }
}

export const reportService = defineService({
  name: 'report',
  uses: [databaseStore] as const,
  create: (ctx) => createReportService(ctx.stores.database),
})
