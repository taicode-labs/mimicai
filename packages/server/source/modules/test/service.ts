import { UserError } from '@errors'
import { parseSseText } from '@helpers/sse'
import { average, percentile, round } from '@helpers/stats'
import type { Usage } from '@helpers/types'
import { estimateTokens, extractUsage } from '@helpers/usage'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { CronExpressionParser } from 'cron-parser'
import { Agent, request } from 'undici'

import type { CreateTestTaskBody, RunSample, RunSummary, TestRunView, TestTaskView, UpdateTestTaskBody } from './schema'

export type TestService = ReturnType<typeof createTestService>

type TaskRow = Prisma.TestTaskGetPayload<undefined>
type RunRow = Prisma.TestRunGetPayload<undefined>

function nextCronTime(expression: string, from = new Date()): Date {
  return CronExpressionParser.parse(expression, { currentDate: from }).next().toDate()
}

function validCron(expression: string): void {
  CronExpressionParser.parse(expression, { currentDate: new Date() })
}

function taskView(task: TaskRow, lastRun: { status: string; startedTime: Date | null } | null): TestTaskView {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    targetBaseUrl: task.targetBaseUrl,
    apiKeySet: task.apiKey !== '',
    model: task.model,
    path: task.path,
    prompt: task.prompt,
    cassetteName: task.cassetteName,
    profileName: task.profileName,
    streaming: task.streaming,
    concurrency: task.concurrency,
    totalRequests: task.totalRequests,
    warmupRequests: task.warmupRequests,
    timeoutMs: task.timeoutMs,
    expectedTtftMs: task.expectedTtftMs,
    expectedTps: task.expectedTps,
    nopPath: task.nopPath,
    baselineRequests: task.baselineRequests,
    mode: task.mode,
    cron: task.cron,
    enabled: task.enabled,
    nextRunTime: task.nextRunTime?.toISOString() ?? null,
    lastRunTime: task.lastRunTime?.toISOString() ?? null,
    lastRunStatus: lastRun?.status ?? null,
    createdTime: task.createdTime.toISOString(),
    updatedTime: task.updatedTime.toISOString(),
  }
}

function runView(run: RunRow): Omit<TestRunView, 'sampleCount'> & { sampleCount: number } {
  const samples = Array.isArray(run.samples) ? run.samples : []
  return {
    id: run.id,
    taskId: run.taskId,
    taskName: run.taskName,
    trigger: run.trigger,
    status: run.status,
    startedTime: run.startedTime?.toISOString() ?? null,
    finishedTime: run.finishedTime?.toISOString() ?? null,
    config: (run.config ?? {}) as Record<string, unknown>,
    summary: run.summary === null ? null : run.summary as unknown as RunSummary,
    errorMessage: run.errorMessage,
    createdTime: run.createdTime.toISOString(),
    sampleCount: samples.length,
  }
}

interface BaselineResult {
  samples: number[]
  errors: number
  p50: number | null
  p95: number | null
  errorRate: number | null
}

