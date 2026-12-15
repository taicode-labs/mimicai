import { UserError } from '@errors'
import { type RunRequestMetricRow, type RunSummaryMetrics,summarizeRunRequests } from '@helpers/benchmark'
import { parseRunConfig } from '@modules/runner/config'
import type { RunConfig, RunStatus, RunTrigger } from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type {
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

function expectedOf(config: RunConfig): {
  readonly latencyMs: number
  readonly generationSpeed: number
  readonly turbo: boolean
  readonly turboRequestsPerStage: number
} {
  return {
    latencyMs: config.expectedLatencyMs,
    generationSpeed: config.expectedGenerationSpeed,
    turbo: config.turbo,
    turboRequestsPerStage: config.requestsPerStage,
  }
}

function jsonRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function requestView(row: {
  id: string
  runId: string
  phase: string
  sequence: number
  offsetMs: number
  startedTime: Date
  finishedTime: Date
  method: string
  path: string
  protocol: string | null
  model: string | null
  streaming: boolean
  requestBytes: number
  responseBytes: number
  statusCode: number | null
  ok: boolean
  latencyMs: number | null
  expectedLatencyMs: number | null
  expectedLatencyJitter: number | null
  expectedGenerationSpeed: number | null
  expectedGenerationSpeedJitter: number | null
  baselineLatencyMs: number | null
  gatewayLatencyMs: number | null
  totalMs: number
  inputTokens: number | null
  outputTokens: number | null
  generationSpeed: number | null
  throughputSpeed: number | null
  concurrency: number | null
  errorCode: string | null
  details: Prisma.JsonValue | null
}): TestRunRequestView {
  return {
    ...row,
    phase: row.phase === 'baseline' || row.phase === 'warmup' ? row.phase : 'test',
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    details: jsonRecord(row.details),
  }
}

function phaseCounts(rows: readonly { phase: string }[]): {
  requestCount: number
  formalRequestCount: number
  baselineRequestCount: number
  warmupRequestCount: number
} {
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

function createMarkdown(run: TestRunView, summary: RunSummaryMetrics): string {
  const config = run.config
  const gateway = `${config.gatewayName} (${config.gatewayBaseUrl})`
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
    markdownRow('期望延迟', metric(summary.expectedLatencyMs, ' ms')),
    markdownRow('期望生成速度', metric(summary.expectedGenerationSpeed, ' tok/s')),
    markdownRow('负载模式', config.turbo === true ? 'Turbo 阶梯压测' : '固定并发'),
    markdownRow(config.turbo ? '起始并发' : '并发', config.concurrency),
    ...(config.turbo ? [markdownRow('每级请求数', config.requestsPerStage)] : []),
    markdownRow('预热请求', config.warmupRequests),
    markdownRow('响应方式', config.streaming ? 'SSE 流式' : 'JSON 非流式'),
    '',
    '## 指标明细',
    '',
    '### 请求执行',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('正式请求成功 / 总数', `${summary.success} / ${summary.total}`),
    markdownRow('失败率', `${(summary.errorRate * 100).toFixed(2)}%`),
    markdownRow('执行耗时', metric(summary.durationMs, ' ms')),
    markdownRow('请求吞吐', metric(summary.requestsPerSecond, ' req/s')),
    markdownRow('输入 Tokens', summary.inputTokens),
    markdownRow('输出 Tokens', summary.outputTokens),
    markdownRow('总 Tokens', summary.totalTokens),
    '',
    '### 网关真实延迟',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('网关真实延迟平均 / P50 / P95', `${metric(summary.gatewayLatencyAvgMs)} / ${metric(summary.gatewayLatencyP50Ms)} / ${metric(summary.gatewayLatencyP95Ms)} ms`),
    '',
    '### 原始延迟',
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
    markdownRow('基础延迟 P50 / P95', `${metric(summary.baselineP50Ms)} / ${metric(summary.baselineP95Ms)} ms`),
    markdownRow('基础探测失败率', summary.baselineErrorRate === null ? '-' : `${(summary.baselineErrorRate * 100).toFixed(2)}%`),
    markdownRow('端到端总耗时 P50 / P95 / P99', `${metric(summary.totalP50Ms)} / ${metric(summary.totalP95Ms)} / ${metric(summary.totalP99Ms)} ms`),
    '',
    '### 生成速度与吞吐速度',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('生成速度平均 / P50', `${metric(summary.generationSpeedAvg)} / ${metric(summary.generationSpeedP50)} tok/s`),
    markdownRow('吞吐速度平均 / P50', `${metric(summary.throughputSpeedAvg)} / ${metric(summary.throughputSpeedP50)} tok/s`),
  ]
  if (summary.turbo !== null && summary.turbo.enabled) {
    lines.push(
      '## Turbo 阶梯压测',
      '',
      `- 最大稳定并发：${metric(summary.turbo.maxStableConcurrency)}`,
      `- 峰值吞吐速度：${metric(summary.turbo.peakThroughputSpeed, ' tok/s')}`,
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
        return `| ${stage.concurrency} | ${stage.success} / ${stage.total} | ${metric(stage.throughputSpeedAvg, ' tok/s')} | ${metric(stage.requestsPerSecond, ' req/s')} | ${status} |`
      }),
      '',
    )
  }
  lines.push(
    '## 计算口径',
    '',
    '```text',
    'streaming: simulatedLatencyMs = expectedLatencyMs',
    'nonStreaming: simulatedLatencyMs = expectedLatencyMs + outputTokens / expectedGenerationSpeed * 1000',
    'gatewayLatencyMs = max(0, latencyMs - simulatedLatencyMs - baselineP50Ms)',
    'generationSpeed = outputTokens / ((totalMs - latencyMs) / 1000)',
    'throughputSpeed = (inputTokens + outputTokens) / ((totalMs - latencyMs) / 1000)',
    '```',
    '',
    '基础探测复用正式协议接口，通过 `x-mimicai-baseline: 1` 请求头立即返回最小合法响应。',
    '预热请求会逐条保存，但不参与正式请求统计。',
    '',
  )
  return lines.join('\n')
}

