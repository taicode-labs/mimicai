import { UserError } from '@errors'
import {
  type RunRequestMetricRow,
  type RunSummaryMetrics,
  summarizeRunRequests,
} from '@helpers/benchmark'
import {
  analyzeObservations,
  type AttributedObservation,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
  type ObservationAttributionUnit,
} from '@modules/measurement'
import { parseRunConfig } from '@modules/runner/config'
import type { RunConfig, RunStatus, RunTrigger } from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import { getBuiltinProtocol } from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type {
  QueryTestRunBody,
  RunExportBody,
  TestRunDetail,
  TestRunRequestView,
  TestRunView,
} from './schema'

export type ReportService = ReturnType<typeof createReportService>

const PREVIEW_LIMIT = 500
const BASELINE_PREVIEW_LIMIT = 200
const WARMUP_PREVIEW_LIMIT = 100
const PHASE_ORDER = { baseline: 0, warmup: 1, test: 2 } as const

interface RequestViewSource {
  readonly id: string
  readonly runId: string
  readonly sequence: number
  readonly offsetMs: number
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly method: string
  readonly path: string
  readonly protocol: string | null
  readonly model: string | null
  readonly streaming: boolean
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly totalMs: number
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly concurrency?: number | null
  readonly errorCode: string | null
  readonly details: Prisma.JsonValue | null
}