function summarize(
  samples: readonly RunSample[],
  config: { expectedTtftMs: number; expectedTps: number },
  durationMs: number,
  baseline: BaselineResult,
): RunSummary {
  const success = samples.filter((sample) => sample.ok)
  const failed = samples.length - success.length
  const ttfts = success.map((sample) => sample.ttftMs).filter((value): value is number => value !== null)
  const totals = success.map((sample) => sample.totalMs)
  const tps = success.map((sample) => sample.tps).filter((value): value is number => value !== null)
  const ttftP50 = percentile(ttfts, 0.5)
  const ttftP95 = percentile(ttfts, 0.95)
  const overheadBase = config.expectedTtftMs + (baseline.p50 ?? 0)
  const overheadP95Base = config.expectedTtftMs + (baseline.p95 ?? 0)

  return {
    total: samples.length,
    success: success.length,
    failed,
    errorRate: samples.length === 0 ? 0 : failed / samples.length,
    durationMs,
    throughput: durationMs <= 0 ? 0 : round(success.length / (durationMs / 1000), 2) ?? 0,
    expectedTtftMs: config.expectedTtftMs,
    expectedTps: config.expectedTps,
    baselineP50Ms: baseline.p50,
    baselineP95Ms: baseline.p95,
    baselineErrorRate: baseline.errorRate,
    ttftAvg: round(average(ttfts)),
    ttftP50,
    ttftP90: percentile(ttfts, 0.9),
    ttftP95,
    ttftP99: percentile(ttfts, 0.99),
    ttftMax: ttfts.length === 0 ? null : Math.max(...ttfts),
    totalP50: percentile(totals, 0.5),
    totalP95: percentile(totals, 0.95),
    totalP99: percentile(totals, 0.99),
    outputTokens: success.reduce((sum, sample) => sum + sample.outputTokens, 0),
    tpsAvg: round(average(tps)),
    tpsP50: percentile(tps, 0.5),
    overheadP50Ms: ttftP50 === null ? null : Math.round(ttftP50 - config.expectedTtftMs),
    overheadP95Ms: ttftP95 === null ? null : Math.round(ttftP95 - config.expectedTtftMs),
    gatewayOverheadP50Ms: ttftP50 === null ? null : Math.round(ttftP50 - overheadBase),
    gatewayOverheadP95Ms: ttftP95 === null ? null : Math.round(ttftP95 - overheadP95Base),
    ttftRatioP50: ttftP50 === null || config.expectedTtftMs === 0 ? null : round(ttftP50 / config.expectedTtftMs, 3),
  }
}

function errorCodeOf(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'ABORTED'
    if (error.name === 'HeadersTimeoutError') return 'HEADERS_TIMEOUT'
    if (error.name === 'BodyTimeoutError') return 'BODY_TIMEOUT'
    return error.message.slice(0, 200)
  }
  return String(error).slice(0, 200)
}

