import { UserError } from '@errors'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type { ExecutionPlanCoordinator } from '@modules/execution'
import type { ExperimentSpecificationService } from '@modules/experiment'
import { experimentSpecificationService } from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { InstrumentationService } from '@modules/instrumentation'
import { instrumentationService } from '@modules/instrumentation'
import {
  analyzeObservations,
  type AttributedObservation,
} from '@modules/measurement'
import type { ObservationPipeline } from '@modules/observation'
import {
  observationAnalysisRow,
  observationDetailsInclude,
} from '@modules/observation'
import { observationPipelineService } from '@modules/observation'
import { replayService } from '@modules/replay/service'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import {
  monitorInclude,
  type MonitorRow,
} from './model'
import {
  loadMonitorFactVersions,
  loadMonitorListSnapshot,
  loadMonitorWindowSnapshot,
  MONITOR_RETENTION_DAYS,
  type MonitorListSnapshot,
} from './projection'
import { queryMonitorSamples as queryMonitorSampleFacts } from './sample-list'
import { createMonitorSampler } from './sampler'
import type {
  CreateMonitorBody,
  MonitorDetail,
  MonitorListItem,
  MonitorSampleSummary,
  MonitorSampleView,
  MonitorView,
  QueryMonitorSampleBody,
  UpdateMonitorBody,
} from './schema'
import {
  GAP_REASON,
  nextGridTime,
  nextTimeAtPhase,
  recordMonitorGap,
  staggeredNextSampleTime,
} from './time'
import {
  toSampleView,
  toView,
} from './view'

export type MonitorService = ReturnType<typeof createMonitorService>

const DAY_MILLISECONDS = 86_400_000
const MONITOR_MAX_CONCURRENT_SAMPLES = 4
const MONITOR_ANALYSIS_CONCURRENCY = 1
const MONITOR_QUEUE_RESERVED_OBSERVATIONS = 256
const MONITOR_PRESSURE_WARNING_INTERVAL_MILLISECONDS = 10_000

const MONITOR_EXECUTION_CONFIGURATION = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 1,
  connectionMode: 'fresh-connection',
} as const

function phaseOf(time: Date, intervalMilliseconds: number): number {
  const phase = time.getTime() % intervalMilliseconds
  return phase < 0 ? phase + intervalMilliseconds : phase
}

async function mapWithConcurrency<Input, Output>(inputs: readonly Input[], concurrency: number, transform: (input: Input) => Promise<Output>): Promise<Output[]> {
  const output: Output[] = new Array(inputs.length)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, inputs.length) }, async () => {
    while (cursor < inputs.length) {
      const index = cursor
      cursor += 1
      const input = inputs[index]
      if (input !== undefined) output[index] = await transform(input)
    }
  }))
  return output
}

type UpdateMonitorInput = UpdateMonitorBody & { readonly monitorId: string }

