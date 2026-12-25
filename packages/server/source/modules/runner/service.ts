import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type {
  ExecutedRequest,
  ExecutionPlanCoordinator,
  ExecutionTrigger,
  ObservationContext,
} from '@modules/execution'
import {
  annotateTargetResults,
  capturePostWitness as capturePostWitnessRequest,
  createFreshConnectionDispatcher,
  executeFormalRequest,
  executeProbeRequest,
} from '@modules/execution'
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
import {
  gatewayAvailabilityOfObservation,
  loadExecutionObservationFacts,
  observationPipelineService,
} from '@modules/observation'
import { replayService } from '@modules/replay/service'
import { loadTestAnalysisSnapshot } from '@modules/report/projection'
import {
  advanceTurboTrend,
  assessTurboStage,
  type TurboTrendState,
} from '@modules/runner/benchmark'
import type { TestSpecificationService } from '@modules/specification'
import { testSpecificationService } from '@modules/specification'
import type { TaskRow, TaskService } from '@modules/task/service'
import { taskService } from '@modules/task/service'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'
import { defineService } from '@taicode/common-server'

import {
  type RunnerTaskSnapshot,
  snapshotOf,
} from './task-snapshot'

export type RunnerService = ReturnType<typeof createRunnerService>

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createRunnerService(db: Database, datasets: DatasetRevisionService, specifications: TestSpecificationService, tasks: TaskService, gateways: GatewayService, pipeline: ObservationPipeline, instrumentation: InstrumentationService, planCoordinator: ExecutionPlanCoordinator) {
  const dispatcher = createFreshConnectionDispatcher()
  const clock = createSystemMonotonicClock()
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()

  async function executeExecution(executionId: string, snapshot: RunnerTaskSnapshot): Promise<void> {
    const execution = await db.testExecution.findUnique({ where: { id: executionId } })
    if (execution === null || execution.status !== 'Pending') return
    const trigger = execution.trigger
    const target = snapshot.target
    const executionConfiguration = snapshot.definition.executionConfiguration
    const measurementConfiguration = snapshot.definition.measurementConfiguration

    const controller = new AbortController()
    controllers.set(executionId, controller)
    const startedTime = new Date()
    const transitioned = await db.testExecution.updateMany({
      where: { id: executionId, status: 'Pending' },
      data: { status: 'Running', startedTime },
    })
    if (transitioned.count === 0) {
      controllers.delete(executionId)
      return
    }
    const instrumentExecution = instrumentation.beginExecution(executionId)
    let instrumentExecutionEnded = false
    function endInstrumentExecution(): void {
      if (instrumentExecutionEnded) return
      instrumentExecutionEnded = true
      instrumentExecution.end()
    }
    await gateways.markUsed(target.gatewayId, startedTime).catch(() => {
      // 网关最近使用时间是展示元数据，不应阻断运行。
    })

    const entries = target.requestDatasetRevisionId === null
      ? []
      : datasets.entriesOfDatasetRevisionId(target.requestDatasetRevisionId)
    const executionStarted = clock.now()
    let probeSequence = 0
    let startupComparisonSequence = 0

    function offsetFrom(started: ReturnType<typeof clock.now>): number {
      return elapsedMonotonic(started, clock.now()).durationMilliseconds
    }

    async function capturePostWitness(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, requestIndex: number, postSampleIndex: number, context: ObservationContext): Promise<ExecutedRequest | null> {
      return capturePostWitnessRequest({
        target,
        entries,
        executionId: executionId,
        requestIndex,
        postSampleIndex,
        context,
        targetResults,
        mimicaiProbe,
        signal: controller.signal,
        dispatcher,
        planCoordinator,
        clock,
      })
    }

    async function probeStartupGroups(context: ObservationContext, requestIndex: number, groupCount: number): Promise<void> {
      if (groupCount <= 0 || controller.signal.aborted) return
      instrumentExecution.setContext({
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
          const offsetMilliseconds = offsetFrom(executionStarted)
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
              executionId: executionId,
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
              executionId: executionId,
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
            source: 'Test',
            phase: 'Probe',
            trigger,
            executionId,
            sequence: gatewaySequence,
            offsetMilliseconds,
            result: annotatedGatewayResult,
            comparisonGroup,
          })
          pipeline.enqueue({
            source: 'Test',
            phase: 'Probe',
            trigger,
            executionId,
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
      async function executeFormalBatch(requestCount: number, concurrency: number, context: ObservationContext): Promise<ExecutedRequest[]> {
        instrumentExecution.setContext({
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
              executionId: executionId,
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
              executionId: executionId,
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
              source: 'Test',
              phase: 'Probe',
              trigger,
              executionId,
              sequence: gatewayProbeSequence,
              offsetMilliseconds: probeOffsetMilliseconds,
              result: annotatedGatewayProbe,
              comparisonGroup,
            })
            pipeline.enqueue({
              source: 'Test',
              phase: 'Probe',
              trigger,
              executionId,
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
                executionId: executionId,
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
            source: 'Test',
            phase: 'Probe',
            trigger,
            executionId,
            sequence: gatewayProbeSequence,
            offsetMilliseconds: probeOffsetMilliseconds,
            result: annotatedGatewayProbe ?? gatewayProbeResult,
            comparisonGroup,
          })
          pipeline.enqueue({
            source: 'Test',
            phase: 'Probe',
            trigger,
            executionId,
            sequence: mimicaiProbeSequence,
            offsetMilliseconds: probeOffsetMilliseconds,
            result: mimicaiProbeResult,
            comparisonGroup,
          })
          for (const [batchIndex, item] of batchResults.entries()) {
            const formalResult = annotatedFormalResults[batchIndex] ?? item.result
            results.push(formalResult)
            pipeline.enqueue({
              source: 'Test',
              phase: 'Formal',
              trigger,
              executionId,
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
        batchId: `${executionId}:startup`,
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
            batchId: `${executionId}:formal:turbo:${concurrency}`,
            stage: 'turbo',
            concurrency,
            connectionMode: executionConfiguration.connectionMode,
          }
          const results = await executeFormalBatch(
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
          batchId: `${executionId}:formal:fixed:${executionConfiguration.concurrency}`,
          stage: 'fixed',
          concurrency: executionConfiguration.concurrency,
          connectionMode: executionConfiguration.connectionMode,
        }
        await executeFormalBatch(
          executionConfiguration.requestsPerStage,
          executionConfiguration.concurrency,
          context,
        )
      }

      endInstrumentExecution()
      await pipeline.flush()
      await instrumentation.flush()
      const facts = await loadExecutionObservationFacts(db, executionId)
      const formalFacts = facts.filter((row) => row.phase === 'Formal')
      const formalSuccess = formalFacts.filter((row) => row.succeeded).length
      const availability = formalFacts.map((row) => gatewayAvailabilityOfObservation({
        targetGateway: true,
        succeeded: row.succeeded,
        errorCode: row.errorCode,
        planAssociationValid: row.plan?.associationValid ?? null,
        metadata: row.metadata,
      }))
      const formalGatewayFailed = availability.filter((value) => value === 'gateway_failed').length
      const formalExcluded = availability.filter((value) => (
        value !== 'available' && value !== 'gateway_failed'
      )).length
      const status = controller.signal.aborted
        ? 'Cancelled'
        : formalSuccess > 0
          ? 'Success'
          : 'Failed'
      await db.testExecution.update({
        where: { id: executionId },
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
      await loadTestAnalysisSnapshot(db, executionId).catch((error: unknown) => {
        console.error('[runner] failed to materialize test analysis snapshot', {
          executionId,
          error,
        })
      })
    } catch (error) {
      await pipeline.flush().catch((flushError: unknown) => {
        console.error('[runner] failed to flush observations after error', {
          executionId,
          error: flushError,
        })
      })
      endInstrumentExecution()
      await instrumentation.flush().catch((flushError: unknown) => {
        console.error('[runner] failed to flush instrument samples after error', {
          executionId,
          error: flushError,
        })
      })
      await db.testExecution.update({
        where: { id: executionId },
        data: {
          status: 'Failed',
          finishedTime: new Date(),
          errorMessage: errorText(error).slice(0, 1000),
        },
      }).catch(() => {})
      await loadTestAnalysisSnapshot(db, executionId).catch((snapshotError: unknown) => {
        console.error('[runner] failed to materialize failed test analysis snapshot', {
          executionId,
          error: snapshotError,
        })
      })
    } finally {
      endInstrumentExecution()
      controllers.delete(executionId)
    }
  }

  function track(executionId: string, target: RunnerTaskSnapshot): void {
    const job = executeExecution(executionId, target).catch((error: unknown) => {
      console.error('[runner] execution failed', { executionId, error })
    })
    jobs.set(executionId, job)
    void job.finally(() => {
      if (jobs.get(executionId) === job) jobs.delete(executionId)
    })
  }

  async function startTask(task: TaskRow, trigger: ExecutionTrigger) {
    if (await tasks.busy(task.id)) {
      throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
    }
    const snapshot = await snapshotOf(task, gateways, specifications)
    const environment = snapshot.environment
    const execution = await db.$transaction(async (tx) => {
      // 同一任务的 busy 检查与创建必须原子完成，否则手动触发和调度可能同时创建运行。
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-execution:${task.id}`}))::text`
      const running = await tx.testExecution.findFirst({
        where: { taskId: task.id, status: { in: ['Pending', 'Running'] } },
        select: { id: true },
      })
      if (running !== null) {
        throw new UserError('TEST_TASK_BUSY', { taskId: task.id }, '该任务已有正在执行或等待中的运行')
      }
      return tx.testExecution.create({
        data: {
          taskId: task.id,
          taskName: task.name,
          testSpecificationId: snapshot.testSpecificationId,
          environment: environment as unknown as Prisma.InputJsonValue,
          environmentFingerprint: digestJson(environment),
          trigger,
          status: 'Pending',
        },
      })
    })
    track(execution.id, snapshot)
    return execution
  }

  async function executeTask(taskId: string) {
    return startTask(await tasks.requireTask(taskId), 'manual')
  }

  async function cancelExecution(executionId: string): Promise<boolean> {
    const execution = await db.testExecution.findUnique({
      where: { id: executionId },
      select: { status: true },
    })
    if (execution === null) {
      throw new UserError('TEST_EXECUTION_NOT_FOUND', { executionId })
    }
    if (execution.status !== 'Pending' && execution.status !== 'Running') return false

    const pendingCancelled = await db.testExecution.updateMany({
      where: { id: executionId, status: 'Pending' },
      data: { status: 'Cancelled', finishedTime: new Date() },
    })
    if (pendingCancelled.count > 0) {
      await loadTestAnalysisSnapshot(db, executionId).catch((error: unknown) => {
        console.error('[runner] failed to materialize cancelled test analysis snapshot', {
          executionId,
          error,
        })
      })
      return true
    }

    const controller = controllers.get(executionId)
    if (controller === undefined) return false
    controller.abort()
    return true
  }

  async function reconcileInterruptedRuns(): Promise<void> {
    const interrupted = await db.testExecution.findMany({
      where: { status: { in: ['Pending', 'Running'] } },
      select: { id: true },
    })
    if (interrupted.length === 0) return
    await db.testExecution.updateMany({
      where: { id: { in: interrupted.map((execution) => execution.id) } },
      data: {
        status: 'Failed',
        finishedTime: new Date(),
        errorMessage: '服务重启，运行已中断',
      },
    })
    await Promise.all(interrupted.map((execution) => (
      loadTestAnalysisSnapshot(db, execution.id).catch((error: unknown) => {
        console.error('[runner] failed to materialize interrupted run snapshot', {
          executionId: execution.id,
          error,
        })
      })
    )))
  }

  return {
    startTask,
    executeTask,
    cancelExecution,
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
    testSpecificationService,
    taskService,
    gatewayService,
    replayService,
    observationPipelineService,
    instrumentationService,
  ] as const,
  create: (ctx) => createRunnerService(
    ctx.stores.database,
    ctx.services.datasetRevision,
    ctx.services.testSpecification,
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
