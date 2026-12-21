import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import type {
  ExecutedRequest,
  ExecutionPlanCoordinator,
  ExecutionTarget,
  ObservationContext,
} from '@modules/execution'
import {
  annotateTargetResults,
  capturePostWitness as capturePostWitnessRequest,
  createFreshConnectionDispatcher,
  executeFormalRequest,
  executeProbeRequest,
  executionRequestIdentity,
} from '@modules/execution'
import type { ExperimentSpecificationService } from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import type { InstrumentationService } from '@modules/instrumentation'
import {
  createSystemMonotonicClock,
  STARTUP_COMPARISON_GROUP_CONCURRENCY,
} from '@modules/measurement'
import type { MonitorSamplePhase } from '@modules/monitor/stats'
import type { ObservationPipeline } from '@modules/observation'
import type { Database } from '@root/stores/database'

import {
  monitorInclude,
  type MonitorRow,
} from './model'
import { refreshMonitorListProjection } from './projection'
import { pruneStartupComparisonGroups } from './startup-groups'
import {
  errorCode,
  GAP_REASON,
  nextGridTime,
  type NextSchedule,
  recordMonitorGap,
  sampleErrorCode,
} from './time'

export interface MonitorSamplerDependencies {
  readonly db: Database
  readonly datasets: DatasetRevisionService
  readonly experiments: ExperimentSpecificationService
  readonly gateways: GatewayService
  readonly pipeline: ObservationPipeline
  readonly instrumentation: InstrumentationService
  readonly planCoordinator: ExecutionPlanCoordinator
}

export type MonitorSampler = ReturnType<typeof createMonitorSampler>

// 监控样本必须复用同一请求条目，才能在时间轴上归入同一实验单元进行比较。
const MONITOR_REQUEST_ENTRY_INDEX = 0