export function createMonitorService(db: Database, datasets: DatasetRevisionService, experiments: ExperimentSpecificationService, gateways: GatewayService, pipeline: ObservationPipeline, instrumentation: InstrumentationService, planCoordinator: ExecutionPlanCoordinator) {
  const sampler = createMonitorSampler({
    db,
    datasets,
    experiments,
    gateways,
    pipeline,
    instrumentation,
    planCoordinator,
  })
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()
  const removingMonitorIds = new Set<string>()
  let lastPressureWarningTime = 0

  async function requireMonitor(monitorId: string): Promise<MonitorRow> {
    const row = await db.monitor.findUnique({
      where: { id: monitorId },
      include: monitorInclude,
    })
    if (row === null) {
      throw new UserError('MONITOR_NOT_FOUND', { monitorId }, '实时监控不存在')
    }
    return row
  }

  async function ensureNameAvailable(name: string, exceptId?: string): Promise<void> {
    const duplicate = await db.monitor.findFirst({
      where: {
        name,
        ...(exceptId === undefined ? {} : { id: { not: exceptId } }),
      },
      select: { id: true },
    })
    if (duplicate !== null) {
      throw new UserError('MONITOR_NAME_EXISTS', { name }, `实时监控名称「${name}」已存在`)
    }
  }

  async function listMonitorItems(requestedWindowDays?: number): Promise<MonitorListItem[]> {
    const monitors = await db.monitor.findMany({
      include: monitorInclude,
      orderBy: [{ enabled: 'desc' }, { createdTime: 'desc' }],
    })
    const now = new Date()
    const snapshots = new Map<string, MonitorListSnapshot>()
    const factVersions = await loadMonitorFactVersions(
      db,
      monitors.map((monitor) => monitor.id),
    )
    await mapWithConcurrency(monitors, MONITOR_ANALYSIS_CONCURRENCY, async (monitor) => {
      snapshots.set(
        monitor.id,
        await loadMonitorListSnapshot(
          db,
          monitor,
          now,
          requestedWindowDays,
          factVersions.get(monitor.id) ?? '',
        ),
      )
    })
    return monitors.map((monitor) => {
      const snapshot = snapshots.get(monitor.id)
      if (snapshot === undefined) {
        throw new Error(`Missing monitor list snapshot for ${monitor.id}`)
      }
      return {
        ...toView(monitor),
        ...snapshot,
      }
    })
  }

  async function listMonitors(): Promise<MonitorListItem[]> {
    return listMonitorItems()
  }

  async function listMonitorConfigurations(): Promise<MonitorView[]> {
    const monitors = await db.monitor.findMany({
      include: monitorInclude,
      orderBy: [{ enabled: 'desc' }, { createdTime: 'desc' }],
    })
    return monitors.map(toView)
  }

  async function listMonitorOverview(): Promise<MonitorListItem[]> {
    return listMonitorItems(7)
  }

  async function getMonitor(monitorId: string, requestedWindowDays?: number): Promise<MonitorDetail> {
    const monitor = await requireMonitor(monitorId)
    const analysisWindowDays = Math.min(
      Math.max(1, requestedWindowDays ?? monitor.windowDays),
      MONITOR_RETENTION_DAYS,
    )
    const now = new Date()
    const { summary, buckets, errors } = await loadMonitorWindowSnapshot(
      db,
      monitor,
      analysisWindowDays,
      now,
    )
    return {
      ...toView(monitor),
      analysisWindowDays,
      retentionDays: MONITOR_RETENTION_DAYS,
      summary,
      buckets: [...buckets],
      errors: [...errors],
    }
  }

  async function queryMonitorSamples(monitorId: string, requestedWindowDays: number | undefined, options: QueryMonitorSampleBody): Promise<{ total: number; list: MonitorSampleSummary[] }> {
    const monitor = await requireMonitor(monitorId)
    const analysisWindowDays = Math.min(
      Math.max(1, requestedWindowDays ?? monitor.windowDays),
      MONITOR_RETENTION_DAYS,
    )
    const end = new Date()
    const start = new Date(end.getTime() - analysisWindowDays * DAY_MILLISECONDS)
    return queryMonitorSampleFacts(db, monitorId, start, end, options)
  }

  async function getMonitorSample(observationId: string): Promise<MonitorSampleView> {
    const row = await db.observation.findUnique({
      where: { id: observationId },
      include: observationDetailsInclude,
    })
    if (
      row === null
      || row.monitorId === null
      || (row.phase !== 'Monitor' && row.phase !== 'Probe')
    ) {
      throw new UserError('MONITOR_SAMPLE_NOT_FOUND', { observationId }, '监控样本不存在')
    }
    let sampleSequence: number | null = row.phase === 'Monitor' ? row.sequence : null
    let attribution: AttributedObservation | null = null
    if (row.phase === 'Monitor' && row.comparisonGroupId !== null) {
      const groupRows = await db.observation.findMany({
        where: {
          monitorId: row.monitorId,
          comparisonGroupId: row.comparisonGroupId,
        },
        include: observationDetailsInclude,
      })
      const analysis = analyzeObservations(groupRows.flatMap((groupRow) => {
        const analysisRow = observationAnalysisRow(groupRow)
        return analysisRow === null ? [] : [analysisRow]
      }))
      attribution = analysis.observations.get(row.id) ?? null
    } else if (row.phase === 'Probe' && row.comparisonGroupId !== null) {
      const paired = await db.observation.findFirst({
        where: {
          monitorId: row.monitorId,
          comparisonGroupId: row.comparisonGroupId,
          phase: 'Monitor',
        },
        orderBy: { sequence: 'asc' },
        select: { sequence: true },
      })
      sampleSequence = paired?.sequence ?? null
    }
    return toSampleView(row, attribution, sampleSequence)
  }

  async function createMonitor(body: CreateMonitorBody): Promise<MonitorView> {
    const name = body.name.trim()
    await ensureNameAvailable(name)
    const definition = await experiments.resolve(
      body.experimentSpecification,
      undefined,
      { executionConfiguration: MONITOR_EXECUTION_CONFIGURATION },
    )
    const enabled = body.enabled ?? false

    const now = new Date()
    const intervalMilliseconds = body.intervalMilliseconds ?? 60_000
    const row = await db.$transaction(async (tx) => {
      const experimentSpecification = await experiments.ensure(definition, {}, tx)
      const monitor = await tx.monitor.create({
        data: {
          name,
          description: body.description?.trim() || null,
          experimentSpecificationId: experimentSpecification.id,
          intervalMilliseconds: intervalMilliseconds,
          windowDays: Math.min(body.windowDays ?? 7, MONITOR_RETENTION_DAYS),
          enabled,
          nextSampleTime: enabled ? now : null,
        },
        include: monitorInclude,
      })
      if (enabled) {
        await tx.monitorScheduleInterval.create({
          data: {
            monitorId: monitor.id,
            startTime: now,
            intervalMilliseconds: intervalMilliseconds,
          },
        })
      }
      return monitor
    })
    return toView(row)
  }

  async function updateMonitor(body: UpdateMonitorInput): Promise<MonitorView> {
    const existing = await requireMonitor(body.monitorId)
    if (existing.builtIn) {
      throw new UserError(
        'BUILT_IN_MONITOR_READ_ONLY',
        { monitorId: existing.id },
        '内置实时监控不可修改',
      )
    }
    if (body.name !== undefined) await ensureNameAvailable(body.name.trim(), existing.id)
    const current = existing.experimentSpecification
    const currentDefinition = experiments.definitionOf(current)
    const definition = await experiments.resolve(
      body.experimentSpecification ?? {},
      currentDefinition,
      { executionConfiguration: MONITOR_EXECUTION_CONFIGURATION },
    )
    const enabled = body.enabled ?? existing.enabled
    const enabledNow = !existing.enabled && enabled
    const intervalMilliseconds = body.intervalMilliseconds ?? existing.intervalMilliseconds
    const intervalChanged = intervalMilliseconds !== existing.intervalMilliseconds
    const targetChanged = definition.gatewayEndpointId !== currentDefinition.gatewayEndpointId
      || definition.requestDatasetRevisionId !== currentDefinition.requestDatasetRevisionId
      || definition.responseSource !== currentDefinition.responseSource
      || definition.responseSampleId !== currentDefinition.responseSampleId
      || definition.requestConfiguration.model !== currentDefinition.requestConfiguration.model
      || definition.requestConfiguration.prompt !== currentDefinition.requestConfiguration.prompt
    const restartSchedule = enabled && (enabledNow || intervalChanged)
    const now = new Date()
    const nextSampleTime = !enabled
      ? null
      : restartSchedule || targetChanged || existing.nextSampleTime === null
        ? now
        : existing.nextSampleTime
    const row = await db.$transaction(async (tx) => {
      const experimentSpecification = await experiments.ensure(definition, {
        lineageId: current.lineageId,
      }, tx)
      const openInterval = await tx.monitorScheduleInterval.findFirst({
        where: { monitorId: existing.id, endTime: null },
        orderBy: { startTime: 'desc' },
      })
      if (!enabled || restartSchedule) {
        await tx.monitorScheduleInterval.updateMany({
          where: { monitorId: existing.id, endTime: null },
          data: { endTime: now },
        })
      }
      const monitor = await tx.monitor.update({
        where: { id: existing.id },
        data: {
          ...(body.name === undefined ? {} : { name: body.name.trim() }),
          ...(body.description === undefined ? {} : { description: body.description?.trim() || null }),
          experimentSpecificationId: experimentSpecification.id,
          intervalMilliseconds: intervalMilliseconds,
          ...(body.windowDays === undefined
            ? {}
            : { windowDays: Math.min(body.windowDays, MONITOR_RETENTION_DAYS) }),
          enabled,
          nextSampleTime,
        },
        include: monitorInclude,
      })
      if (enabled && (restartSchedule || openInterval === null)) {
        await tx.monitorScheduleInterval.create({
          data: {
            monitorId: monitor.id,
            startTime: now,
            intervalMilliseconds: intervalMilliseconds,
          },
        })
      }
      return monitor
    })
    if (!jobs.has(row.id)) {
      await sampler.pruneStartupGroups(row.id).catch((error: unknown) => {
        console.error('[monitor] failed to prune startup comparison groups', {
          monitorId: row.id,
          error,
        })
      })
    }
    return toView(row)
  }

  async function removeMonitor(monitorId: string): Promise<boolean> {
    if (removingMonitorIds.has(monitorId)) return false
    const monitor = await requireMonitor(monitorId)
    if (monitor.builtIn) {
      throw new UserError(
        'BUILT_IN_MONITOR_READ_ONLY',
        { monitorId: monitor.id },
        '内置实时监控不可删除',
      )
    }
    removingMonitorIds.add(monitorId)
    try {
      const controller = controllers.get(monitorId)
      controller?.abort()
      const job = jobs.get(monitorId)
      if (job !== undefined) await job
      await db.$transaction(async (tx) => {
        await tx.instrumentSample.deleteMany({ where: { monitorId } })
        await tx.monitor.delete({ where: { id: monitorId } })
        await experiments.pruneLineage(monitor.experimentSpecification.lineageId, tx)
      })
      return true
    } finally {
      removingMonitorIds.delete(monitorId)
    }
  }

  async function listDueMonitors(now = new Date()): Promise<MonitorRow[]> {
    return db.monitor.findMany({
      include: monitorInclude,
      where: {
        enabled: true,
        nextSampleTime: { not: null, lte: now },
      },
      orderBy: { nextSampleTime: 'asc' },
      take: 50,
    })
  }

  /**
   * Monitors resumed from the same restart instant can share an identical
   * phase. Spread every duplicate phase group evenly across its interval so
   * the scheduler does not launch the whole set at once.
   */
  async function spreadAlignedSchedules(now: Date): Promise<void> {
    const monitors = await db.monitor.findMany({
      where: {
        enabled: true,
        nextSampleTime: { not: null },
      },
      select: {
        id: true,
        intervalMilliseconds: true,
        nextSampleTime: true,
      },
    })
    const groups = new Map<string, typeof monitors>()
    for (const monitor of monitors) {
      if (monitor.nextSampleTime === null) continue
      const key = `${monitor.intervalMilliseconds}:${phaseOf(monitor.nextSampleTime, monitor.intervalMilliseconds)}`
      const group = groups.get(key)
      if (group === undefined) {
        groups.set(key, [monitor])
      } else {
        group.push(monitor)
      }
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue
      const first = group[0]
      if (first === undefined || first.nextSampleTime === null) continue
      group.sort((left, right) => left.id.localeCompare(right.id))
      const intervalMilliseconds = first.intervalMilliseconds
      const basePhase = phaseOf(first.nextSampleTime, intervalMilliseconds)
      const spacing = Math.max(1, Math.floor(intervalMilliseconds / group.length))
      for (let index = 0; index < group.length; index += 1) {
        const monitor = group[index]
        if (monitor === undefined) continue
        const phase = (basePhase + index * spacing) % intervalMilliseconds
        await db.monitor.update({
          where: { id: monitor.id },
          data: {
            nextSampleTime: nextTimeAtPhase(now, phase, intervalMilliseconds),
          },
        })
      }
    }
  }

  function launch(monitorId: string, scheduledTime: Date, scheduled: boolean): boolean {
    if (
      removingMonitorIds.has(monitorId)
      ||
      jobs.has(monitorId)
      || jobs.size >= MONITOR_MAX_CONCURRENT_SAMPLES
    ) {
      return false
    }
    if (!pipeline.canAdmit(MONITOR_QUEUE_RESERVED_OBSERVATIONS)) {
      const now = Date.now()
      if (now - lastPressureWarningTime >= MONITOR_PRESSURE_WARNING_INTERVAL_MILLISECONDS) {
        lastPressureWarningTime = now
        console.warn('[monitor] observation queue pressure guard paused sampling', pipeline.stats())
      }
      return false
    }
    const controller = new AbortController()
    controllers.set(monitorId, controller)
    const job = sampler.executeSample(monitorId, scheduledTime, scheduled, controller.signal)
      .catch((error: unknown) => {
        console.error('[monitor] sample failed', { monitorId, error })
        if (!controller.signal.aborted) {
          return sampler.recordSampleError(monitorId, scheduledTime, scheduled, error)
        }
        return undefined
      })
      .finally(() => {
        if (jobs.get(monitorId) === job) jobs.delete(monitorId)
        if (controllers.get(monitorId) === controller) controllers.delete(monitorId)
      })
    jobs.set(monitorId, job)
    return true
  }

  async function dispatchDue(now = new Date()): Promise<number> {
    const monitors = await listDueMonitors(now)
    let started = 0
    for (const monitor of monitors) {
      if (launch(monitor.id, monitor.nextSampleTime ?? now, true)) started += 1
    }
    return started
  }

  async function sampleNow(monitorId: string): Promise<{ started: boolean }> {
    await requireMonitor(monitorId)
    return { started: launch(monitorId, new Date(), false) }
  }

  async function scheduleEnabledMonitors(now = new Date()): Promise<number> {
    const monitors = await db.monitor.findMany({
      where: { enabled: true },
      select: {
        id: true,
        intervalMilliseconds: true,
        nextSampleTime: true,
        scheduleIntervals: {
          where: { endTime: null },
          orderBy: { startTime: 'desc' },
          take: 1,
          select: {
            id: true,
            startTime: true,
            intervalMilliseconds: true,
          },
        },
      },
    })
    for (const monitor of monitors) {
      const open = monitor.scheduleIntervals[0] ?? null
      let nextSampleTime = monitor.nextSampleTime
      const intervalChanged = open !== null
        && open.intervalMilliseconds !== monitor.intervalMilliseconds
      if (open === null || intervalChanged) {
        await db.$transaction(async (tx) => {
          if (open !== null) {
            await tx.monitorScheduleInterval.updateMany({
              where: { monitorId: monitor.id, endTime: null },
              data: { endTime: now },
            })
          }
          await tx.monitorScheduleInterval.create({
            data: {
              monitorId: monitor.id,
              startTime: now,
              intervalMilliseconds: monitor.intervalMilliseconds,
            },
          })
        })
        nextSampleTime = staggeredNextSampleTime(now, monitor.id, monitor.intervalMilliseconds)
      } else if (nextSampleTime === null) {
        nextSampleTime = staggeredNextSampleTime(now, monitor.id, monitor.intervalMilliseconds)
      } else if (nextSampleTime.getTime() <= now.getTime()) {
        const resumedAt = nextGridTime(
          nextSampleTime,
          now,
          monitor.intervalMilliseconds,
        )
        await recordMonitorGap(
          db,
          monitor.id,
          nextSampleTime,
          resumedAt,
          GAP_REASON.serviceRestart,
        )
        nextSampleTime = resumedAt
      }
      if (
        monitor.nextSampleTime !== null
        && intervalChanged
        && nextSampleTime.getTime() > monitor.nextSampleTime.getTime()
      ) {
        await recordMonitorGap(
          db,
          monitor.id,
          monitor.nextSampleTime,
          nextSampleTime,
          GAP_REASON.serviceRestart,
        )
      }
      await db.monitor.update({
        where: { id: monitor.id },
        data: { nextSampleTime },
      })
    }
    await spreadAlignedSchedules(now)
    return monitors.length
  }

  async function reconcileSchedules(now = new Date()): Promise<number> {
    const overdue = await db.monitor.findMany({
      where: {
        enabled: true,
        OR: [
          { nextSampleTime: null },
          { nextSampleTime: { lte: now } },
        ],
      },
      select: {
        id: true,
        intervalMilliseconds: true,
        nextSampleTime: true,
        scheduleIntervals: {
          where: { endTime: null },
          orderBy: { startTime: 'desc' },
          take: 1,
          select: {
            id: true,
            startTime: true,
            intervalMilliseconds: true,
          },
        },
      },
    })
    for (const monitor of overdue) {
      const open = monitor.scheduleIntervals[0] ?? null
      const intervalChanged = open !== null
        && open.intervalMilliseconds !== monitor.intervalMilliseconds
      let nextSampleTime: Date
      if (monitor.nextSampleTime !== null && open !== null && !intervalChanged) {
        nextSampleTime = nextGridTime(
          monitor.nextSampleTime,
          now,
          monitor.intervalMilliseconds,
        )
      } else {
        nextSampleTime = staggeredNextSampleTime(
          now,
          monitor.id,
          monitor.intervalMilliseconds,
        )
      }
      if (monitor.nextSampleTime !== null) {
        await recordMonitorGap(
          db,
          monitor.id,
          monitor.nextSampleTime,
          nextSampleTime,
          GAP_REASON.scheduleReconciled,
        )
      }
      if (open === null || intervalChanged) {
        await db.$transaction(async (tx) => {
          if (open !== null) {
            await tx.monitorScheduleInterval.updateMany({
              where: { monitorId: monitor.id, endTime: null },
              data: { endTime: now },
            })
          }
          await tx.monitorScheduleInterval.create({
            data: {
              monitorId: monitor.id,
              startTime: now,
              intervalMilliseconds: monitor.intervalMilliseconds,
            },
          })
        })
      }
      await db.monitor.update({
        where: { id: monitor.id },
        data: { nextSampleTime },
      })
    }
    await spreadAlignedSchedules(now)
    return overdue.length
  }

  async function cleanupExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - MONITOR_RETENTION_DAYS * DAY_MILLISECONDS)
    const deleted = await db.$transaction(async (tx) => {
      const observations = await tx.observation.deleteMany({
        where: {
          source: 'Monitor',
          startedTime: { lt: cutoff },
        },
      })
      await tx.instrumentSample.deleteMany({
        where: {
          monitorId: { not: null },
          recordedTime: { lt: cutoff },
        },
      })
      await tx.monitorScheduleInterval.deleteMany({
        where: {
          endTime: { not: null, lt: cutoff },
        },
      })
      await tx.monitorGap.deleteMany({
        where: { endTime: { lt: cutoff } },
      })
      return observations
    })
    return deleted.count
  }

  async function flush(): Promise<void> {
    while (jobs.size > 0) {
      await Promise.allSettled([...jobs.values()])
    }
  }

  return {
    listMonitorConfigurations,
    listMonitors,
    listMonitorOverview,
    getMonitor,
    queryMonitorSamples,
    getMonitorSample,
    createMonitor,
    updateMonitor,
    removeMonitor,
    listDueMonitors,
    dispatchDue,
    sampleNow,
    scheduleEnabledMonitors,
    reconcileSchedules,
    cleanupExpired,
    flush,
    async dispose() {
      for (const controller of controllers.values()) controller.abort()
      await flush()
      await sampler.dispose()
    },
  }
}

export const monitorService = defineService({
  name: 'monitor',
  uses: [
    databaseStore,
    datasetRevisionService,
    experimentSpecificationService,
    gatewayService,
    replayService,
    observationPipelineService,
    instrumentationService,
  ] as const,
  create: (ctx) => createMonitorService(
    ctx.stores.database,
    ctx.services.datasetRevision,
    ctx.services.experimentSpecification,
    ctx.services.gateway,
    ctx.services.observationPipeline,
    ctx.services.instrumentation,
    {
      prepare: (input) => ctx.services.replay.prepare(input),
      planStatus: (planId) => ctx.services.replay.planStatus(planId),
    },
  ),
  async init(service) {
    await service.scheduleEnabledMonitors()
    await service.reconcileSchedules()
    await service.cleanupExpired()
  },
  async dispose(service) {
    await service.dispose()
  },
})