function createCsv(rows: readonly TestRunRequestView[]): string {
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
    'expectedLatencyMs',
    'expectedLatencyJitter',
    'expectedGenerationSpeed',
    'expectedGenerationSpeedJitter',
    'baselineLatencyMs',
    'gatewayLatencyMs',
    'totalMs',
    'inputTokens',
    'outputTokens',
    'generationSpeed',
    'throughputSpeed',
    'errorCode',
    'details',
  ] as const
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => csvCell(row[key])).join(',')),
  ]
  return `${lines.join('\n')}\n`
}

export function createReportService(db: Database) {
  async function metricRows(runIds: string[]): Promise<Map<string, RunRequestMetricRow[]>> {
    if (runIds.length === 0) return new Map()
    const rows = await db.testRunRequest.findMany({
      where: { runId: { in: runIds } },
      select: {
        runId: true,
        phase: true,
        ok: true,
        latencyMs: true,
        gatewayLatencyMs: true,
        totalMs: true,
        inputTokens: true,
        outputTokens: true,
        generationSpeed: true,
        throughputSpeed: true,
        concurrency: true,
        startedTime: true,
        finishedTime: true,
      },
    })
    const grouped = new Map<string, RunRequestMetricRow[]>()
    for (const row of rows) {
      const list = grouped.get(row.runId) ?? []
      list.push(row)
      grouped.set(row.runId, list)
    }
    return grouped
  }

  async function requestCounts(runIds: string[]): Promise<Map<string, {
    requestCount: number
    formalRequestCount: number
    baselineRequestCount: number
    warmupRequestCount: number
  }>> {
    if (runIds.length === 0) return new Map()
    const groups = await db.testRunRequest.groupBy({
      by: ['runId', 'phase'],
      where: { runId: { in: runIds } },
      _count: { _all: true },
    })
    const result = new Map<string, {
      requestCount: number
      formalRequestCount: number
      baselineRequestCount: number
      warmupRequestCount: number
    }>()
    for (const group of groups) {
      const counts = result.get(group.runId) ?? {
        requestCount: 0,
        formalRequestCount: 0,
        baselineRequestCount: 0,
        warmupRequestCount: 0,
      }
      const count = group._count._all
      counts.requestCount += count
      if (group.phase === 'baseline') counts.baselineRequestCount = count
      if (group.phase === 'warmup') counts.warmupRequestCount = count
      if (group.phase === 'test') counts.formalRequestCount = count
      result.set(group.runId, counts)
    }
    return result
  }

  function viewOf(
    run: {
      id: string
      taskId: string | null
      taskName: string
      gatewayId: string | null
      gatewayName: string
      trigger: RunTrigger
      status: RunStatus
      startedTime: Date | null
      finishedTime: Date | null
      config: Prisma.JsonValue
      errorMessage: string | null
      createdTime: Date
    },
    summary: RunSummaryMetrics,
    counts: {
      requestCount: number
      formalRequestCount: number
      baselineRequestCount: number
      warmupRequestCount: number
    },
  ): TestRunView {
    return {
      id: run.id,
      taskId: run.taskId,
      taskName: run.taskName,
      gatewayId: run.gatewayId,
      gatewayName: run.gatewayName,
      trigger: run.trigger,
      status: run.status,
      startedTime: run.startedTime?.toISOString() ?? null,
      finishedTime: run.finishedTime?.toISOString() ?? null,
      config: parseRunConfig(run.config),
      summary,
      errorMessage: run.errorMessage,
      createdTime: run.createdTime.toISOString(),
      ...counts,
    }
  }

  async function listRuns(options: {
    limit?: number
    taskId?: string
    gatewayId?: string
    status?: RunStatus
  } = {}): Promise<TestRunView[]> {
    const runs = await db.testRun.findMany({
      where: {
        ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
        ...(options.gatewayId === undefined ? {} : { gatewayId: options.gatewayId }),
        ...(options.status === undefined ? {} : { status: options.status }),
      },
      orderBy: { createdTime: 'desc' },
      take: Math.min(200, Math.max(1, options.limit ?? 50)),
      select: {
        id: true,
        taskId: true,
        taskName: true,
        gatewayId: true,
        gatewayName: true,
        trigger: true,
        status: true,
        startedTime: true,
        finishedTime: true,
        config: true,
        errorMessage: true,
        createdTime: true,
      },
    })
    const ids = runs.map((run) => run.id)
    const [counts, groupedRows] = await Promise.all([requestCounts(ids), metricRows(ids)])
    return runs.map((run) => {
      const config = parseRunConfig(run.config)
      const rows = groupedRows.get(run.id) ?? []
      return viewOf(run, summarizeRunRequests(rows, expectedOf(config)), counts.get(run.id) ?? {
        requestCount: 0,
        formalRequestCount: 0,
        baselineRequestCount: 0,
        warmupRequestCount: 0,
      })
    })
  }

  async function requireRun(runId: string) {
    const run = await db.testRun.findUnique({ where: { id: runId } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    return run
  }

  async function getRun(runId: string): Promise<TestRunDetail> {
    const run = await requireRun(runId)
    const config = parseRunConfig(run.config)
    const [metrics, baseline, warmup, test, counts] = await Promise.all([
      db.testRunRequest.findMany({
        where: { runId },
        select: {
          phase: true,
          ok: true,
          latencyMs: true,
          gatewayLatencyMs: true,
          totalMs: true,
          inputTokens: true,
          outputTokens: true,
          generationSpeed: true,
          throughputSpeed: true,
          concurrency: true,
          startedTime: true,
          finishedTime: true,
        },
      }),
      db.testRunRequest.findMany({
        where: { runId, phase: 'baseline' },
        orderBy: { sequence: 'asc' },
        take: BASELINE_PREVIEW_LIMIT,
      }),
      db.testRunRequest.findMany({
        where: { runId, phase: 'warmup' },
        orderBy: { sequence: 'desc' },
        take: WARMUP_PREVIEW_LIMIT,
      }),
      db.testRunRequest.findMany({
        where: { runId, phase: 'test' },
        orderBy: { sequence: 'desc' },
        take: PREVIEW_LIMIT,
      }),
      db.testRunRequest.groupBy({
        by: ['phase'],
        where: { runId },
        _count: { _all: true },
      }),
    ])
    const previewRows = [...baseline, ...warmup, ...test]
      .map(requestView)
      .sort((left, right) => (
        new Date(left.startedTime).getTime() - new Date(right.startedTime).getTime()
        || PHASE_ORDER[left.phase] - PHASE_ORDER[right.phase]
        || left.sequence - right.sequence
      ))
    const countMap = new Map(counts.map((group) => [group.phase, group._count._all]))
    const baselineRequestCount = countMap.get('baseline') ?? 0
    const warmupRequestCount = countMap.get('warmup') ?? 0
    const formalRequestCount = countMap.get('test') ?? 0
    return {
      ...viewOf(run, summarizeRunRequests(metrics, expectedOf(config)), {
        requestCount: baselineRequestCount + warmupRequestCount + formalRequestCount,
        formalRequestCount,
        baselineRequestCount,
        warmupRequestCount,
      }),
      requests: previewRows,
    }
  }

  async function allRequests(runId: string): Promise<TestRunRequestView[]> {
    const [baseline, warmup, test] = await Promise.all([
      db.testRunRequest.findMany({ where: { runId, phase: 'baseline' }, orderBy: { sequence: 'asc' } }),
      db.testRunRequest.findMany({ where: { runId, phase: 'warmup' }, orderBy: { sequence: 'asc' } }),
      db.testRunRequest.findMany({ where: { runId, phase: 'test' }, orderBy: { sequence: 'asc' } }),
    ])
    return [...baseline, ...warmup, ...test].map(requestView)
  }

  async function exportRun(body: RunExportBody): Promise<{
    filename: string
    contentType: string
    content: string
  }> {
    const run = await requireRun(body.runId)
    const rows = await allRequests(body.runId)
    const config = parseRunConfig(run.config)
    const metrics = rows.map((row) => ({
      phase: row.phase,
      ok: row.ok,
      latencyMs: row.latencyMs,
      gatewayLatencyMs: row.gatewayLatencyMs,
      totalMs: row.totalMs,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      generationSpeed: row.generationSpeed,
      throughputSpeed: row.throughputSpeed,
      concurrency: row.concurrency,
      startedTime: new Date(row.startedTime),
      finishedTime: new Date(row.finishedTime),
    }))
    const summary = summarizeRunRequests(metrics, expectedOf(config))
    const view = viewOf(run, summary, phaseCounts(rows))
    const suffix = run.id.slice(0, 8)
    if (body.format === 'csv') {
      return {
        filename: `mimicai-report-${suffix}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: createCsv(rows),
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
