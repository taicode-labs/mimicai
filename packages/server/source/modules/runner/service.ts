import { UserError } from '@errors'
import { average, round } from '@helpers/stats'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type {
  ExecutedRequest,
  ExecutionPlanRequester,
  ExecutionTarget,
  ObservationContext,
} from '@modules/execution'
import {
  executeBaselineRequest,
  executeFormalRequest,
  resolveExecutionPath,
} from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import {
  createSystemMonotonicClock,
  elapsedMonotonic,
} from '@modules/measurement'
import { replayService } from '@modules/replay/service'
import type { TaskRow, TaskService } from '@modules/task/service'
import { taskService } from '@modules/task/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { Agent } from 'undici'

import { parseRunConfig } from './config'
import type { RunConfig, RunTrigger } from './schema'

export type RunnerService = ReturnType<typeof createRunnerService>

export interface RunnerTaskSnapshot extends ExecutionTarget {
  readonly id: string
  readonly name: string
  readonly gatewayEndpointId: string
  readonly path: string
  readonly cassetteName: string | null
  readonly timingProfileId: string | null
  readonly timingProfileName: string | null
  readonly concurrency: number
  readonly turbo: boolean
  readonly requestsPerStage: number
  readonly warmupRequests: number
  readonly baselineRequests: number
}

async function snapshotOf(task: TaskRow, gateways: GatewayService): Promise<RunnerTaskSnapshot> {
  const connection = await gateways.resolveEndpointConnection(task.gatewayEndpointId)
  const path = resolveExecutionPath(connection.protocol, {
    model: task.model,
    streaming: task.streaming,
    recordedPath: task.cassette?.requestPath ?? null,
  })
  return {
    id: task.id,
    name: task.name,
    gatewayEndpointId: connection.gatewayEndpointId,
    gatewayId: connection.gatewayId,
    gatewayName: connection.gatewayName,
    gatewayBaseUrl: connection.baseUrl,
    apiKey: connection.apiKey,
    protocol: connection.protocol,
    model: task.model,
    path,
    prompt: task.prompt,
    cassetteId: task.cassetteId,
    cassetteName: task.cassette?.name ?? null,
    timingProfileId: task.timingProfileId,
    timingProfileName: task.timingProfile?.name ?? null,
    streaming: task.streaming,
    concurrency: task.concurrency,
    turbo: task.turbo,
    requestsPerStage: task.requestsPerStage,
    warmupRequests: task.warmupRequests,
    timeoutMs: task.timeoutMs,
    timing: {
      latencyMs: task.expectedLatencyMs,
      generationSpeed: task.expectedGenerationSpeed,
      latencyJitter: task.expectedLatencyJitter,
      generationSpeedJitter: task.expectedGenerationSpeedJitter,
    },
    baselineRequests: task.baselineRequests,
  }
}

