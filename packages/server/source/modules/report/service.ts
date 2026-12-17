import { UserError } from '@errors'
import type { RunRequestPhase, RunSummaryMetrics } from '@helpers/benchmark'
import type { ExecutionTrigger } from '@modules/execution'
import {
  experimentSpecificationViewInclude,
  experimentSpecificationViewOf,
} from '@modules/experiment'
import type {
  AttributedObservation,
  DurationDistribution,
  ObservationAttributionUnit,
  RatioDistribution,
} from '@modules/measurement'
import { AttributionConclusionSchema } from '@modules/measurement'
import type { ObservationDetailsRow } from '@modules/observation'
import {
  observationApiDetails,
  observationDetailsInclude,
  refreshRunAnalysis,
} from '@modules/observation'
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
  metricRowsForRuns,
  refreshRunListProjection,
  type RunListProjectionData,
  summarizeRunMetrics,
} from './projection'
import type {
  QueryTestRunBody,
  RunExportBody,
  TestRunBase,
  TestRunDetail,
  TestRunListItem,
  TestRunRequestView,
} from './schema'

export type ReportService = ReturnType<typeof createReportService>

const PREVIEW_LIMIT = 500
const BASELINE_PREVIEW_LIMIT = 200
const WARMUP_PREVIEW_LIMIT = 100
const PHASE_ORDER: Readonly<Record<RunRequestPhase, number>> = {
  baseline: 0,
  warmup: 1,
  formal: 2,
}

interface PhaseRow {
  phase: string
}

interface PhaseCounts {
  requestCount: number
  formalRequestCount: number
  baselineRequestCount: number
  warmupRequestCount: number
}

const runViewInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const satisfies Prisma.ExperimentRunInclude

type RunViewSource = Prisma.ExperimentRunGetPayload<{ include: typeof runViewInclude }>

interface RequestSources {
  readonly baseline: readonly ObservationDetailsRow[]
  readonly warmup: readonly ObservationDetailsRow[]
  readonly formal: readonly ObservationDetailsRow[]
}

type RunExportInput = RunExportBody & { readonly runId: string }

function requestView(row: ObservationDetailsRow, phase: RunRequestPhase, attribution: AttributedObservation | null): TestRunRequestView {
  if (row.runId === null) {
    throw new Error('Run report observation is missing runId')
  }
  return {
    id: row.id,
    runId: row.runId,
    phase,
    sequence: row.sequence,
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
    statusCode: row.statusCode,
    succeeded: row.succeeded,
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    concurrency: row.concurrency,
    errorCode: row.errorCode,
    attribution: phase === 'formal' ? attribution : null,
    details: observationApiDetails(row),
  }
}

