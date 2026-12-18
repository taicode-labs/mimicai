import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
import { assessTurboStage } from '@helpers/benchmark'
import { digestJson } from '@helpers/canonical-json'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type {
  ExecutedRequest,
  ExecutionPlanCoordinator,
  ExecutionTarget,
  ExecutionTrigger,
  ObservationContext,
} from '@modules/execution'
import {
  executeFormalRequest,
  executeProbeRequest,
  resolveExecutionPath,
} from '@modules/execution'
import type {
  ExperimentSpecificationDefinition,
  ExperimentSpecificationService,
} from '@modules/experiment'
import { experimentSpecificationService } from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { InstrumentationService } from '@modules/instrumentation'
import { instrumentationService } from '@modules/instrumentation'
import {
  createSystemMonotonicClock,
  elapsedMonotonic,
  STARTUP_COMPARISON_GROUP_CONCURRENCY,
} from '@modules/measurement'
import type { ObservationPipeline } from '@modules/observation'
import { observationPipelineService } from '@modules/observation'
import { replayService } from '@modules/replay/service'
import { refreshRunListProjection } from '@modules/report/projection'
import type { TaskRow, TaskService } from '@modules/task/service'
import { taskService } from '@modules/task/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { Agent } from 'undici'

import type { RunEnvironment } from './schema'
import { RunEnvironmentSchema } from './schema'

export type RunnerService = ReturnType<typeof createRunnerService>

export interface RunnerTaskSnapshot {
  readonly id: string
  readonly name: string
  readonly experimentSpecificationId: string
  readonly definition: ExperimentSpecificationDefinition
  readonly environment: RunEnvironment
  readonly target: ExecutionTarget
}