export function createTestService(
  db: Database,
  cassettes: CassetteService,
  profiles: ProfileService,
) {
  const agent = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
  const controllers = new Map<string, AbortController>()
  const cancelled = new Set<string>()

  async function lastRunOf(taskId: string) {
    return db.testRun.findFirst({
      where: { taskId },
      orderBy: { createdTime: 'desc' },
      select: { status: true, startedTime: true },
    })
  }

  async function listTasks(): Promise<TestTaskView[]> {
    const tasks = await db.testTask.findMany({ orderBy: { createdTime: 'desc' } })
    return Promise.all(tasks.map(async (task) => taskView(task, await lastRunOf(task.id))))
  }

  async function requireTask(taskId: string): Promise<TaskRow> {
    const task = await db.testTask.findUnique({ where: { id: taskId } })
    if (task === null) throw new UserError('TEST_TASK_NOT_FOUND', { taskId })
    return task
  }

  async function resolveExpectations(body: Pick<CreateTestTaskBody, 'profileName' | 'expectedTtftMs' | 'expectedTps'>, existing?: TaskRow) {
    let expectedTtftMs = body.expectedTtftMs ?? existing?.expectedTtftMs
    let expectedTps = body.expectedTps ?? existing?.expectedTps
    if (body.profileName !== undefined && body.profileName !== '') {
      const profile = await profiles.find(body.profileName)
      if (profile === null) throw new UserError('TIMING_PROFILE_NOT_FOUND', { name: body.profileName })
      expectedTtftMs = body.expectedTtftMs ?? profile.ttftMs
      expectedTps = body.expectedTps ?? profile.tps
    }
    return {
      expectedTtftMs: expectedTtftMs ?? 800,
      expectedTps: expectedTps ?? 40,
    }
  }

  async function assertCassette(name: string | undefined) {
    if (name === undefined || name === '') return
    await cassettes.get(name)
  }

  function computeNextRun(mode: string, cron: string | null, runAt: Date | null, enabled: boolean): Date | null {
    if (!enabled) return null
    if (mode === 'manual') return null
    if (mode === 'once') return runAt ?? new Date()
    if (cron === null || cron.trim() === '') throw new UserError('INVALID_CRON', { cron: '' }, 'cron 模式必须提供 cron 表达式')
    validCron(cron)
    return nextCronTime(cron)
  }

  async function createTask(body: CreateTestTaskBody): Promise<TestTaskView> {
    await assertCassette(body.cassetteName)
    const expectations = await resolveExpectations(body)
    const mode = body.mode ?? 'manual'
    const cron = body.cron?.trim() || null
    const runAt = body.runAt === undefined ? null : new Date(body.runAt)
    const enabled = body.enabled ?? true
    const nextRunTime = computeNextRun(mode, cron, runAt, enabled)

    const task = await db.testTask.create({
      data: {
        name: body.name,
        description: body.description ?? null,
        targetBaseUrl: body.targetBaseUrl.replace(/\/+$/, ''),
        apiKey: body.apiKey ?? '',
        model: body.model,
        path: body.path ?? '/v1/chat/completions',
        prompt: body.prompt ?? null,
        cassetteName: body.cassetteName ?? null,
        profileName: body.profileName ?? null,
        streaming: body.streaming ?? true,
        concurrency: body.concurrency ?? 1,
        totalRequests: body.totalRequests ?? 10,
        warmupRequests: body.warmupRequests ?? 0,
        timeoutMs: body.timeoutMs ?? 120_000,
        expectedTtftMs: expectations.expectedTtftMs,
        expectedTps: expectations.expectedTps,
        nopPath: body.nopPath ?? '/nop',
        baselineRequests: body.baselineRequests ?? 5,
        mode,
        cron,
        enabled,
        nextRunTime,
      },
    })
    return taskView(task, null)
  }

  async function updateTask(body: UpdateTestTaskBody): Promise<TestTaskView> {
    const existing = await requireTask(body.taskId)
    await assertCassette(body.cassetteName)
    const mode = body.mode ?? existing.mode
    const cron = body.cron === undefined ? existing.cron : body.cron.trim() || null
    const runAt = body.runAt === undefined ? null : new Date(body.runAt)
    const enabled = body.enabled ?? existing.enabled
    const expectations = await resolveExpectations({
      profileName: body.profileName ?? existing.profileName ?? undefined,
      expectedTtftMs: body.expectedTtftMs,
      expectedTps: body.expectedTps,
    }, existing)
    const nextRunTime = computeNextRun(mode, cron, runAt, enabled)

    const task = await db.testTask.update({
      where: { id: body.taskId },
      data: {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.description === undefined ? {} : { description: body.description ?? null }),
        ...(body.targetBaseUrl === undefined ? {} : { targetBaseUrl: body.targetBaseUrl.replace(/\/+$/, '') }),
        ...(body.apiKey === undefined ? {} : { apiKey: body.apiKey }),
        ...(body.model === undefined ? {} : { model: body.model }),
        ...(body.path === undefined ? {} : { path: body.path }),
        ...(body.prompt === undefined ? {} : { prompt: body.prompt ?? null }),
        ...(body.cassetteName === undefined ? {} : { cassetteName: body.cassetteName ?? null }),
        ...(body.profileName === undefined ? {} : { profileName: body.profileName ?? null }),
        ...(body.streaming === undefined ? {} : { streaming: body.streaming }),
        ...(body.concurrency === undefined ? {} : { concurrency: body.concurrency }),
        ...(body.totalRequests === undefined ? {} : { totalRequests: body.totalRequests }),
        ...(body.warmupRequests === undefined ? {} : { warmupRequests: body.warmupRequests }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        expectedTtftMs: expectations.expectedTtftMs,
        expectedTps: expectations.expectedTps,
        ...(body.nopPath === undefined ? {} : { nopPath: body.nopPath }),
        ...(body.baselineRequests === undefined ? {} : { baselineRequests: body.baselineRequests }),
        mode,
        cron,
        enabled,
        nextRunTime,
      },
    })
    return taskView(task, await lastRunOf(task.id))
  }

  async function removeTask(taskId: string): Promise<boolean> {
    await requireTask(taskId)
    await db.testTask.delete({ where: { id: taskId } })
    return true
  }

  async function busy(taskId: string): Promise<boolean> {
    const running = await db.testRun.findFirst({
      where: { taskId, status: { in: ['Pending', 'Running'] } },
      select: { id: true },
    })
    return running !== null
  }

  async function createRun(task: TaskRow, trigger: string): Promise<RunRow> {
    if (await busy(task.id)) throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
    return db.testRun.create({
      data: {
        taskId: task.id,
        taskName: task.name,
        trigger,
        status: 'Pending',
        config: {
          targetBaseUrl: task.targetBaseUrl,
          model: task.model,
          path: task.path,
          prompt: task.prompt,
          cassetteName: task.cassetteName,
          profileName: task.profileName,
          streaming: task.streaming,
          concurrency: task.concurrency,
          totalRequests: task.totalRequests,
          warmupRequests: task.warmupRequests,
          timeoutMs: task.timeoutMs,
          expectedTtftMs: task.expectedTtftMs,
          expectedTps: task.expectedTps,
          nopPath: task.nopPath,
          baselineRequests: task.baselineRequests,
        } as Prisma.InputJsonValue,
      },
    })
  }

  async function runNow(taskId: string): Promise<RunRow> {
    const task = await requireTask(taskId)
    const run = await createRun(task, 'manual')
    void executeRun(run.id).catch((error: unknown) => {
      console.error('[test] run failed', { runId: run.id, error })
    })
    return run
  }

  function buildPayload(task: TaskRow, index: number): { path: string; body: Record<string, unknown> } {
    const entries = task.cassetteName === null ? [] : cassettes.entriesOfCassette(task.cassetteName)
    if (entries.length === 0) {
      return {
        path: task.path,
        body: {
          model: task.model,
          stream: task.streaming,
          messages: [{ role: 'user', content: task.prompt ?? `mimicai benchmark #${index + 1}` }],
        },
      }
    }

    const entry = entries[index % entries.length]
    const source = typeof entry.request.body === 'object' && entry.request.body !== null && !Array.isArray(entry.request.body)
      ? entry.request.body as Record<string, unknown>
      : {}
    return {
      path: entry.request.path.startsWith('/v1') ? entry.request.path : task.path,
      body: {
        ...source,
        model: task.model,
        stream: task.streaming,
      },
    }
  }

  async function executeOne(task: TaskRow, runId: string, index: number, signal: AbortSignal, runStarted: number): Promise<RunSample> {
    const started = performance.now()
    const offsetMs = Math.max(0, Math.round(started - runStarted))
    const payload = buildPayload(task, index)
    const url = `${task.targetBaseUrl.replace(/\/+$/, '')}${payload.path}`
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: task.streaming ? 'text/event-stream' : 'application/json',
      'user-agent': 'mimicai-benchmark/0.1',
      'x-mimicai-test-id': runId,
      ...(task.profileName === null ? {} : { 'x-mimicai-profile': task.profileName }),
      ...(task.apiKey === '' ? {} : { authorization: `Bearer ${task.apiKey}` }),
    }

    try {
      const response = await request(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload.body),
        headersTimeout: task.timeoutMs,
        bodyTimeout: task.timeoutMs,
        dispatcher: agent,
        signal,
      })

      let ttftMs: number | null = null
      let text = ''
      let usage: Usage | null = null

      if (task.streaming) {
        for await (const chunk of response.body) {
          if (ttftMs === null) ttftMs = Math.round(performance.now() - started)
          text += chunk.toString('utf8')
        }
        for (const event of parseSseText(text)) {
          if (event.data.trim() === '[DONE]') continue
          try {
            const payload = JSON.parse(event.data) as unknown
            const fromUsage = extractUsage(payload)
            if (fromUsage !== null) usage = fromUsage
          } catch {
            // 非 JSON 事件不影响统计
          }
        }
      } else {
        text = await response.body.text()
        ttftMs = Math.round(performance.now() - started)
        try {
          usage = extractUsage(JSON.parse(text))
        } catch {
          usage = null
        }
      }

      const totalMs = Math.round(performance.now() - started)
      const outputTokens = usage?.outputTokens ?? estimateTokens(text)
      const generationMs = ttftMs === null ? null : Math.max(0, totalMs - ttftMs)
      const tps = generationMs !== null && generationMs > 0 ? round(outputTokens / (generationMs / 1000), 3) : null
      return {
        index,
        offsetMs,
        statusCode: response.statusCode,
        ok: response.statusCode >= 200 && response.statusCode < 300,
        ttftMs,
        totalMs,
        outputTokens,
        tps,
        errorCode: response.statusCode >= 200 && response.statusCode < 300 ? null : `HTTP_${response.statusCode}`,
      }
    } catch (error) {
      return {
        index,
        offsetMs,
        statusCode: null,
        ok: false,
        ttftMs: null,
        totalMs: Math.round(performance.now() - started),
        outputTokens: 0,
        tps: null,
        errorCode: errorCodeOf(error),
      }
    }
  }

  /**
   * 任务开始前对目标网关的 nop 入口做若干次空请求，得到网关自身的基线延迟。
   *
   * 网关转发、鉴权、排队等固定开销会叠加在 MimicAI 设定的 TTFT 上，
   * 报告里再用「实测 TTFT - 设定 TTFT - baseline」还原网关自身的增量。
   */
  async function measureBaseline(task: TaskRow, signal: AbortSignal): Promise<BaselineResult> {
    const durationSamples: number[] = []
    let errors = 0
    if (task.baselineRequests <= 0) {
      return { samples: durationSamples, errors, p50: null, p95: null, errorRate: null }
    }

    const url = `${task.targetBaseUrl.replace(/\/+$/, '')}${task.nopPath}`
    for (let index = 0; index < task.baselineRequests; index += 1) {
      if (signal.aborted) break
      const started = performance.now()
      try {
        const response = await request(url, {
          method: 'GET',
          headers: {
            accept: '*/*',
            'user-agent': 'mimicai-baseline/0.1',
            ...(task.profileName === null ? {} : { 'x-mimicai-profile': task.profileName }),
            ...(task.apiKey === '' ? {} : { authorization: `Bearer ${task.apiKey}` }),
          },
          headersTimeout: task.timeoutMs,
          bodyTimeout: task.timeoutMs,
          dispatcher: agent,
          signal,
        })
        await response.body.text()
        const duration = performance.now() - started
        if (response.statusCode >= 200 && response.statusCode < 300) {
          durationSamples.push(Math.round(duration))
        } else {
          errors += 1
        }
      } catch {
        errors += 1
      }
    }

    return {
      samples: durationSamples,
      errors,
      p50: percentile(durationSamples, 0.5),
      p95: percentile(durationSamples, 0.95),
      errorRate: durationSamples.length + errors === 0 ? null : errors / (durationSamples.length + errors),
    }
  }

  async function executeRun(runId: string): Promise<void> {
    const run = await db.testRun.findUnique({ where: { id: runId } })
    if (run === null || run.status !== 'Pending' || run.taskId === null) return
    const task = await db.testTask.findUnique({ where: { id: run.taskId } })
    if (task === null) {
      await db.testRun.update({ where: { id: runId }, data: { status: 'Failed', errorMessage: '任务已删除' } })
      return
    }
    const activeTask = task

    const startedTime = new Date()
    const controller = new AbortController()
    controllers.set(runId, controller)
    await db.testRun.update({ where: { id: runId }, data: { status: 'Running', startedTime } })

    const baseline = await measureBaseline(activeTask, controller.signal)
    const runStarted = performance.now()

    const samples: RunSample[] = []
    let nextIndex = 0
    const total = activeTask.totalRequests + activeTask.warmupRequests
    const workerCount = Math.min(activeTask.concurrency, Math.max(1, total))

    async function worker(): Promise<void> {
      for (;;) {
        if (cancelled.has(runId) || controller.signal.aborted) return
        const current = nextIndex
        nextIndex += 1
        if (current >= total) return
        const sample = await executeOne(activeTask, runId, current, controller.signal, runStarted)
        if (current >= activeTask.warmupRequests) samples.push(sample)
      }
    }

    try {
      await Promise.all(Array.from({ length: workerCount }, () => worker()))
      const finishedTime = new Date()
      const durationMs = Math.round(performance.now() - runStarted)
      const summary = summarize(samples, activeTask, durationMs, baseline)
      const status = cancelled.has(runId) || controller.signal.aborted ? 'Cancelled' : samples.some((sample) => sample.ok) ? 'Success' : 'Failed'
      await db.testRun.update({
        where: { id: runId },
        data: {
          status,
          finishedTime,
          summary: summary as unknown as Prisma.InputJsonValue,
          samples: samples.slice(0, 20_000) as unknown as Prisma.InputJsonValue,
        },
      })
      await db.testTask.update({ where: { id: activeTask.id }, data: { lastRunTime: startedTime } })
    } catch (error) {
      await db.testRun.update({
        where: { id: runId },
        data: {
          status: 'Failed',
          finishedTime: new Date(),
          errorMessage: errorCodeOf(error),
          samples: samples.slice(0, 20_000) as unknown as Prisma.InputJsonValue,
        },
      })
    } finally {
      controllers.delete(runId)
      cancelled.delete(runId)
    }
  }

  async function cancelRun(runId: string): Promise<boolean> {
    const run = await db.testRun.findUnique({ where: { id: runId } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    if (run.status !== 'Pending' && run.status !== 'Running') return false
    cancelled.add(runId)
    controllers.get(runId)?.abort()
    return true
  }

  async function listRuns(options: { limit?: number; taskId?: string; status?: string } = {}) {
    const rows = await db.testRun.findMany({
      where: {
        ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
        ...(options.status === undefined ? {} : { status: options.status }),
      },
      orderBy: { createdTime: 'desc' },
      take: Math.min(200, Math.max(1, options.limit ?? 50)),
    })
    return rows.map(runView)
  }

  async function getRun(runId: string) {
    const run = await db.testRun.findUnique({ where: { id: runId } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    return {
      ...runView(run),
      samples: Array.isArray(run.samples) ? run.samples as unknown as RunSample[] : [],
    }
  }

  async function processScheduled(): Promise<number> {
    const now = new Date()
    const tasks = await db.testTask.findMany({
      where: {
        enabled: true,
        mode: { in: ['once', 'cron'] },
        nextRunTime: { not: null, lte: now },
      },
      orderBy: { nextRunTime: 'asc' },
      take: 20,
    })

    let started = 0
    for (const task of tasks) {
      if (await busy(task.id)) continue
      const run = await createRun(task, 'schedule')
      started += 1
      void executeRun(run.id).catch((error: unknown) => {
        console.error('[test] scheduled run failed', { runId: run.id, error })
      })

      const next = task.mode === 'cron' && task.cron !== null
        ? nextCronTime(task.cron)
        : null
      await db.testTask.update({
        where: { id: task.id },
        data: { nextRunTime: next, ...(next === null ? { enabled: false } : {}) },
      })
    }
    return started
  }

  return {
    listTasks,
    createTask,
    updateTask,
    removeTask,
    runNow,
    executeRun,
    cancelRun,
    listRuns,
    getRun,
    processScheduled,
    async dispose() {
      for (const controller of controllers.values()) controller.abort()
      await agent.close()
    },
  }
}

export const testService = defineService({
  name: 'test',
  uses: [databaseStore, cassetteService, profileService] as const,
  create: (ctx) => createTestService(ctx.stores.database, ctx.services.cassette, ctx.services.profile),
  async dispose(service) {
    await service.dispose()
  },
})