export function createMonitorSampler(dependencies: MonitorSamplerDependencies) {
  const {
    db,
    datasets,
    experiments,
    gateways,
    pipeline,
    instrumentation,
    planCoordinator,
  } = dependencies
  const dispatcher = createFreshConnectionDispatcher()
  const clock = createSystemMonotonicClock()

  async function nextSequence(monitorId: string, phase: MonitorSamplePhase): Promise<number> {
    const latest = await db.observation.findFirst({
      where: {
        monitorId,
        phase: phase === 'probe' ? 'Probe' : 'Monitor',
      },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    })
    return (latest?.sequence ?? -1) + 1
  }

  async function resolveTarget(monitor: MonitorRow): Promise<ExecutionTarget> {
    const experimentSpecification = monitor.experimentSpecification
    const definition = experiments.definitionOf(experimentSpecification)
    const connection = await gateways.resolveEndpointConnection(experimentSpecification.gatewayEndpointId)
    if (connection.mimicaiBaseUrl === null || connection.mimicaiBaseUrl.trim() === '') {
      throw new UserError(
        'GATEWAY_MIMICAI_BASE_URL_REQUIRED',
        { gatewayId: connection.gatewayId },
        `网关「${connection.gatewayName}」尚未配置 MimicAI 地址，无法执行直连空任务探测`,
      )
    }
    return {
      taskId: monitor.id,
      gatewayId: connection.gatewayId,
      gatewayName: connection.gatewayName,
      gatewayBaseUrl: connection.baseUrl,
      mimicaiBaseUrl: connection.mimicaiBaseUrl,
      apiKey: connection.apiKey,
      requestProtocol: connection.protocol,
      model: definition.requestConfiguration.model,
      prompt: definition.requestConfiguration.prompt,
      requestDatasetRevisionId: experimentSpecification.requestDatasetRevisionId,
      requestDatasetName: experimentSpecification.requestDatasetRevision?.dataset.name ?? null,
      responseSource: definition.responseSource,
      responseSampleId: definition.responseSampleId,
      timingPresetId: definition.measurementConfiguration.timingPresetId,
      streaming: true,
      timeoutMilliseconds: definition.executionConfiguration.timeoutMilliseconds,
      timing: {
        latencyMilliseconds: definition.measurementConfiguration.expectedLatencyMilliseconds,
        generationSpeed: definition.measurementConfiguration.expectedGenerationSpeed,
        latencyJitter: definition.measurementConfiguration.expectedLatencyJitter,
        generationSpeedJitter: definition.measurementConfiguration.expectedGenerationSpeedJitter,
      },
    }
  }

  async function computeNextSchedule(monitorId: string, scheduledTime: Date, completedTime: Date, scheduled: boolean): Promise<NextSchedule | null> {
    const latest = await db.monitor.findUnique({
      where: { id: monitorId },
      select: {
        enabled: true,
        intervalMilliseconds: true,
        nextSampleTime: true,
      },
    })
    if (latest === null) return null
    const currentCursor = latest.nextSampleTime ?? scheduledTime
    if (!latest.enabled) {
      return {
        currentCursor,
        intervalMilliseconds: latest.intervalMilliseconds,
        nextSampleTime: null,
      }
    }
    return {
      currentCursor,
      intervalMilliseconds: latest.intervalMilliseconds,
      nextSampleTime: scheduled
        ? nextGridTime(currentCursor, completedTime, latest.intervalMilliseconds)
        : latest.nextSampleTime,
    }
  }

  async function recordTargetError(monitor: MonitorRow, scheduledTime: Date, scheduled: boolean, error: unknown): Promise<void> {
    const now = new Date()
    const schedule = await computeNextSchedule(monitor.id, scheduledTime, now, scheduled)
    const nextSampleTime = schedule?.nextSampleTime ?? null
    if (scheduled) {
      await recordMonitorGap(
        db,
        monitor.id,
        scheduledTime,
        nextSampleTime ?? new Date(scheduledTime.getTime() + monitor.intervalMilliseconds),
        GAP_REASON.targetUnavailable,
        errorCode(error),
      )
    }
    await db.monitor.update({
      where: { id: monitor.id },
      data: {
        lastSampleTime: now,
        lastStatus: 'Error',
        lastErrorCode: errorCode(error),
        nextSampleTime,
      },
    }).catch(() => {})
    await refreshMonitorListProjection(db, monitor).catch((projectionError: unknown) => {
      console.error('[monitor] failed to refresh projection after target error', {
        monitorId: monitor.id,
        error: projectionError,
      })
    })
  }

  async function recordSampleError(monitorId: string, scheduledTime: Date, scheduled: boolean, error: unknown): Promise<void> {
    const monitor = await db.monitor.findUnique({
      where: { id: monitorId },
      select: {
        id: true,
        windowDays: true,
        enabled: true,
        intervalMilliseconds: true,
      },
    })
    if (monitor === null) return
    const now = new Date()
    const schedule = await computeNextSchedule(monitorId, scheduledTime, now, scheduled)
    if (scheduled) {
      await recordMonitorGap(
        db,
        monitorId,
        scheduledTime,
        schedule?.nextSampleTime
          ?? new Date(scheduledTime.getTime() + monitor.intervalMilliseconds),
        GAP_REASON.samplingError,
        sampleErrorCode(error),
      )
    }
    await db.monitor.update({
      where: { id: monitorId },
      data: {
        lastSampleTime: now,
        lastStatus: 'Error',
        lastErrorCode: sampleErrorCode(error),
        nextSampleTime: schedule?.nextSampleTime ?? null,
      },
    }).catch(() => {})
    await refreshMonitorListProjection(db, monitor).catch((projectionError: unknown) => {
      console.error('[monitor] failed to refresh projection after sample error', {
        monitorId,
        error: projectionError,
      })
    })
  }

  async function executeSample(monitorId: string, scheduledTime: Date, scheduled: boolean, signal: AbortSignal): Promise<void> {
    const monitor = await db.monitor.findUnique({
      where: { id: monitorId },
      include: monitorInclude,
    })
    if (monitor === null || (scheduled && !monitor.enabled)) return
    const openInterval = await db.monitorScheduleInterval.findFirst({
      where: { monitorId, endTime: null },
      select: {
        id: true,
        startTime: true,
        intervalMilliseconds: true,
      },
    })
    let probeEpochStartTime = openInterval?.startTime ?? monitor.createdTime
    if (
      monitor.enabled
      && (
        openInterval === null
        || openInterval.intervalMilliseconds !== monitor.intervalMilliseconds
      )
    ) {
      const now = new Date()
      await db.$transaction(async (tx) => {
        await tx.monitorScheduleInterval.updateMany({
          where: { monitorId, endTime: null },
          data: { endTime: now },
        })
        await tx.monitorScheduleInterval.create({
          data: {
            monitorId,
            startTime: now,
            intervalMilliseconds: monitor.intervalMilliseconds,
          },
        })
      })
      probeEpochStartTime = now
    }

    let target: ExecutionTarget
    try {
      target = await resolveTarget(monitor)
    } catch (error) {
      await recordTargetError(monitor, scheduledTime, scheduled, error)
      return
    }
    const experimentSpecification = monitor.experimentSpecification
    const definition = experiments.definitionOf(experimentSpecification)
    const configuration = {
      ...definition.executionConfiguration,
      ...definition.measurementConfiguration,
    }
    const entries = experimentSpecification.requestDatasetRevisionId === null
      ? []
      : datasets.entriesOfDatasetRevisionId(experimentSpecification.requestDatasetRevisionId)
    const executionId = `monitor:${monitor.id}`
    let startupState: 'not_configured' | 'refreshed' | 'failed' = 'not_configured'
    const startupComparisonGroupCount = configuration.startupComparisonGroupCount
    const monitorSequence = await nextSequence(monitor.id, 'monitor')
    const trigger = scheduled ? 'schedule' as const : 'manual' as const
    const context: ObservationContext = {
      phase: 'monitor',
      batchId: `${monitor.id}:sample:${monitorSequence}`,
      stage: 'monitor',
      concurrency: 1,
      connectionMode: configuration.connectionMode,
    }
    const requestIdentity = executionRequestIdentity(
      target,
      entries,
      MONITOR_REQUEST_ENTRY_INDEX,
    )
    const startupRetention = await pruneStartupComparisonGroups(db, {
      monitorId: monitor.id,
      configuredGroupCount: startupComparisonGroupCount,
      probeEpochStartTime,
      context: {
        protocol: target.requestProtocol,
        stage: context.stage,
        path: requestIdentity.path,
        concurrency: context.concurrency,
        connectionMode: context.connectionMode,
      },
    })
    const retainedStartupGroupCount = startupRetention.retainedGroupCount
    const startupRemainingCount = startupRetention.remainingGroupCount
    const startupMetadata = {
      startupComparisonGroupCount,
      startupProbeEpochStartTime: probeEpochStartTime.toISOString(),
      startupProbeRetainedGroupCount: retainedStartupGroupCount,
      startupProbeRemainingGroupCount: startupRemainingCount,
    }
    async function capturePostWitness(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, postSampleIndex: number): Promise<ExecutedRequest | null> {
      return capturePostWitnessRequest({
        target,
        entries,
        executionId,
        requestIndex: monitorSequence,
        postSampleIndex,
        context,
        targetResults,
        mimicaiProbe,
        signal,
        dispatcher,
        planCoordinator,
        clock,
      })
    }

    const instrumentMonitor = instrumentation.beginMonitor(monitor.id, {
      stage: context.stage,
      concurrency: context.concurrency,
      connectionMode: context.connectionMode,
    })
    let result: ExecutedRequest
    try {
      let probeSequence = await nextSequence(monitor.id, 'probe')
      let startupSuccessfulGroupCount = 0
      let startupFailedGroupCount = 0
      const startupWorkerCount = Math.min(
        startupRemainingCount,
        STARTUP_COMPARISON_GROUP_CONCURRENCY,
      )
      await Promise.all(Array.from({ length: startupWorkerCount }, async (_, workerIndex) => {
        for (
          let groupIndex = workerIndex;
          groupIndex < startupRemainingCount;
          groupIndex += startupWorkerCount
        ) {
          if (signal.aborted) return
          const comparisonGroup = {
            id: randomUUID(),
            purpose: 'startup' as const,
            sequence: groupIndex,
            batchId: context.batchId,
            startedTime: new Date(),
            scheduledTime,
          }
          const [gatewayProbe, mimicaiProbe] = await Promise.all([
            executeProbeRequest({
              target,
              entries,
              executionId,
              requestIndex: monitorSequence,
              sampleIndex: groupIndex,
              sampleCount: startupRemainingCount,
              context,
              probeEndpoint: 'gateway',
              signal,
              dispatcher,
              planCoordinator,
              clock,
            }),
            executeProbeRequest({
              target,
              entries,
              executionId,
              requestIndex: monitorSequence,
              sampleIndex: groupIndex,
              sampleCount: startupRemainingCount,
              context,
              probeEndpoint: 'mimicai',
              signal,
              dispatcher,
              planCoordinator,
              clock,
            }),
          ])
          const postWitness = await capturePostWitness(
            [gatewayProbe],
            mimicaiProbe,
            startupRemainingCount + groupIndex,
          )
          const affectedResults = annotateTargetResults(
            [gatewayProbe],
            mimicaiProbe,
            postWitness,
          )
          const annotatedGatewayProbe = affectedResults[0] ?? gatewayProbe
          for (const probeResult of [gatewayProbe, mimicaiProbe]) {
            pipeline.enqueue({
              source: 'Monitor',
              phase: 'Probe',
              trigger,
              monitorId: monitor.id,
              sequence: probeSequence,
              scheduledTime,
              result: probeResult === gatewayProbe
                ? annotatedGatewayProbe
                : probeResult,
              metadata: {
                startupProbePhase: 'sample',
                ...startupMetadata,
              },
              comparisonGroup,
            })
            probeSequence += 1
          }
          if (gatewayProbe.succeeded && mimicaiProbe.succeeded) startupSuccessfulGroupCount += 1
          else startupFailedGroupCount += 1
        }
      }))
      if (startupRemainingCount > 0) {
        startupState = startupFailedGroupCount === 0 ? 'refreshed' : 'failed'
      } else if (startupComparisonGroupCount === 0) {
        startupState = 'not_configured'
      } else {
        startupState = 'refreshed'
      }

      const comparisonGroup = {
        id: randomUUID(),
        purpose: 'measurement' as const,
        sequence: monitorSequence,
        batchId: context.batchId,
        startedTime: new Date(),
        scheduledTime,
      }
      const gatewayProbeSequence = probeSequence
      probeSequence += 1
      const mimicaiProbeSequence = probeSequence
      probeSequence += 1

      // 每次采样只有一条正式请求，先发一组空任务探测作为本次采样基线，
      // 再发送正式请求，避免探测与采样负载争抢网关并发。
      const [gatewayProbeResult, mimicaiProbeResult] = await Promise.all([
        executeProbeRequest({
          target,
          entries,
          executionId,
          requestIndex: monitorSequence,
          sampleIndex: 0,
          sampleCount: 1,
          context,
          probeEndpoint: 'gateway',
          signal,
          dispatcher,
          planCoordinator,
          clock,
        }),
        executeProbeRequest({
          target,
          entries,
          executionId,
          requestIndex: monitorSequence,
          sampleIndex: 0,
          sampleCount: 1,
          context,
          probeEndpoint: 'mimicai',
          signal,
          dispatcher,
          planCoordinator,
          clock,
        }),
      ])
      const formalResult = await executeFormalRequest({
        target,
        entries,
        executionId,
        index: MONITOR_REQUEST_ENTRY_INDEX,
        requestKey: `sample:${monitorSequence}`,
        context,
        signal,
        dispatcher,
        planCoordinator,
        clock,
      })
      const postWitness = await capturePostWitness(
        [gatewayProbeResult, formalResult],
        mimicaiProbeResult,
        1,
      )
      const [annotatedGatewayProbe, annotatedFormalResult] = annotateTargetResults(
        [gatewayProbeResult, formalResult],
        mimicaiProbeResult,
        postWitness,
      )
      result = annotatedFormalResult ?? formalResult
      pipeline.enqueue({
        source: 'Monitor',
        phase: 'Monitor',
        trigger,
        monitorId: monitor.id,
        sequence: monitorSequence,
        scheduledTime,
        result,
        metadata: {
          startupState,
          ...startupMetadata,
          startupProbeSuccessfulGroupCount: startupSuccessfulGroupCount,
          startupProbeFailedGroupCount: startupFailedGroupCount,
        },
        comparisonGroup,
      })
      pipeline.enqueue({
        source: 'Monitor',
        phase: 'Probe',
        trigger,
        monitorId: monitor.id,
        sequence: gatewayProbeSequence,
        scheduledTime,
        result: annotatedGatewayProbe ?? gatewayProbeResult,
        comparisonGroup,
      })
      pipeline.enqueue({
        source: 'Monitor',
        phase: 'Probe',
        trigger,
        monitorId: monitor.id,
        sequence: mimicaiProbeSequence,
        scheduledTime,
        result: mimicaiProbeResult,
        comparisonGroup,
      })
    } finally {
      instrumentMonitor.end()
    }
    await pipeline.flush()
    await instrumentation.flush()
    await gateways.markUsed(monitor.experimentSpecification.gatewayEndpoint.gateway.id, result.startedTime)
      .catch(() => {
        // 最近使用时间不参与测量结论，更新失败不应影响样本落库。
      })
    const schedule = await computeNextSchedule(
      monitor.id,
      scheduledTime,
      new Date(clock.now().epochMilliseconds),
      scheduled,
    )
    const nextSampleTime = schedule?.nextSampleTime ?? null
    if (scheduled && schedule !== null && schedule.nextSampleTime !== null) {
      const skippedStart = new Date(
        schedule.currentCursor.getTime() + schedule.intervalMilliseconds,
      )
      if (skippedStart < schedule.nextSampleTime) {
        await recordMonitorGap(
          db,
          monitor.id,
          skippedStart,
          schedule.nextSampleTime,
          GAP_REASON.samplingOverrun,
        )
      }
    }
    await db.monitor.update({
      where: { id: monitor.id },
      data: {
        lastSampleTime: result.startedTime,
        lastStatus: result.gatewayAvailability === 'available'
          ? 'Success'
          : result.gatewayAvailability === 'gateway_failed'
            ? 'Failed'
            : 'Error',
        lastErrorCode: result.errorCode,
        nextSampleTime,
      },
    })
    await refreshMonitorListProjection(db, monitor).catch((projectionError: unknown) => {
      console.error('[monitor] failed to refresh list projection', {
        monitorId: monitor.id,
        error: projectionError,
      })
    })
  }

  async function pruneStartupGroups(monitorId: string): Promise<void> {
    const monitor = await db.monitor.findUnique({
      where: { id: monitorId },
      include: monitorInclude,
    })
    if (monitor === null) return
    const openInterval = await db.monitorScheduleInterval.findFirst({
      where: { monitorId, endTime: null },
      orderBy: { startTime: 'desc' },
      select: { startTime: true },
    })
    const probeEpochStartTime = openInterval?.startTime ?? monitor.createdTime
    let target: ExecutionTarget
    try {
      target = await resolveTarget(monitor)
    } catch {
      return
    }
    const experimentSpecification = monitor.experimentSpecification
    const definition = experiments.definitionOf(experimentSpecification)
    const configuration = {
      ...definition.executionConfiguration,
      ...definition.measurementConfiguration,
    }
    const entries = experimentSpecification.requestDatasetRevisionId === null
      ? []
      : datasets.entriesOfDatasetRevisionId(experimentSpecification.requestDatasetRevisionId)
    const requestIdentity = executionRequestIdentity(
      target,
      entries,
      MONITOR_REQUEST_ENTRY_INDEX,
    )
    await pruneStartupComparisonGroups(db, {
      monitorId,
      configuredGroupCount: configuration.startupComparisonGroupCount,
      probeEpochStartTime,
      context: {
        protocol: target.requestProtocol,
        stage: 'monitor',
        path: requestIdentity.path,
        concurrency: 1,
        connectionMode: configuration.connectionMode,
      },
    })
  }

  return {
    executeSample,
    pruneStartupGroups,
    recordSampleError,
    async dispose() {
      await dispatcher.close()
    },
  }
}