async function snapshotOf(task: TaskRow, gateways: GatewayService, experiments: ExperimentSpecificationService): Promise<RunnerTaskSnapshot> {
  const experimentSpecification = task.experimentSpecification
  const definition = experiments.definitionOf(experimentSpecification)
  const connection = await gateways.resolveEndpointConnection(experimentSpecification.gatewayEndpointId)
  if (connection.mimicaiBaseUrl === null || connection.mimicaiBaseUrl.trim() === '') {
    throw new UserError(
      'GATEWAY_MIMICAI_BASE_URL_REQUIRED',
      { gatewayId: connection.gatewayId },
      `网关「${connection.gatewayName}」尚未配置 MimicAI 地址，无法执行直连对照探测`,
    )
  }
  const path = resolveExecutionPath(connection.protocol, {
    model: definition.requestConfiguration.model,
    streaming: definition.requestConfiguration.streaming,
    recordedPath: experimentSpecification.datasetRevision?.requestPath ?? null,
  })
  if (path.trim() === '') {
    throw new UserError(
      'INVALID_EXPERIMENT_SPECIFICATION',
      { field: 'requestConfiguration.model' },
      '实验规格无法解析请求路径',
    )
  }
  const datasetName = experimentSpecification.datasetRevision?.dataset.name ?? null
  const environment = RunEnvironmentSchema.parse({
    version: 1,
    gatewayId: connection.gatewayId,
    gatewayName: connection.gatewayName,
    gatewayEndpointId: connection.gatewayEndpointId,
    gatewayBaseUrl: connection.baseUrl,
    mimicaiBaseUrl: connection.mimicaiBaseUrl,
    protocol: connection.protocol,
    datasetRevisionId: experimentSpecification.datasetRevisionId,
    datasetName,
  })
  return {
    id: task.id,
    name: task.name,
    experimentSpecificationId: task.experimentSpecificationId,
    definition,
    environment,
    target: {
      gatewayId: connection.gatewayId,
      gatewayName: connection.gatewayName,
      gatewayBaseUrl: connection.baseUrl,
      mimicaiBaseUrl: connection.mimicaiBaseUrl,
      apiKey: connection.apiKey,
      protocol: connection.protocol,
      model: definition.requestConfiguration.model,
      prompt: definition.requestConfiguration.prompt,
      datasetRevisionId: experimentSpecification.datasetRevisionId,
      datasetName,
      streaming: definition.requestConfiguration.streaming,
      timeoutMilliseconds: definition.executionConfiguration.timeoutMilliseconds,
      timing: {
        latencyMilliseconds: definition.measurementConfiguration.expectedLatencyMilliseconds,
        generationSpeed: definition.measurementConfiguration.expectedGenerationSpeed,
        latencyJitter: definition.measurementConfiguration.expectedLatencyJitter,
        generationSpeedJitter: definition.measurementConfiguration.expectedGenerationSpeedJitter,
      },
    },
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createRunnerService(db: Database, datasets: DatasetRevisionService, experiments: ExperimentSpecificationService, tasks: TaskService, gateways: GatewayService, pipeline: ObservationPipeline, instrumentation: InstrumentationService, planCoordinator: ExecutionPlanCoordinator) {
  const dispatcher = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
  const clock = createSystemMonotonicClock()
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()

  async function executeRun(runId: string, snapshot: RunnerTaskSnapshot): Promise<void> {
    const run = await db.experimentRun.findUnique({ where: { id: runId } })
    if (run === null || run.status !== 'Pending') return
    const trigger = run.trigger
    const target = snapshot.target
    const executionConfiguration = snapshot.definition.executionConfiguration
    const measurementConfiguration = snapshot.definition.measurementConfiguration

    const controller = new AbortController()
    controllers.set(runId, controller)
    const startedTime = new Date()
    const transitioned = await db.experimentRun.updateMany({
      where: { id: runId, status: 'Pending' },
      data: { status: 'Running', startedTime },
    })
    if (transitioned.count === 0) {
      controllers.delete(runId)
      return
    }
    const instrumentRun = instrumentation.beginRun(runId)
    let instrumentRunEnded = false
    function endInstrumentRun(): void {
      if (instrumentRunEnded) return
      instrumentRunEnded = true
      instrumentRun.end()
    }
    await gateways.markUsed(target.gatewayId, startedTime).catch(() => {
      // 网关最近使用时间是展示元数据，不应阻断运行。
    })

    const entries = target.datasetRevisionId === null
      ? []
      : datasets.entriesOfDatasetRevisionId(target.datasetRevisionId)
    const runStarted = clock.now()
    let probeSequence = 0
    let startupComparisonSequence = 0

    function offsetFrom(started: ReturnType<typeof clock.now>): number {
      return elapsedMonotonic(started, clock.now()).durationMilliseconds
    }

    async function probeStartupGroups(context: ObservationContext, requestIndex: number, groupCount: number): Promise<void> {
      if (groupCount <= 0 || controller.signal.aborted) return
      instrumentRun.setContext({
        stage: context.stage,
        concurrency: context.concurrency,
        connectionMode: context.connectionMode,
      })
      const workerCount = Math.min(groupCount, STARTUP_COMPARISON_GROUP_CONCURRENCY)
      await Promise.all(Array.from({ length: workerCount }, async (_, workerIndex) => {
        for (
          let sampleIndex = workerIndex;
          sampleIndex < groupCount;
          sampleIndex += workerCount
        ) {
          if (controller.signal.aborted) return
          const offsetMilliseconds = offsetFrom(runStarted)
          const comparisonGroup = {
            id: randomUUID(),
            purpose: 'startup' as const,
            sequence: startupComparisonSequence,
            batchId: context.batchId,
            startedTime: new Date(),
          }
          startupComparisonSequence += 1
          const gatewaySequence = probeSequence
          probeSequence += 1
          const mimicaiSequence = probeSequence
          probeSequence += 1
          const [gatewayResult, mimicaiResult] = await Promise.all([
            executeProbeRequest({
              target,
              entries,
              executionId: runId,
              requestIndex,
              sampleIndex,
              sampleCount: groupCount,
              context,
              probeEndpoint: 'gateway',
              signal: controller.signal,
              dispatcher,
              clock,
            }),
            executeProbeRequest({
              target,
              entries,
              executionId: runId,
              requestIndex,
              sampleIndex,
              sampleCount: groupCount,
              context,
              probeEndpoint: 'mimicai',
              signal: controller.signal,
              dispatcher,
              clock,
            }),
          ])
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Probe',
            trigger,
            runId,
            sequence: gatewaySequence,
            offsetMilliseconds,
            result: gatewayResult,
            comparisonGroup,
          })
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Probe',
            trigger,
            runId,
            sequence: mimicaiSequence,
            offsetMilliseconds,
            result: mimicaiResult,
            comparisonGroup,
          })
        }
      }))
    }

    try {
      const warmupContext: ObservationContext = {
        phase: 'warmup',
        batchId: `${runId}:warmup`,
        stage: 'warmup',
        concurrency: executionConfiguration.concurrency,
        connectionMode: executionConfiguration.connectionMode,
      }
      instrumentRun.setContext({
        stage: warmupContext.stage,
        concurrency: warmupContext.concurrency,
        connectionMode: warmupContext.connectionMode,
      })
      const warmupStarted = clock.now()
      const warmupWorkerCount = Math.min(
        executionConfiguration.concurrency,
        executionConfiguration.warmupRequests,
      )
      await Promise.all(Array.from({ length: warmupWorkerCount }, async (_, workerIndex) => {
        for (
          let index = workerIndex;
          index < executionConfiguration.warmupRequests;
          index += warmupWorkerCount
        ) {
          if (controller.signal.aborted) return
          const offsetMilliseconds = offsetFrom(warmupStarted)
          const result = await executeFormalRequest({
            target,
            entries,
            executionId: runId,
            index,
            requestKey: `warmup:${index}`,
            context: warmupContext,
            signal: controller.signal,
            dispatcher,
            planCoordinator,
            clock,
          })
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Warmup',
            trigger,
            runId,
            sequence: index,
            offsetMilliseconds,
            result,
          })
        }
      }))

      const formalStarted = clock.now()
      let nextIndex = 0
      async function runFormalBatch(requestCount: number, concurrency: number, context: ObservationContext): Promise<ExecutedRequest[]> {
        instrumentRun.setContext({
          stage: context.stage,
          concurrency: context.concurrency,
          connectionMode: context.connectionMode,
        })
        const results: ExecutedRequest[] = []
        let cursor = 0

        while (cursor < requestCount && !controller.signal.aborted) {
          const batchStart = cursor
          const batchEnd = Math.min(requestCount, batchStart + Math.max(1, concurrency))
          cursor = batchEnd
          const workerCount = Math.min(concurrency, batchEnd - batchStart)
          await Promise.all(Array.from({ length: workerCount }, async (_, workerIndex) => {
            for (let batchIndex = batchStart + workerIndex; batchIndex < batchEnd; batchIndex += workerCount) {
              if (controller.signal.aborted) return
              const sequence = nextIndex
              nextIndex += 1
              const offsetMilliseconds = offsetFrom(formalStarted)
              const comparisonGroup = {
                id: randomUUID(),
                purpose: 'measurement' as const,
                sequence,
                batchId: context.batchId,
                startedTime: new Date(),
              }
              const gatewayProbeSequence = probeSequence
              probeSequence += 1
              const mimicaiProbeSequence = probeSequence
              probeSequence += 1
              const [formalResult, gatewayProbeResult, mimicaiProbeResult] = await Promise.all([
                executeFormalRequest({
                  target,
                  entries,
                  executionId: runId,
                  index: sequence,
                  requestKey: `formal:${sequence}`,
                  context,
                  signal: controller.signal,
                  dispatcher,
                  planCoordinator,
                  clock,
                }),
                executeProbeRequest({
                  target,
                  entries,
                  executionId: runId,
                  requestIndex: sequence,
                  sampleIndex: 0,
                  sampleCount: 1,
                  context,
                  probeEndpoint: 'gateway',
                  signal: controller.signal,
                  dispatcher,
                  clock,
                }),
                executeProbeRequest({
                  target,
                  entries,
                  executionId: runId,
                  requestIndex: sequence,
                  sampleIndex: 0,
                  sampleCount: 1,
                  context,
                  probeEndpoint: 'mimicai',
                  signal: controller.signal,
                  dispatcher,
                  clock,
                }),
              ])
              results.push(formalResult)
              pipeline.enqueue({
                source: 'Experiment',
                phase: 'Formal',
                trigger,
                runId,
                sequence,
                offsetMilliseconds,
                result: formalResult,
                comparisonGroup,
              })
              pipeline.enqueue({
                source: 'Experiment',
                phase: 'Probe',
                trigger,
                runId,
                sequence: gatewayProbeSequence,
                offsetMilliseconds,
                result: gatewayProbeResult,
                comparisonGroup,
              })
              pipeline.enqueue({
                source: 'Experiment',
                phase: 'Probe',
                trigger,
                runId,
                sequence: mimicaiProbeSequence,
                offsetMilliseconds,
                result: mimicaiProbeResult,
                comparisonGroup,
              })
            }
          }))
        }
        return results
      }

      const startupContext: ObservationContext = {
        phase: 'formal',
        batchId: `${runId}:startup`,
        stage: 'startup',
        concurrency: Math.min(
          200,
          executionConfiguration.concurrency,
          executionConfiguration.requestsPerStage,
        ),
        connectionMode: executionConfiguration.connectionMode,
      }
      await probeStartupGroups(
        startupContext,
        0,
        measurementConfiguration.startupComparisonGroupCount,
      )

      if (executionConfiguration.turbo) {
        let concurrency = Math.min(
          200,
          executionConfiguration.concurrency,
          executionConfiguration.requestsPerStage,
        )
        let previousScore: number | null = null
        for (;;) {
          if (controller.signal.aborted) break
          const context: ObservationContext = {
            phase: 'formal',
            batchId: `${runId}:formal:turbo:${concurrency}`,
            stage: 'turbo',
            concurrency,
            connectionMode: executionConfiguration.connectionMode,
          }
          const results = await runFormalBatch(
            executionConfiguration.requestsPerStage,
            concurrency,
            context,
          )
          if (controller.signal.aborted) break

          const successful = results.filter((result) => result.succeeded)
          const degraded = results.length < executionConfiguration.requestsPerStage
            || successful.length !== results.length
          const assessment = assessTurboStage(results)

          if (degraded) break
          if (previousScore !== null && assessment.score < previousScore) break
          previousScore = assessment.score

          const nextConcurrency = Math.min(
            200,
            executionConfiguration.requestsPerStage,
            concurrency * 2,
          )
          if (nextConcurrency <= concurrency) break
          concurrency = nextConcurrency
        }
      } else {
        const context: ObservationContext = {
          phase: 'formal',
          batchId: `${runId}:formal:fixed:${executionConfiguration.concurrency}`,
          stage: 'fixed',
          concurrency: executionConfiguration.concurrency,
          connectionMode: executionConfiguration.connectionMode,
        }
        await runFormalBatch(
          executionConfiguration.requestsPerStage,
          executionConfiguration.concurrency,
          context,
        )
      }

      endInstrumentRun()
      await pipeline.flush()
      await instrumentation.flush()
      const formalSuccess = await db.observation.count({
        where: { runId, phase: 'Formal', succeeded: true },
      })
      const status = controller.signal.aborted
        ? 'Cancelled'
        : formalSuccess > 0
          ? 'Success'
          : 'Failed'
      await db.experimentRun.update({
        where: { id: runId },
        data: {
          status,
          finishedTime: new Date(),
          errorMessage: status === 'Failed' ? '正式请求均未成功' : null,
        },
      })
      await refreshRunListProjection(db, runId)
    } catch (error) {
      await pipeline.flush().catch((flushError: unknown) => {
        console.error('[runner] failed to flush observations after error', {
          runId,
          error: flushError,
        })
      })
      endInstrumentRun()
      await instrumentation.flush().catch((flushError: unknown) => {
        console.error('[runner] failed to flush instrument samples after error', {
          runId,
          error: flushError,
        })
      })
      await db.experimentRun.update({
        where: { id: runId },
        data: {
          status: 'Failed',
          finishedTime: new Date(),
          errorMessage: errorText(error).slice(0, 1000),
        },
      }).catch(() => {})
      await refreshRunListProjection(db, runId).catch((projectionError: unknown) => {
        console.error('[runner] failed to refresh failed-run projection', {
          runId,
          error: projectionError,
        })
      })
    } finally {
      endInstrumentRun()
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

  async function startTask(task: TaskRow, trigger: ExecutionTrigger) {
    if (await tasks.busy(task.id)) {
      throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
    }
    const snapshot = await snapshotOf(task, gateways, experiments)
    const environment = snapshot.environment
    const run = await db.experimentRun.create({
      data: {
        taskId: task.id,
        taskName: task.name,
        experimentSpecificationId: snapshot.experimentSpecificationId,
        environment: environment as unknown as Prisma.InputJsonValue,
        environmentFingerprint: digestJson(environment),
        trigger,
        status: 'Pending',
      },
    })
    track(run.id, snapshot)
    return run
  }

  async function runNow(taskId: string) {
    return startTask(await tasks.requireTask(taskId), 'manual')
  }

  async function cancelRun(runId: string): Promise<boolean> {
    const run = await db.experimentRun.findUnique({ where: { id: runId }, select: { status: true } })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    if (run.status !== 'Pending' && run.status !== 'Running') return false

    const pendingCancelled = await db.experimentRun.updateMany({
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
    const interrupted = await db.experimentRun.findMany({
      where: { status: { in: ['Pending', 'Running'] } },
      select: { id: true },
    })
    await db.experimentRun.updateMany({
      where: { status: { in: ['Pending', 'Running'] } },
      data: {
        status: 'Failed',
        finishedTime: new Date(),
        errorMessage: '服务重启，运行已中断',
      },
    })
    await Promise.all(interrupted.map((run) => (
      refreshRunListProjection(db, run.id).catch((error: unknown) => {
        console.error('[runner] failed to reconcile list projection', { runId: run.id, error })
      })
    )))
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
  uses: [
    databaseStore,
    datasetRevisionService,
    experimentSpecificationService,
    taskService,
    gatewayService,
    replayService,
    observationPipelineService,
    instrumentationService,
  ] as const,
  create: (ctx) => createRunnerService(
    ctx.stores.database,
    ctx.services.datasetRevision,
    ctx.services.experimentSpecification,
    ctx.services.task,
    ctx.services.gateway,
    ctx.services.observationPipeline,
    ctx.services.instrumentation,
    {
      prepare: (input) => ctx.services.replay.prepare(input),
      planStatus: (planId) => ctx.services.replay.planStatus(planId),
    },
  ),
  async init(service) {
    await service.reconcileInterruptedRuns()
  },
  async dispose(service) {
    await service.dispose()
  },
})
