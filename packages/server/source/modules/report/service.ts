import { UserError } from '@errors'
import { type RunRequestMetricRow, type RunSummaryMetrics,summarizeRunRequests } from '@helpers/benchmark'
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

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function numberFrom(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function expectedOf(config: Record<string, unknown>): {
  readonly latencyMs: number
  readonly generationSpeed: number
} {
  return {
    latencyMs: numberFrom(config.expectedLatencyMs, 0),
    generationSpeed: numberFrom(config.expectedGenerationSpeed, 1),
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
  expectedGenerationSpeed: number | null
  baselineLatencyMs: number | null
  gatewayLatencyMs: number | null
  totalMs: number
  outputTokens: number | null
  generationSpeed: number | null
  throughputSpeed: number | null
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

function createMarkdown(run: TestRunView, summary: RunSummaryMetrics): string {
  const config = run.config
  const gateway = config.gatewayName === undefined || config.gatewayName === ''
    ? config.targetBaseUrl ?? '-'
    : `${String(config.gatewayName)} (${String(config.gatewayBaseUrl ?? '-')})`
  const lines = [
    `# MimicAI 测试报告：${run.taskName}`,
    '',
    '## 运行概览',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('报告编号', run.id),
    markdownRow('状态', run.status),
    markdownRow('触发方式', run.trigger),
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
    markdownRow('时延预设', config.profileName ?? '自定义'),
    markdownRow('期望延迟', metric(summary.expectedLatencyMs, ' ms')),
    markdownRow('期望生成速度', metric(summary.expectedGenerationSpeed, ' tok/s')),
    markdownRow('并发', config.concurrency ?? '-'),
    markdownRow('预热请求', config.warmupRequests ?? '-'),
    markdownRow('响应方式', config.streaming === true ? 'SSE 流式' : 'JSON 非流式'),
    '',
    '## 关键指标',
    '',
    '| 指标 | 值 |',
    '| --- | --- |',
    markdownRow('正式请求成功 / 总数', `${summary.success} / ${summary.total}`),
    markdownRow('失败率', `${(summary.errorRate * 100).toFixed(2)}%`),
    markdownRow('执行耗时', metric(summary.durationMs, ' ms')),
    markdownRow('请求吞吐', metric(summary.requestsPerSecond, ' req/s')),
    markdownRow('输出 Tokens', summary.outputTokens),
    markdownRow('原始延迟平均 / P50 / P95', `${metric(summary.latencyAvgMs)} / ${metric(summary.latencyP50Ms)} / ${metric(summary.latencyP95Ms)} ms`),
    markdownRow('网关真实延迟平均 / P50 / P95', `${metric(summary.gatewayLatencyAvgMs)} / ${metric(summary.gatewayLatencyP50Ms)} / ${metric(summary.gatewayLatencyP95Ms)} ms`),
    markdownRow('基础延迟 P50 / P95', `${metric(summary.baselineP50Ms)} / ${metric(summary.baselineP95Ms)} ms`),
    markdownRow('基础探测失败率', summary.baselineErrorRate === null ? '-' : `${(summary.baselineErrorRate * 100).toFixed(2)}%`),
    markdownRow('生成速度平均 / P50', `${metric(summary.generationSpeedAvg)} / ${metric(summary.generationSpeedP50)} tok/s`),
    markdownRow('吞吐速度平均 / P50', `${metric(summary.throughputSpeedAvg)} / ${metric(summary.throughputSpeedP50)} tok/s`),
    markdownRow('端到端总耗时 P50 / P95 / P99', `${metric(summary.totalP50Ms)} / ${metric(summary.totalP95Ms)} / ${metric(summary.totalP99Ms)} ms`),
    '',
    '## 延迟校正',
    '',
    '```text',
    'streaming: simulatedLatencyMs = expectedLatencyMs',
    'nonStreaming: simulatedLatencyMs = expectedLatencyMs + outputTokens / expectedGenerationSpeed * 1000',
    'gatewayLatencyMs = max(0, latencyMs - simulatedLatencyMs - baselineP50Ms)',
    'generationSpeed = outputTokens / ((totalMs - latencyMs) / 1000)',
    'throughputSpeed = outputTokens / (totalMs / 1000)',
    '```',
    '',
    '基础探测复用正式协议接口，通过 `x-mimicai-baseline: 1` 请求头立即返回最小合法响应。',
    '预热请求会逐条保存，但不参与正式请求统计。',
    '',
  ]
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
    'requestBytes',
    'responseBytes',
    'statusCode',
    'ok',
    'latencyMs',
    'expectedLatencyMs',
    'expectedGenerationSpeed',
    'baselineLatencyMs',
    'gatewayLatencyMs',
    'totalMs',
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
        outputTokens: true,
        generationSpeed: true,
        throughputSpeed: true,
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
      trigger: string
      status: string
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
      config: asRecord(run.config),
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
    status?: string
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
      const config = asRecord(run.config)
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
    const config = asRecord(run.config)
    const [metrics, baseline, warmup, test, counts] = await Promise.all([
      db.testRunRequest.findMany({
        where: { runId },
        select: {
          phase: true,
          ok: true,
          latencyMs: true,
          gatewayLatencyMs: true,
          totalMs: true,
          outputTokens: true,
          generationSpeed: true,
          throughputSpeed: true,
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
    const config = asRecord(run.config)
    const metrics = rows.map((row) => ({
      phase: row.phase,
      ok: row.ok,
      latencyMs: row.latencyMs,
      gatewayLatencyMs: row.gatewayLatencyMs,
      totalMs: row.totalMs,
      outputTokens: row.outputTokens,
      generationSpeed: row.generationSpeed,
      throughputSpeed: row.throughputSpeed,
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