function phaseCounts(rows: readonly PhaseRow[]): PhaseCounts {
  const baselineRequestCount = rows.filter((row) => row.phase === 'baseline').length
  const warmupRequestCount = rows.filter((row) => row.phase === 'warmup').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: baselineRequestCount + warmupRequestCount + formalRequestCount,
    formalRequestCount,
    baselineRequestCount,
    warmupRequestCount,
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

function durationEstimateText(unit: ObservationAttributionUnit): string {
  const estimate = unit.result.gatewayLatency
  if (estimate === null) return '-'
  const interval = estimate.lowerMilliseconds === null || estimate.upperMilliseconds === null
    ? 'CI 不可用'
    : `95% CI ${estimate.lowerMilliseconds.toFixed(2)} ~ ${estimate.upperMilliseconds.toFixed(2)} ms`
  return `${estimate.estimateMilliseconds.toFixed(2)} ms（${interval}；正式 n=${estimate.sampleSize}，基线 n=${estimate.baselineSampleSize}）`
}

function validityLabel(value: ObservationAttributionUnit['result']['validity']): string {
  if (value === 'valid') return '有效'
  if (value === 'degraded') return '降级'
  return '无效'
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
  if (reason === 'throughput_drop') return '吞吐速度下降'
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
    markdownRow('基础探测', run.baselineRequestCount),
    markdownRow('预热请求', run.warmupRequestCount),
    markdownRow('正式请求', run.formalRequestCount),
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
    markdownRow('预热请求', execution.warmupRequests),
    markdownRow('响应方式', request.streaming ? 'SSE 流式' : 'JSON 非流式'),
    '',
    '## 网关归因',
    '',
    '归因只读取实际执行的不可变 SimulationPlan 与观测事实，不读取任务配置中的期望值。',
    '',
    '### 归因摘要',
    '',
    '| 项目 | 均值 / P50 / P95 |',
    '| --- | --- |',
    markdownRow('有效性', validityLabel(attribution.validity)),
    markdownRow('无效或降级原因', summaryReasonsText(attribution)),
    markdownRow('带符号网关延迟', durationDistributionText(attribution.gatewayLatency)),
    markdownRow('生成速度损失', ratioDistributionText(attribution.generationSpeedLoss)),
    markdownRow('吞吐速度损失', ratioDistributionText(attribution.throughputSpeedLoss)),
    markdownRow(
      '实际计划均值',
      `延迟 ${decimalMetric(attribution.plan.latencyAverageMilliseconds, ' ms')}，生成速度 ${decimalMetric(attribution.plan.generationSpeedAverage, planSpeedSuffix)}，吞吐速度 ${decimalMetric(attribution.plan.throughputSpeedAverage, planSpeedSuffix)}`,
    ),
    markdownRow('方法版本', attribution.methodologyVersion ?? '-'),
    '',
  ]
  if (units.length === 0) {
    lines.push('当前没有可归因的正式请求。', '')
  } else {
    lines.push(
      '### 实验单元',
      '',
      '| 实验单元 | 阶段与语义请求 | 状态 | 带符号网关延迟与 95% CI | 生成速度损失 | 吞吐速度损失 | 样本 | 原因 | 方法版本 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...units.map((unit) => [
        '|',
        markdownCell(unit.key),
        '|',
        markdownCell(unitContextText(unit)),
        '|',
        validityLabel(unit.result.validity),
        '|',
        markdownCell(durationEstimateText(unit)),
        '|',
        percentMetric(unit.result.speedLoss.generation?.estimate ?? null),
        '|',
        percentMetric(unit.result.speedLoss.throughput?.estimate ?? null),
        '|',
        `正式 ${unit.result.counts.formalUsable}/${unit.result.counts.formalTotal}，基线 ${unit.result.counts.baselineUsable}/${unit.result.counts.baselineTotal}`,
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
    '### 测量仪器健康',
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
      optionalPercent(unit.instrumentHealth.metrics.cpuPercent),
      '|',
      optionalPercent(unit.instrumentHealth.metrics.memoryUsedRatio),
      '|',
      markdownCell(instrumentHealthReasonsText(unit)),
      '|',
    ].join(' ')),
    '',
    `- 健康策略版本：${units[0]?.instrumentHealth.policyVersion ?? '-'}`,
    '- 仪器样本与实验单元按请求上下文或时间窗口匹配；事件循环、定时漂移、队列溢出或写入失败会降低归因可信度。',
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
    '### 基础探测与端到端耗时',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('基础探测 P50 / P95', `${metric(summary.baselineP50Milliseconds)} / ${metric(summary.baselineP95Milliseconds)} ms`),
    markdownRow('基础探测失败率', percentMetric(summary.baselineErrorRate)),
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
      `- 峰值吞吐速度：${metric(summary.turbo.peakThroughputSpeed, ` ${measurement.usageLabel}/s`)}`,
      `- 停止原因：${turboStopReasonLabel(summary.turbo.stopReason)}`,
      '',
      '| 并发 | 成功 / 总数 | 吞吐速度均值 | 请求吞吐 | 状态 |',
      '| --- | --- | --- | --- | --- |',
      ...summary.turbo.stages.map((stage) => {
        const status = !stage.complete
          ? '运行中'
          : stage.failed > 0
            ? '有失败'
            : '正常'
        return `| ${stage.concurrency} | ${stage.success} / ${stage.total} | ${metric(stage.throughputSpeedAverage, ` ${measurement.usageLabel}/s`)} | ${metric(stage.requestsPerSecond, ' req/s')} | ${status} |`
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
    'gatewayLatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - baselineMeanMilliseconds',
    'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    'baselineMeanMilliseconds = mean(matching baseline totalDurationMilliseconds in the same experiment unit)',
    '```',
    '',
    '- 实验单元按阶段、并发、连接方式、协议、方法、路径、流式方式与语义请求摘要 `requestDigest` 分组；批次标识不参与分组。',
    '- 每个正式请求都减去同一实验单元内匹配基础探测的均值；基础探测与正式请求使用同一协议接口，基础探测通过 `x-mimicai-baseline: 1` 请求头立即返回最小合法响应。',
    '- 网关延迟与速度损失保留正负号。正延迟表示网关增加耗时，负延迟表示实测快于模拟服务与基础探测之和；正速度损失表示变慢，负速度损失表示变快。',
    '- 网关延迟与速度损失均给出 95% 置信区间。至少需要 3 条可用正式样本和 3 条匹配基础样本；样本不足或计划关联无效时标记为无效，不会截断为零。',
    '- 预热请求会逐条保存，但不参与正式请求统计和归因。',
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
    case 'comparisonBaselineMeanMilliseconds':
      return attribution?.baselineMeanMilliseconds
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
    'latencyMilliseconds',
    'totalDurationMilliseconds',
    'inputUnits',
    'outputUnits',
    'generationSpeed',
    'throughputSpeed',
    'attributionUnitKey',
    'plannedLatencyMilliseconds',
    'plannedGenerationSpeed',
    'plannedThroughputSpeed',
    'comparisonBaselineMeanMilliseconds',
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
  async function requestCounts(runIds: string[]): Promise<Map<string, PhaseCounts>> {
    if (runIds.length === 0) return new Map()
    const groups = await db.observation.groupBy({
      by: ['runId', 'phase'],
      where: { runId: { in: runIds } },
      _count: { _all: true },
    })
    const result = new Map<string, PhaseCounts>()
    for (const group of groups) {
      if (group.runId === null) continue
      const counts = result.get(group.runId) ?? {
        requestCount: 0,
        formalRequestCount: 0,
        baselineRequestCount: 0,
        warmupRequestCount: 0,
      }
      const count = group._count._all
      counts.requestCount += count
      if (group.phase === 'Baseline') counts.baselineRequestCount += count
      else if (group.phase === 'Warmup') counts.warmupRequestCount += count
      else counts.formalRequestCount += count
      result.set(group.runId, counts)
    }
    return result
  }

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
              baselineRequestCount: run.listProjection.baselineRequestCount,
              warmupRequestCount: run.listProjection.warmupRequestCount,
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
        baselineRequestCount: projection.baselineRequestCount,
        warmupRequestCount: projection.warmupRequestCount,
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

  async function getRun(runId: string): Promise<TestRunDetail> {
    const run = await requireRun(runId)
    const environment = RunEnvironmentSchema.parse(run.environment)
    const experimentSpecification = experimentSpecificationViewOf(run.experimentSpecification)
    const [groupedMetrics, countsByRun, analysis, baseline, warmup, formal] = await Promise.all([
      metricRowsForRuns(db, [runId]),
      requestCounts([runId]),
      refreshRunAnalysis(db, runId),
      db.observation.findMany({
        where: { runId, phase: 'Baseline' },
        include: observationDetailsInclude,
        orderBy: { sequence: 'asc' },
        take: BASELINE_PREVIEW_LIMIT,
      }),
      db.observation.findMany({
        where: { runId, phase: 'Warmup' },
        include: observationDetailsInclude,
        orderBy: { sequence: 'desc' },
        take: WARMUP_PREVIEW_LIMIT,
      }),
      db.observation.findMany({
        where: { runId, phase: 'Formal' },
        include: observationDetailsInclude,
        orderBy: { sequence: 'desc' },
        take: PREVIEW_LIMIT,
      }),
    ])
    const metrics = groupedMetrics.get(runId) ?? []
    const counts = countsByRun.get(runId) ?? {
      requestCount: 0,
      formalRequestCount: 0,
      baselineRequestCount: 0,
      warmupRequestCount: 0,
    }
    const previewRows = [
      ...baseline.map((row) => requestView(row, 'baseline', null)),
      ...warmup.map((row) => requestView(row, 'warmup', null)),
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
    }
  }

  async function allRequestSources(runId: string): Promise<RequestSources> {
    const rows = await db.observation.findMany({
      where: {
        runId,
        phase: { in: ['Baseline', 'Warmup', 'Formal'] },
      },
      include: observationDetailsInclude,
      orderBy: { sequence: 'asc' },
    })
    return {
      baseline: rows.filter((row) => row.phase === 'Baseline'),
      warmup: rows.filter((row) => row.phase === 'Warmup'),
      formal: rows.filter((row) => row.phase === 'Formal'),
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
    const [sources, analysis] = await Promise.all([
      allRequestSources(body.runId),
      refreshRunAnalysis(db, body.runId),
    ])
    const rows = [
      ...sources.baseline.map((row) => requestView(row, 'baseline', null)),
      ...sources.warmup.map((row) => requestView(row, 'warmup', null)),
      ...sources.formal.map((row) => requestView(
        row,
        'formal',
        analysis.observations.get(row.id) ?? null,
      )),
    ]
    const metrics = metricRowsByRun([
      ...sources.baseline,
      ...sources.warmup,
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
    exportRun,
    async dispose() {},
  }
}

export const reportService = defineService({
  name: 'report',
  uses: [databaseStore] as const,
  create: (ctx) => createReportService(ctx.stores.database),
})
