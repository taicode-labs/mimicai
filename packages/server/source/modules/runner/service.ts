import { performance } from 'node:perf_hooks'

import { UserError } from '@errors'
import { percentile } from '@helpers/stats'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ExecutedRequest, ExecutionTarget } from '@modules/execution'
import { executeBaselineRequest, executeFormalRequest } from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { TaskRow, TaskService } from '@modules/task/service'
import { taskService } from '@modules/task/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { Agent } from 'undici'

export type RunnerService = ReturnType<typeof createRunnerService>

export interface RunnerTaskSnapshot extends ExecutionTarget {
  readonly id: string
  readonly name: string
  readonly concurrency: number
  readonly totalRequests: number
  readonly warmupRequests: number
  readonly baselineRequests: number
}

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

async function snapshotOf(task: TaskRow, gateways: GatewayService): Promise<RunnerTaskSnapshot> {
  const connection = await gateways.resolveConnection(task.gatewayId, task.protocol)
  return {
    id: task.id,
    name: task.name,
    gatewayId: connection.gatewayId,
    gatewayName: connection.gatewayName,
    gatewayBaseUrl: connection.baseUrl,
    apiKey: connection.apiKey,
    protocol: task.protocol,
    protocolConfig: asRecord(task.protocolConfig),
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
    expectedLatencyMs: task.expectedLatencyMs,
    expectedGenerationSpeed: task.expectedGenerationSpeed,
    baselineRequests: task.baselineRequests,
  }
}