function configSnapshot(task: RunnerTaskSnapshot): RunConfig {
  return parseRunConfig({
    version: 1,
    gatewayEndpointId: task.gatewayEndpointId,
    gatewayId: task.gatewayId,
    gatewayName: task.gatewayName,
    gatewayBaseUrl: task.gatewayBaseUrl,
    protocol: task.protocol,
    model: task.model,
    path: task.path,
    prompt: task.prompt,
    cassetteId: task.cassetteId,
    cassetteName: task.cassetteName,
    timingProfileId: task.timingProfileId,
    timingProfileName: task.timingProfileName,
    streaming: task.streaming,
    concurrency: task.concurrency,
    turbo: task.turbo,
    requestsPerStage: task.requestsPerStage,
    warmupRequests: task.warmupRequests,
    timeoutMs: task.timeoutMs,
    expectedLatencyMs: task.timing.latencyMs,
    expectedLatencyJitter: task.timing.latencyJitter,
    expectedGenerationSpeed: task.timing.generationSpeed,
    expectedGenerationSpeedJitter: task.timing.generationSpeedJitter,
    baselineRequests: task.baselineRequests,
  })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function storedMs(value: number | null): number | null {
  return value === null ? null : Math.round(value)
}

function observationDetails(result: ExecutedRequest, includesPlan: boolean): Record<string, unknown> {
  return {
    ...result.details,
    requestId: result.requestId,
    latencySource: result.latencySource,
    totalDurationMs: result.totalDurationMs,
    firstByteMs: result.firstByteMs,
    firstContentMs: result.firstContentMs,
    lastChunkMs: result.lastChunkMs,
    generationDurationMs: result.generationDurationMs,
    issues: result.issues,
    ...(includesPlan
      ? {
          plan: result.plan,
          planAssociationValid: result.plan?.associationValid ?? false,
        }
      : {}),
  }
}

export function createRunnerService(db: Database, cassettes: CassetteService, tasks: TaskService, gateways: GatewayService, planRequester: ExecutionPlanRequester) {
  const dispatcher = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
  const clock = createSystemMonotonicClock()
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()

  async function persistBaselineRequest(runId: string, target: RunnerTaskSnapshot, sequence: number, offsetMs: number, result: ExecutedRequest): Promise<void> {
    await db.testRunBaselineRequest.create({
      data: {
        runId,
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
        latencyMs: storedMs(result.latencyMs),
        totalMs: Math.round(result.totalDurationMs),
        errorCode: result.errorCode,
        details: observationDetails(result, false) as Prisma.InputJsonValue,
      },
    })
  }

  async function persistWarmupRequest(runId: string, target: RunnerTaskSnapshot, sequence: number, offsetMs: number, result: ExecutedRequest): Promise<void> {
    await db.testRunWarmupRequest.create({
      data: {
        runId,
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
        latencyMs: storedMs(result.latencyMs),
        baselineLatencyMs: null,
        gatewayLatencyMs: null,
        totalMs: Math.round(result.totalDurationMs),
        inputUnits: result.inputUnits,
        outputUnits: result.outputUnits,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        errorCode: result.errorCode,
        details: observationDetails(result, true) as Prisma.InputJsonValue,
      },
    })
  }

  async function persistTestRequest(runId: string, target: RunnerTaskSnapshot, sequence: number, offsetMs: number, result: ExecutedRequest, concurrency: number): Promise<void> {
    await db.testRunTestRequest.create({
      data: {
        runId,
        sequence,
        offsetMs,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        method: result.method,
        path: result.path,
        protocol: target.protocol,
        model: target.model,
        streaming: target.streaming,
        concurrency,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: storedMs(result.latencyMs),
        expectedLatencyMs: target.timing.latencyMs,
        expectedLatencyJitter: target.timing.latencyJitter,
        expectedGenerationSpeed: target.timing.generationSpeed,
        expectedGenerationSpeedJitter: target.timing.generationSpeedJitter,
        baselineLatencyMs: null,
        gatewayLatencyMs: null,
        totalMs: Math.round(result.totalDurationMs),
        inputUnits: result.inputUnits,
        outputUnits: result.outputUnits,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        errorCode: result.errorCode,
        details: observationDetails(result, true) as Prisma.InputJsonValue,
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

    const entries = target.cassetteId === null ? [] : cassettes.entriesOfCassetteId(target.cassetteId)
    const baselineEnabled = target.baselineRequests > 0
    const runStarted = clock.now()
    let baselineSequence = 0

    function offsetFrom(started: ReturnType<typeof clock.now>): number {
      return Math.round(elapsedMonotonic(started, clock.now()).durationMs)
    }

    async function probeBaseline(context: ObservationContext, requestIndex: number): Promise<void> {
      if (!baselineEnabled || controller.signal.aborted) return
      for (let sampleIndex = 0; sampleIndex < target.baselineRequests; sampleIndex += 1) {
        if (controller.signal.aborted) break
        const offsetMs = offsetFrom(runStarted)
        const result = await executeBaselineRequest({
          target,
          entries,
          executionId: runId,
          requestIndex,
          sampleIndex,
          sampleCount: target.baselineRequests,
          context,
          signal: controller.signal,
          dispatcher,
          clock,
        })
        await persistBaselineRequest(runId, target, baselineSequence, offsetMs, result)
        baselineSequence += 1
      }
    }

    try {
      const warmupContext: ObservationContext = {
        phase: 'warmup',
        batchId: `${runId}:warmup`,
        stage: 'warmup',
        concurrency: 1,
        connectionMode: 'shared-agent',
      }
      if (target.warmupRequests > 0) await probeBaseline(warmupContext, 0)
      const warmupStarted = clock.now()
      for (let index = 0; index < target.warmupRequests; index += 1) {
        if (controller.signal.aborted) break
        const offsetMs = offsetFrom(warmupStarted)
        const result = await executeFormalRequest({
          target,
          entries,
          executionId: runId,
          index,
          requestKey: `warmup:${index}`,
          context: warmupContext,
          signal: controller.signal,
          dispatcher,
          planRequester,
          clock,
        })
        await persistWarmupRequest(runId, target, index, offsetMs, result)
      }

      const formalStarted = clock.now()
      let nextIndex = 0
      async function runFormalBatch(requestCount: number, concurrency: number, context: ObservationContext): Promise<ExecutedRequest[]> {
        const workerCount = Math.min(concurrency, Math.max(1, requestCount))
        const results: ExecutedRequest[] = []
        let cursor = 0

        async function worker(): Promise<void> {
          for (;;) {
            if (controller.signal.aborted) return
            const batchIndex = cursor
            cursor += 1
            if (batchIndex >= requestCount) return
            const sequence = nextIndex
            nextIndex += 1
            const offsetMs = offsetFrom(formalStarted)
            const result = await executeFormalRequest({
              target,
              entries,
              executionId: runId,
              index: sequence,
              requestKey: `formal:${sequence}`,
              context,
              signal: controller.signal,
              dispatcher,
              planRequester,
              clock,
            })
            results.push(result)
            await persistTestRequest(runId, target, sequence, offsetMs, result, concurrency)
          }
        }

        await Promise.all(Array.from({ length: workerCount }, () => worker()))
        return results
      }

      if (target.turbo) {
        let concurrency = Math.min(200, target.concurrency, target.requestsPerStage)
        let previousScore: number | null = null
        for (;;) {
          if (controller.signal.aborted) break
          const context: ObservationContext = {
            phase: 'formal',
            batchId: `${runId}:formal:turbo:${concurrency}`,
            stage: 'turbo',
            concurrency,
            connectionMode: 'shared-agent',
          }
          await probeBaseline(context, nextIndex)
          const stageStarted = clock.now()
          const results = await runFormalBatch(target.requestsPerStage, concurrency, context)
          const stageDurationMs = offsetFrom(stageStarted)
          if (controller.signal.aborted) break

          const successful = results.filter((result) => result.ok)
          const throughputSpeeds = successful
            .map((result) => result.throughputSpeed)
            .filter((value): value is number => value !== null)
          const requestsPerSecond = stageDurationMs > 0
            ? round(results.length / (stageDurationMs / 1000), 3)
            : 0
          const score = round(average(throughputSpeeds) ?? requestsPerSecond, 3)
          const degraded = results.length < target.requestsPerStage || successful.length !== results.length

          if (degraded) break
          if (previousScore !== null && score !== null && score < previousScore) break
          if (score !== null) previousScore = score

          const nextConcurrency = Math.min(200, target.requestsPerStage, concurrency * 2)
          if (nextConcurrency <= concurrency) break
          concurrency = nextConcurrency
        }
      } else {
        const context: ObservationContext = {
          phase: 'formal',
          batchId: `${runId}:formal:fixed:${target.concurrency}`,
          stage: 'fixed',
          concurrency: target.concurrency,
          connectionMode: 'shared-agent',
        }
        await probeBaseline(context, nextIndex)
        await runFormalBatch(target.requestsPerStage, target.concurrency, context)
      }

      const formalSuccess = await db.testRunTestRequest.count({
        where: { runId, ok: true },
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

  async function startTask(task: TaskRow, trigger: RunTrigger) {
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
        config: configSnapshot(snapshot) as unknown as Prisma.InputJsonValue,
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
  uses: [databaseStore, cassetteService, taskService, gatewayService, replayService] as const,
  create: (ctx) => createRunnerService(
    ctx.stores.database,
    ctx.services.cassette,
    ctx.services.task,
    ctx.services.gateway,
    (input) => ctx.services.replay.prepare(input),
  ),
  async init(service) {
    await service.reconcileInterruptedRuns()
  },
  async dispose(service) {
    await service.dispose()
  },
})
