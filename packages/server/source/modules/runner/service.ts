import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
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
  annotatedGatewayAvailability,
  availabilityEvidenceOf,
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
import {
  advanceTurboTrend,
  assessTurboStage,
  type TurboTrendState,
} from '@modules/runner/benchmark'
import type { TaskRow, TaskService } from '@modules/task/service'
import { taskService } from '@modules/task/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'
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
      `网关「${connection.gatewayName}」尚未配置 MimicAI 地址，无法执行直连空任务探测`,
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
      taskId: task.id,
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

    async function capturePostWitness(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, requestIndex: number, postSampleIndex: number, context: ObservationContext): Promise<ExecutedRequest | null> {
      if (
        controller.signal.aborted
        || mimicaiProbe.probeEndpoint !== 'mimicai'
        || !mimicaiProbe.succeeded
      ) {
        return null
      }
      const needsWitness = targetResults.some((result) => (
        !result.succeeded
        && result.errorCode !== 'ABORTED'
        && result.errorCode !== 'PLAN_PREPARE_FAILED'
        && result.errorCode !== 'PLAN_INTEGRITY_INVALID'
      ))
      if (!needsWitness) return null
      try {
        return await executeProbeRequest({
          target,
          entries,
          executionId: runId,
          requestIndex,
          sampleIndex: postSampleIndex,
          sampleCount: 1,
          context,
          probeEndpoint: 'mimicai',
          signal: controller.signal,
          dispatcher,
          planCoordinator,
          clock,
        })
      } catch {
        return null
      }
    }

    function annotateTargetResults(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, postWitness: ExecutedRequest | null): ExecutedRequest[] {
      const evidence = availabilityEvidenceOf(mimicaiProbe, postWitness)
      return targetResults.map((result) => (
        annotatedGatewayAvailability(result, evidence).result
      ))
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
              planCoordinator,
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
              planCoordinator,
              clock,
            }),
          ])
          const postWitness = await capturePostWitness(
            [gatewayResult],
            mimicaiResult,
            requestIndex,
            groupCount + sampleIndex,
            context,
          )
          const annotatedGatewayResult = annotateTargetResults(
            [gatewayResult],
            mimicaiResult,
            postWitness,
          )[0] ?? gatewayResult
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Probe',
            trigger,
            runId,
            sequence: gatewaySequence,
            offsetMilliseconds,
            result: annotatedGatewayResult,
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
      const formalStarted = clock.now()
      let nextFormalSequence = 0
      let nextComparisonSequence = 0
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
          const batchSize = batchEnd - batchStart
          const comparisonGroup = {
            id: randomUUID(),
            purpose: 'measurement' as const,
            sequence: nextComparisonSequence,
            batchId: context.batchId,
            startedTime: new Date(),
          }
          nextComparisonSequence += 1

          // 每批正式请求发送前只做一组空任务探测，本批共享这组基线，
          // 避免探测请求与被测负载争抢网关并发。
          const gatewayProbeSequence = probeSequence
          probeSequence += 1
          const mimicaiProbeSequence = probeSequence
          probeSequence += 1
          const probeOffsetMilliseconds = offsetFrom(formalStarted)
          const [gatewayProbeResult, mimicaiProbeResult] = await Promise.all([
            executeProbeRequest({
              target,
              entries,
              executionId: runId,
              requestIndex: batchStart,
              sampleIndex: 0,
              sampleCount: 1,
              context,
              probeEndpoint: 'gateway',
              signal: controller.signal,
              dispatcher,
              planCoordinator,
              clock,
            }),
            executeProbeRequest({
              target,
              entries,
              executionId: runId,
              requestIndex: batchStart,
              sampleIndex: 0,
              sampleCount: 1,
              context,
              probeEndpoint: 'mimicai',
              signal: controller.signal,
              dispatcher,
              planCoordinator,
              clock,
            }),
          ])
          if (controller.signal.aborted) {
            const annotatedGatewayProbe = annotateTargetResults(
              [gatewayProbeResult],
              mimicaiProbeResult,
              null,
            )[0] ?? gatewayProbeResult
            pipeline.enqueue({
              source: 'Experiment',
              phase: 'Probe',
              trigger,
              runId,
              sequence: gatewayProbeSequence,
              offsetMilliseconds: probeOffsetMilliseconds,
              result: annotatedGatewayProbe,
              comparisonGroup,
            })
            pipeline.enqueue({
              source: 'Experiment',
              phase: 'Probe',
              trigger,
              runId,
              sequence: mimicaiProbeSequence,
              offsetMilliseconds: probeOffsetMilliseconds,
              result: mimicaiProbeResult,
              comparisonGroup,
            })
            break
          }

          const batchSequenceStart = nextFormalSequence
          nextFormalSequence += batchSize
          const batchResults = (await Promise.all(
            Array.from({ length: batchSize }, async (_, batchIndex) => {
              if (controller.signal.aborted) return null
              const sequence = batchSequenceStart + batchIndex
              const offsetMilliseconds = offsetFrom(formalStarted)
              const formalResult = await executeFormalRequest({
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
              })
              return {
                sequence,
                offsetMilliseconds,
                result: formalResult,
              }
            }),
          )).filter((item): item is NonNullable<typeof item> => item !== null)
          const postWitness = await capturePostWitness(
            [gatewayProbeResult, ...batchResults.map((item) => item.result)],
            mimicaiProbeResult,
            batchStart,
            batchSize + 1,
            context,
          )
          const [annotatedGatewayProbe, ...annotatedFormalResults] = annotateTargetResults(
            [gatewayProbeResult, ...batchResults.map((item) => item.result)],
            mimicaiProbeResult,
            postWitness,
          )
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Probe',
            trigger,
            runId,
            sequence: gatewayProbeSequence,
            offsetMilliseconds: probeOffsetMilliseconds,
            result: annotatedGatewayProbe ?? gatewayProbeResult,
            comparisonGroup,
          })
          pipeline.enqueue({
            source: 'Experiment',
            phase: 'Probe',
            trigger,
            runId,
            sequence: mimicaiProbeSequence,
            offsetMilliseconds: probeOffsetMilliseconds,
            result: mimicaiProbeResult,
            comparisonGroup,
          })
          for (const [batchIndex, item] of batchResults.entries()) {
            const formalResult = annotatedFormalResults[batchIndex] ?? item.result
            results.push(formalResult)
            pipeline.enqueue({
              source: 'Experiment',
              phase: 'Formal',
              trigger,
              runId,
              sequence: item.sequence,
              offsetMilliseconds: item.offsetMilliseconds,
              result: formalResult,
              comparisonGroup,
            })
          }
          if (controller.signal.aborted) break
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
        let trend: TurboTrendState = { previousScore: null, consecutiveDeclines: 0 }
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
          const trendUpdate = advanceTurboTrend(trend, assessment.score)
          if (trendUpdate.confirmedDecline) break
          trend = trendUpdate.state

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
      const [formalSuccess, formalGatewayFailed, formalExcluded] = await Promise.all([
        db.observation.count({
          where: { runId, phase: 'Formal', succeeded: true },
        }),
        db.observation.count({
          where: {
            runId,
            phase: 'Formal',
            gatewayAvailability: 'GatewayFailed',
          },
        }),
        db.observation.count({
          where: {
            runId,
            phase: 'Formal',
            gatewayAvailability: {
              in: ['SimulatorUnavailable', 'MeasurementInvalid', 'NotSent', 'Interrupted', 'Inconclusive'],
            },
          },
        }),
      ])
      const status = controller.signal.aborted
        ? 'Cancelled'
        : formalSuccess > 0
          ? 'Success'
          : 'Failed'
      await refreshRunListProjection(db, runId)
      await db.experimentRun.update({
        where: { id: runId },
        data: {
          status,
          finishedTime: new Date(),
          errorMessage: status === 'Failed'
            ? formalGatewayFailed === 0 && formalExcluded > 0
              ? '模拟环境不可用或测量无效，正式请求未获得有效结果'
              : '目标网关未成功处理正式请求'
            : null,
        },
      })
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
    const run = await db.$transaction(async (tx) => {
      // 同一任务的 busy 检查与创建必须原子完成，否则手动触发和调度可能同时创建运行。
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-run:${task.id}`}))`
      const running = await tx.experimentRun.findFirst({
        where: { taskId: task.id, status: { in: ['Pending', 'Running'] } },
        select: { id: true },
      })
      if (running !== null) {
        throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
      }
      return tx.experimentRun.create({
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