function configSnapshot(task: RunnerTaskSnapshot): Prisma.InputJsonValue {
  return {
    gatewayId: task.gatewayId,
    gatewayName: task.gatewayName,
    gatewayBaseUrl: task.gatewayBaseUrl,
    protocol: task.protocol,
    protocolConfig: task.protocolConfig,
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
    expectedLatencyMs: task.expectedLatencyMs,
    expectedGenerationSpeed: task.expectedGenerationSpeed,
    baselineRequests: task.baselineRequests,
  } as unknown as Prisma.InputJsonValue
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createRunnerService(
  db: Database,
  cassettes: CassetteService,
  tasks: TaskService,
  gateways: GatewayService,
) {
  const dispatcher = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()

  async function persistRequest(
    runId: string,
    target: RunnerTaskSnapshot,
    phase: 'baseline' | 'warmup' | 'test',
    sequence: number,
    offsetMs: number,
    result: ExecutedRequest,
  ): Promise<void> {
    await db.testRunRequest.create({
      data: {
        runId,
        phase,
        sequence,
        offsetMs,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        method: result.method,
        path: result.path,
        protocol: target.protocol,
        model: target.model,
        streaming: target.streaming,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: result.latencyMs,
        expectedLatencyMs: phase === 'test' ? target.expectedLatencyMs : null,
        expectedGenerationSpeed: phase === 'test' ? target.expectedGenerationSpeed : null,
        baselineLatencyMs: result.baselineLatencyMs,
        gatewayLatencyMs: result.gatewayLatencyMs,
        totalMs: result.totalMs,
        outputTokens: result.outputTokens,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        errorCode: result.errorCode,
        details: result.details as Prisma.InputJsonValue,
      },
    })
  }

  async function executeRun(runId: string, target: RunnerTaskSnapshot): Promise<void> {
    const run = await db.testRun.findUnique({ where: { id: runId } })
    if (run === null || run.status !== 'Pending') return

    const controller = new AbortController()
    controllers.set(runId, controller)
    const startedTime = new Date()
    const transitioned = await db.testRun.updateMany({
      where: { id: runId, status: 'Pending' },
      data: { status: 'Running', startedTime },
    })
    if (transitioned.count === 0) {
      controllers.delete(runId)
      return
    }
    await tasks.markRunTime(target.id, startedTime).catch(() => {
      // 任务可能在运行期间被删除；运行快照仍可完成并保留报告。
    })

    const entries = target.cassetteName === null ? [] : cassettes.entriesOfCassette(target.cassetteName)

    try {
      const baselineStarted = performance.now()
      for (let index = 0; index < target.baselineRequests; index += 1) {
        if (controller.signal.aborted) break
        const offsetMs = Math.max(0, Math.round(performance.now() - baselineStarted))
        const result = await executeBaselineRequest({
          target,
          entries,
          executionId: runId,
          signal: controller.signal,
          dispatcher,
        })
        await persistRequest(runId, target, 'baseline', index, offsetMs, result)
      }
      const baselineRows = await db.testRunRequest.findMany({
        where: { runId, phase: 'baseline', ok: true },
        select: { totalMs: true },
      })
      const baselineP50 = percentile(baselineRows.map((row) => row.totalMs), 0.5)
      const baselineLatencyMs = baselineP50 === null ? null : Math.round(baselineP50)

      const warmupStarted = performance.now()
      for (let index = 0; index < target.warmupRequests; index += 1) {
        if (controller.signal.aborted) break
        const offsetMs = Math.max(0, Math.round(performance.now() - warmupStarted))
        const result = await executeFormalRequest({
          target,
          entries,
          executionId: runId,
          index,
          baselineLatencyMs,
          signal: controller.signal,
          dispatcher,
        })
        await persistRequest(runId, target, 'warmup', index, offsetMs, result)
      }

      const formalStarted = performance.now()
      let nextIndex = 0
      const workerCount = Math.min(target.concurrency, Math.max(1, target.totalRequests))
      async function worker(): Promise<void> {
        for (;;) {
          if (controller.signal.aborted) return
          const index = nextIndex
          nextIndex += 1
          if (index >= target.totalRequests) return
          const offsetMs = Math.max(0, Math.round(performance.now() - formalStarted))
          const result = await executeFormalRequest({
            target,
            entries,
            executionId: runId,
            index,
            baselineLatencyMs,
            signal: controller.signal,
            dispatcher,
          })
          await persistRequest(runId, target, 'test', index, offsetMs, result)
        }
      }
      await Promise.all(Array.from({ length: workerCount }, () => worker()))

      const formalSuccess = await db.testRunRequest.count({
        where: { runId, phase: 'test', ok: true },
      })
      const status = controller.signal.aborted
        ? 'Cancelled'
        : formalSuccess > 0
          ? 'Success'
          : 'Failed'
      await db.testRun.update({
        where: { id: runId },
        data: {
          status,
          finishedTime: new Date(),
          errorMessage: status === 'Failed' ? '正式请求均未成功' : null,
        },
      })
    } catch (error) {
      await db.testRun.update({
        where: { id: runId },
        data: {
          status: 'Failed',
          finishedTime: new Date(),
          errorMessage: errorText(error).slice(0, 1000),
        },
      }).catch(() => {})
    } finally {
      controllers.delete(runId)
    }
  }

  function track(runId: string, target: RunnerTaskSnapshot): void {
    const job = executeRun(runId, target).catch((error: unknown) => {
      console.error('[runner] run failed', { runId, error })
    })
    jobs.set(runId, job)
    void job.finally(() => {
      if (jobs.get(runId) === job) jobs.delete(runId)
    })
  }

  async function startTask(task: TaskRow, trigger: string) {
    if (await tasks.busy(task.id)) {
      throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
    }
    const snapshot = await snapshotOf(task, gateways)
    const run = await db.testRun.create({
      data: {
        taskId: task.id,
        taskName: task.name,
        gatewayId: snapshot.gatewayId,
        gatewayName: snapshot.gatewayName,
        trigger,
        status: 'Pending',
        config: configSnapshot(snapshot),
      },
    })
    track(run.id, snapshot)
    return run
  }

  async function runNow(taskId: string) {
    return startTask(await tasks.requireTask(taskId), 'manual')
  }

  async function cancelRun(runId: string): Promise<boolean> {
    const run = await db.testRun.findUnique({ where: { id: runId }, select: { status: true } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    if (run.status !== 'Pending' && run.status !== 'Running') return false

    const pendingCancelled = await db.testRun.updateMany({
      where: { id: runId, status: 'Pending' },
      data: { status: 'Cancelled', finishedTime: new Date() },
    })
    if (pendingCancelled.count > 0) return true

    const controller = controllers.get(runId)
    if (controller === undefined) return false
    controller.abort()
    return true
  }

  async function reconcileInterruptedRuns(): Promise<void> {
    await db.testRun.updateMany({
      where: { status: { in: ['Pending', 'Running'] } },
      data: {
        status: 'Failed',
        finishedTime: new Date(),
        errorMessage: '服务重启，运行已中断',
      },
    })
  }

  return {
    startTask,
    runNow,
    cancelRun,
    reconcileInterruptedRuns,
    async dispose() {
      for (const controller of controllers.values()) controller.abort()
      await Promise.allSettled([...jobs.values()])
      await dispatcher.close()
    },
  }
}

export const runnerService = defineService({
  name: 'runner',
  uses: [databaseStore, cassetteService, taskService, gatewayService] as const,
  create: (ctx) => createRunnerService(
    ctx.stores.database,
    ctx.services.cassette,
    ctx.services.task,
    ctx.services.gateway,
  ),
  async init(service) {
    await service.reconcileInterruptedRuns()
  },
  async dispose(service) {
    await service.dispose()
  },
})