interface MetricSource {
  readonly id: string
  readonly protocol: string | null
  readonly streaming: boolean
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly totalMs: number
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly concurrency?: number | null
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly details: Prisma.JsonValue | null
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

interface RunRequestGroup {
  runId: string
  _count: { _all: number }
}

interface RunViewSource {
  id: string
  taskId: string | null
  taskName: string
  trigger: RunTrigger
  status: RunStatus
  startedTime: Date | null
  finishedTime: Date | null
  environment: Prisma.JsonValue
  errorMessage: string | null
  createdTime: Date
}

interface RequestSources {
  readonly baseline: readonly RequestViewSource[]
  readonly warmup: readonly RequestViewSource[]
  readonly test: readonly RequestViewSource[]
}

type RunExportInput = RunExportBody & { readonly runId: string }

function jsonRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function requestView(row: RequestViewSource, phase: 'baseline' | 'warmup' | 'test', attribution: AttributedObservation | null): TestRunRequestView {
  return {
    id: row.id,
    runId: row.runId,
    phase,
    sequence: row.sequence,
    offsetMs: row.offsetMs,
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
    ok: row.ok,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalMs,
    inputUnits: row.inputUnits ?? null,
    outputUnits: row.outputUnits ?? null,
    generationSpeed: row.generationSpeed ?? null,
    throughputSpeed: row.throughputSpeed ?? null,
    concurrency: row.concurrency ?? null,
    errorCode: row.errorCode,
    attribution: phase === 'test' ? attribution : null,
    details: jsonRecord(row.details),
  }
}

function metricRowOf(row: MetricSource, phase: 'baseline' | 'warmup' | 'test'): RunRequestMetricRow {
  return {
    id: row.id,
    phase,
    protocol: row.protocol,
    streaming: row.streaming,
    ok: row.ok,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalMs,
    inputUnits: row.inputUnits ?? null,
    outputUnits: row.outputUnits ?? null,
    generationSpeed: row.generationSpeed ?? null,
    throughputSpeed: row.throughputSpeed ?? null,
    concurrency: row.concurrency ?? null,
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
    details: row.details,
  }
}

function analysisOf(rows: readonly RunRequestMetricRow[]): ObservationAnalysis {
  const observationRows: ObservationAnalysisRow[] = []
  for (const row of rows) {
    if (row.phase !== 'baseline' && row.phase !== 'test') continue
    observationRows.push({
      id: row.id,
      kind: row.phase === 'baseline' ? 'baseline' : 'formal',
      ok: row.ok,
      protocol: row.protocol,
      streaming: row.streaming,
      latencyMs: row.latencyMs,
      totalDurationMs: row.totalDurationMs,
      generationSpeed: row.generationSpeed,
      throughputSpeed: row.throughputSpeed,
      inputUnits: row.inputUnits,
      outputUnits: row.outputUnits,
      details: row.details,
    })
  }
  return analyzeObservations(observationRows)
}

function summarizeFor(config: RunConfig, rows: readonly RunRequestMetricRow[], analysis: ObservationAnalysis): RunSummaryMetrics {
  return summarizeRunRequests(rows, {
    turbo: config.turbo,
    turboRequestsPerStage: config.requestsPerStage,
    attribution: {
      units: analysis.units,
    },
  })
}

function phaseCounts(rows: readonly PhaseRow[]): PhaseCounts {
  const baselineRequestCount = rows.filter((row) => row.phase === 'baseline').length
  const warmupRequestCount = rows.filter((row) => row.phase === 'warmup').length
  const formalRequestCount = rows.filter((row) => row.phase === 'test').length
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

function durationEstimateText(unit: ObservationAttributionUnit): string {
  const estimate = unit.result.gatewayLatency
  if (estimate === null) return '-'
  const interval = estimate.lowerMs === null || estimate.upperMs === null
    ? 'CI 不可用'
    : `95% CI ${estimate.lowerMs.toFixed(2)} ~ ${estimate.upperMs.toFixed(2)} ms`
  return `${estimate.estimateMs.toFixed(2)} ms（${interval}；正式 n=${estimate.sampleSize}，基线 n=${estimate.baselineSampleSize}）`
}

function validityLabel(value: ObservationAttributionUnit['result']['validity']): string {
  if (value === 'valid') return '有效'
  if (value === 'degraded') return '降级'
  return '无效'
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

function runTriggerLabel(trigger: RunTrigger): string {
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

function createMarkdown(run: TestRunView, summary: RunSummaryMetrics): string {
  const config = run.config
  const gateway = `${config.gatewayName} (${config.gatewayBaseUrl})`
  const measurement = measurementOf(config.protocol)
  const latencyLabel = config.streaming
    ? measurement.streamingLatencyLabel
    : measurement.latencyLabel
  const units = summary.attribution.units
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
    markdownRow('协议', config.protocol ?? '-'),
    markdownRow('模型', config.model ?? '-'),
    markdownRow('请求路径', config.path ?? '-'),
    markdownRow('测试数据', config.cassetteName ?? '通用 Prompt'),
    markdownRow('时延预设', config.timingProfileName ?? '自定义'),
    markdownRow('计量单位', `${measurement.usageLabel} (${measurement.usageUnit})`),
    markdownRow('负载模式', config.turbo === true ? 'Turbo 阶梯压测' : '固定并发'),
    markdownRow(config.turbo ? '起始并发' : '并发', config.concurrency),
    ...(config.turbo ? [markdownRow('每级请求数', config.requestsPerStage)] : []),
    markdownRow('预热请求', config.warmupRequests),
    markdownRow('响应方式', config.streaming ? 'SSE 流式' : 'JSON 非流式'),
    '',
    '## 网关归因',
    '',
    '归因只读取实际执行的不可变 SimulationPlan 与观测事实，不读取任务配置中的期望值。',
    '',
  ]
  if (units.length === 0) {
    lines.push('当前没有可归因的正式请求。', '')
  } else {
    lines.push(
      '| 实验单元 | 阶段与请求形状 | 状态 | 带符号网关延迟与 95% CI | 生成速度损失 | 吞吐速度损失 | 样本 | 原因 | 方法版本 |',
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
    '## 指标明细',
    '',
    '### 请求执行',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('执行耗时', metric(summary.durationMs, ' ms')),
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
    markdownRow('平均延迟', metric(summary.latencyAvgMs, ' ms')),
    markdownRow('P50', metric(summary.latencyP50Ms, ' ms')),
    markdownRow('P90', metric(summary.latencyP90Ms, ' ms')),
    markdownRow('P95', metric(summary.latencyP95Ms, ' ms')),
    markdownRow('P99', metric(summary.latencyP99Ms, ' ms')),
    markdownRow('最大值', metric(summary.latencyMaxMs, ' ms')),
    '',
    '### 基础探测与端到端耗时',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('基础探测 P50 / P95', `${metric(summary.baselineP50Ms)} / ${metric(summary.baselineP95Ms)} ms`),
    markdownRow('基础探测失败率', percentMetric(summary.baselineErrorRate)),
    markdownRow('端到端总耗时 P50 / P95 / P99', `${metric(summary.totalDurationP50Ms)} / ${metric(summary.totalDurationP95Ms)} / ${metric(summary.totalDurationP99Ms)} ms`),
    '',
    '### 生成速度与吞吐速度',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('生成速度平均 / P50', `${metric(summary.generationSpeedAvg)} / ${metric(summary.generationSpeedP50)} ${measurement.usageLabel}/s`),
    markdownRow('吞吐速度平均 / P50', `${metric(summary.throughputSpeedAvg)} / ${metric(summary.throughputSpeedP50)} ${measurement.usageLabel}/s`),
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
        return `| ${stage.concurrency} | ${stage.success} / ${stage.total} | ${metric(stage.throughputSpeedAvg, ` ${measurement.usageLabel}/s`)} | ${metric(stage.requestsPerSecond, ' req/s')} | ${status} |`
      }),
      '',
    )
  }
  lines.push(
    '## 计算口径',
    '',
    '```text',
    'streaming plannedLatencyMs = plan.timing.latencyMs',
    'nonStreaming plannedLatencyMs = plan.timing.totalDurationMs',
    'gatewayLatencyMs = observedLatencyMs - plannedLatencyMs - baselineMeanMs',
    'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    'baselineMeanMs = mean(matching baseline totalDurationMs in the same experiment unit)',
    '```',
    '',
    '- 实验单元按阶段、并发、连接方式、协议、方法、路径、流式方式与请求形状摘要分组；批次标识不参与分组。',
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
    case 'plannedLatencyMs':
      return attribution?.plannedLatencyMs
    case 'plannedGenerationSpeed':
      return attribution?.plannedGenerationSpeed
    case 'plannedThroughputSpeed':
      return attribution?.plannedThroughputSpeed
    case 'comparisonBaselineMeanMs':
      return attribution?.baselineMeanMs
    case 'gatewayLatencyMs':
      return attribution?.gatewayLatencyMs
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

function createCsv(rows: readonly TestRunRequestView[], usageUnit: string): string {
  const headers = [
    'phase',
    'sequence',
    'offsetMs',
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
    'ok',
    'latencyMs',
    'totalDurationMs',
    'inputUnits',
    'outputUnits',
    'generationSpeed',
    'throughputSpeed',
    'attributionUnitKey',
    'plannedLatencyMs',
    'plannedGenerationSpeed',
    'plannedThroughputSpeed',
    'comparisonBaselineMeanMs',
    'gatewayLatencyMs',
    'generationSpeedLoss',
    'throughputSpeedLoss',
    'planAssociationValid',
    'attributionValidity',
    'attributionValidityReasons',
    'methodologyVersion',
    'errorCode',
    'details',
    'usageUnit',
  ] as const
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => {
      if (key === 'usageUnit') return csvCell(usageUnit)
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
  async function metricRows(runIds: string[]): Promise<Map<string, RunRequestMetricRow[]>> {
    if (runIds.length === 0) return new Map()
    const [baseline, warmup, test] = await Promise.all([
      db.testRunBaselineRequest.findMany({
        where: { runId: { in: runIds } },
        select: {
          runId: true,
          id: true,
          protocol: true,
          streaming: true,
          ok: true,
          latencyMs: true,
          totalMs: true,
          startedTime: true,
          finishedTime: true,
          details: true,
        },
      }),
      db.testRunWarmupRequest.findMany({
        where: { runId: { in: runIds } },
        select: {
          runId: true,
          id: true,
          protocol: true,
          streaming: true,
          ok: true,
          latencyMs: true,
          totalMs: true,
          inputUnits: true,
          outputUnits: true,
          generationSpeed: true,
          throughputSpeed: true,
          startedTime: true,
          finishedTime: true,
          details: true,
        },
      }),
      db.testRunTestRequest.findMany({
        where: { runId: { in: runIds } },
        select: {
          runId: true,
          id: true,
          protocol: true,
          streaming: true,
          ok: true,
          latencyMs: true,
          totalMs: true,
          inputUnits: true,
          outputUnits: true,
          generationSpeed: true,
          throughputSpeed: true,
          concurrency: true,
          startedTime: true,
          finishedTime: true,
          details: true,
        },
      }),
    ])
    const rows: Array<RunRequestMetricRow & { readonly runId: string }> = [
      ...baseline.map((row) => ({
        ...metricRowOf(row, 'baseline'),
        runId: row.runId,
      })),
      ...warmup.map((row) => ({
        ...metricRowOf(row, 'warmup'),
        runId: row.runId,
      })),
      ...test.map((row) => ({
        ...metricRowOf(row, 'test'),
        runId: row.runId,
      })),
    ]
    const grouped = new Map<string, RunRequestMetricRow[]>()
    for (const row of rows) {
      const list = grouped.get(row.runId) ?? []
      list.push(row)
      grouped.set(row.runId, list)
    }
    return grouped
  }

  async function requestCounts(runIds: string[]): Promise<Map<string, PhaseCounts>> {
    if (runIds.length === 0) return new Map()
    const [baseline, warmup, test] = await Promise.all([
      db.testRunBaselineRequest.groupBy({
        by: ['runId'],
        where: { runId: { in: runIds } },
        _count: { _all: true },
      }),
      db.testRunWarmupRequest.groupBy({
        by: ['runId'],
        where: { runId: { in: runIds } },
        _count: { _all: true },
      }),
      db.testRunTestRequest.groupBy({
        by: ['runId'],
        where: { runId: { in: runIds } },
        _count: { _all: true },
      }),
    ])
    const result = new Map<string, PhaseCounts>()
    const apply = (group: RunRequestGroup, field: 'baselineRequestCount' | 'warmupRequestCount' | 'formalRequestCount') => {
      const counts = result.get(group.runId) ?? {
        requestCount: 0,
        formalRequestCount: 0,
        baselineRequestCount: 0,
        warmupRequestCount: 0,
      }
      const count = group._count._all
      counts.requestCount += count
      counts[field] = count
      result.set(group.runId, counts)
    }
    for (const group of baseline) apply(group, 'baselineRequestCount')
    for (const group of warmup) apply(group, 'warmupRequestCount')
    for (const group of test) apply(group, 'formalRequestCount')
    return result
  }

  function viewOf(run: RunViewSource, config: RunConfig, summary: RunSummaryMetrics, counts: PhaseCounts): TestRunView {
    return {
      id: run.id,
      taskId: run.taskId,
      taskName: run.taskName,
      gatewayId: config.gatewayId,
      gatewayName: config.gatewayName,
      trigger: run.trigger,
      status: run.status,
      startedTime: run.startedTime?.toISOString() ?? null,
      finishedTime: run.finishedTime?.toISOString() ?? null,
      config,
      summary,
      errorMessage: run.errorMessage,
      createdTime: run.createdTime.toISOString(),
      ...counts,
    }
  }

  async function listRuns(
    options: QueryTestRunBody,
  ): Promise<{ total: number; list: TestRunView[] }> {
    const where: Prisma.ExperimentRunWhereInput = {
      ...(options.filter.taskId === undefined ? {} : { taskId: options.filter.taskId }),
      ...(options.filter.gatewayId === undefined
        ? {}
        : {
            experimentSpec: {
              gatewayEndpoint: { gatewayId: options.filter.gatewayId },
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
        },
      }),
    ])
    const ids = runs.map((run) => run.id)
    const [counts, groupedRows] = await Promise.all([requestCounts(ids), metricRows(ids)])
    const list = runs.map((run) => {
      const config = parseRunConfig(run.environment)
      const rows = groupedRows.get(run.id) ?? []
      const analysis = analysisOf(rows)
      return viewOf(run, config, summarizeFor(config, rows, analysis), counts.get(run.id) ?? {
        requestCount: 0,
        formalRequestCount: 0,
        baselineRequestCount: 0,
        warmupRequestCount: 0,
      })
    })
    return { total, list }
  }

  async function requireRun(runId: string) {
    const run = await db.experimentRun.findUnique({ where: { id: runId } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    return run
  }

  async function getRun(runId: string): Promise<TestRunDetail> {
    const run = await requireRun(runId)
    const config = parseRunConfig(run.environment)
    const [groupedMetrics, countsByRun, baseline, warmup, test] = await Promise.all([
      metricRows([runId]),
      requestCounts([runId]),
      db.testRunBaselineRequest.findMany({
        where: { runId },
        orderBy: { sequence: 'asc' },
        take: BASELINE_PREVIEW_LIMIT,
      }),
      db.testRunWarmupRequest.findMany({
        where: { runId },
        orderBy: { sequence: 'desc' },
        take: WARMUP_PREVIEW_LIMIT,
      }),
      db.testRunTestRequest.findMany({
        where: { runId },
        orderBy: { sequence: 'desc' },
        take: PREVIEW_LIMIT,
      }),
    ])
    const metrics = groupedMetrics.get(runId) ?? []
    const analysis = analysisOf(metrics)
    const counts = countsByRun.get(runId) ?? {
      requestCount: 0,
      formalRequestCount: 0,
      baselineRequestCount: 0,
      warmupRequestCount: 0,
    }
    const previewRows = [
      ...baseline.map((row) => requestView(row, 'baseline', null)),
      ...warmup.map((row) => requestView(row, 'warmup', null)),
      ...test.map((row) => requestView(
        row,
        'test',
        analysis.observations.get(row.id) ?? null,
      )),
    ]
      .sort((left, right) => (
        new Date(left.startedTime).getTime() - new Date(right.startedTime).getTime()
        || PHASE_ORDER[left.phase] - PHASE_ORDER[right.phase]
        || left.sequence - right.sequence
      ))
    return {
      ...viewOf(run, config, summarizeFor(config, metrics, analysis), counts),
      requests: previewRows,
    }
  }

  async function allRequestSources(runId: string): Promise<RequestSources> {
    const [baseline, warmup, test] = await Promise.all([
      db.testRunBaselineRequest.findMany({ where: { runId }, orderBy: { sequence: 'asc' } }),
      db.testRunWarmupRequest.findMany({ where: { runId }, orderBy: { sequence: 'asc' } }),
      db.testRunTestRequest.findMany({ where: { runId }, orderBy: { sequence: 'asc' } }),
    ])
    return { baseline, warmup, test }
  }

  async function exportRun(body: RunExportInput): Promise<{
    filename: string
    contentType: string
    content: string
  }> {
    const run = await requireRun(body.runId)
    const config = parseRunConfig(run.environment)
    const sources = await allRequestSources(body.runId)
    const metrics = [
      ...sources.baseline.map((row) => metricRowOf(row, 'baseline')),
      ...sources.warmup.map((row) => metricRowOf(row, 'warmup')),
      ...sources.test.map((row) => metricRowOf(row, 'test')),
    ]
    const analysis = analysisOf(metrics)
    const rows = [
      ...sources.baseline.map((row) => requestView(row, 'baseline', null)),
      ...sources.warmup.map((row) => requestView(row, 'warmup', null)),
      ...sources.test.map((row) => requestView(
        row,
        'test',
        analysis.observations.get(row.id) ?? null,
      )),
    ]
    const summary = summarizeFor(config, metrics, analysis)
    const view = viewOf(run, config, summary, phaseCounts(rows))
    const suffix = run.id.slice(0, 8)
    if (body.format === 'csv') {
      return {
        filename: `mimicai-report-${suffix}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: createCsv(rows, measurementOf(config.protocol).usageUnit),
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
