import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
import {
  buildMonitorBuckets,
  type MonitorSampleMetricRow,
  type MonitorSamplePhase,
  summarizeMonitorSamples,
} from '@helpers/monitor-stats'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import type {
  ExecutedRequest,
  ExecutionPlanCoordinator,
  ExecutionTarget,
  ObservationContext,
} from '@modules/execution'
import {
  annotatedGatewayAvailability,
  availabilityEvidenceOf,
  executeFormalRequest,
  executeProbeRequest,
  executionRequestIdentity,
} from '@modules/execution'
import type { ExperimentSpecificationService } from '@modules/experiment'
import {
  experimentSpecificationService,
  experimentSpecificationViewInclude,
  experimentSpecificationViewOf,
} from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { InstrumentationService } from '@modules/instrumentation'
import { instrumentationService } from '@modules/instrumentation'
import {
  type AttributedObservation,
  AttributionConclusionSchema,
  createSystemMonotonicClock,
  type ObservationAnalysis,
  STARTUP_COMPARISON_GROUP_CONCURRENCY,
  storedGatewayAvailabilityOf,
} from '@modules/measurement'
import type { ObservationPipeline } from '@modules/observation'
import type { ObservationDetailsRow } from '@modules/observation'
import {
  observationAnalysisRow,
  observationApiDetails,
  observationDetailsInclude,
  probePurposeOf,
  refreshMonitorAnalysis,
} from '@modules/observation'
import { observationPipelineService } from '@modules/observation'
import { replayService } from '@modules/replay/service'
import type { Prisma } from '@prisma/generated/client'
import { runtimeConfig } from '@root/configs'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { Agent } from 'undici'

import type {
  CreateMonitorBody,
  MonitorCoverage,
  MonitorDetail,
  MonitorListItem,
  MonitorSampleView,
  MonitorTrendBucket,
  MonitorView,
  UpdateMonitorBody,
} from './schema'
import {
  MonitorCoverageSchema,
  MonitorTrendBucketSchema,
  MonitorWindowSummarySchema,
} from './schema'

export type MonitorService = ReturnType<typeof createMonitorService>

const DAY_MILLISECONDS = 86_400_000
const SAMPLE_PREVIEW_LIMIT = 20

const GAP_REASON = {
  serviceRestart: 'service_restart',
  scheduleReconciled: 'schedule_reconciled',
  targetUnavailable: 'target_unavailable',
  samplingError: 'sampling_error',
  samplingOverrun: 'sampling_overrun',
} as const

const MONITOR_EXECUTION_CONFIGURATION = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 1,
  connectionMode: 'shared-agent',
} as const

const monitorInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const

const monitorListInclude = {
  ...monitorInclude,
  listProjection: true,
} as const

type MonitorRow = Prisma.MonitorGetPayload<{ include: typeof monitorInclude }>
type MonitorListRow = Prisma.MonitorGetPayload<{ include: typeof monitorListInclude }>
type MetricRow = MonitorSampleMetricRow & { readonly observation: ObservationDetailsRow }
type MonitorGapClient = Pick<Database, 'monitorGap'>

interface ScheduleIntervalFact {
  readonly startTime: Date
  readonly endTime: Date | null
  readonly intervalMilliseconds: number
}

interface NextSchedule {
  readonly currentCursor: Date
  readonly intervalMilliseconds: number
  readonly nextSampleTime: Date | null
}

interface MonitorServiceRuntime {
  readonly monitorRetentionDays: number
}

type UpdateMonitorInput = UpdateMonitorBody & { readonly monitorId: string }

function errorCode(error: unknown): string {
  if (UserError.is(error)) return error.type
  return 'MONITOR_TARGET_UNAVAILABLE'
}

function sampleErrorCode(error: unknown): string {
  if (UserError.is(error)) return error.type
  return 'MONITOR_SAMPLE_FAILED'
}

function nextGridTime(previous: Date, now: Date, intervalMilliseconds: number): Date {
  const previousMilliseconds = previous.getTime()
  const nowMilliseconds = now.getTime()
  if (nowMilliseconds < previousMilliseconds + intervalMilliseconds) return new Date(previousMilliseconds + intervalMilliseconds)
  const skipped = Math.floor((nowMilliseconds - previousMilliseconds) / intervalMilliseconds) + 1
  return new Date(previousMilliseconds + skipped * intervalMilliseconds)
}

function expectedScheduledSlots(intervals: readonly ScheduleIntervalFact[], windowStart: Date, windowEnd: Date): number {
  const windowStartMilliseconds = windowStart.getTime()
  const windowEndExclusiveMilliseconds = windowEnd.getTime() + 1
  let total = 0

  for (const interval of intervals) {
    if (interval.intervalMilliseconds <= 0) continue
    const intervalStart = interval.startTime.getTime()
    const activeStart = Math.max(windowStartMilliseconds, intervalStart)
    const upperExclusive = interval.endTime === null
      ? windowEndExclusiveMilliseconds
      : Math.min(windowEndExclusiveMilliseconds, interval.endTime.getTime())
    if (upperExclusive <= activeStart) continue

    const firstIndex = Math.max(
      0,
      Math.ceil((activeStart - intervalStart) / interval.intervalMilliseconds),
    )
    const firstSlot = intervalStart + firstIndex * interval.intervalMilliseconds
    if (firstSlot >= upperExclusive) continue
    total += Math.floor((upperExclusive - 1 - firstSlot) / interval.intervalMilliseconds) + 1
  }

  return total
}

async function recordMonitorGap(client: MonitorGapClient, monitorId: string, startTime: Date, endTime: Date, reason: string, code: string | null = null): Promise<void> {
  if (endTime.getTime() <= startTime.getTime()) return
  const overlapping = await client.monitorGap.findMany({
    where: {
      monitorId,
      reason,
      errorCode: code,
      startTime: { lte: endTime },
      endTime: { gte: startTime },
    },
    orderBy: { startTime: 'asc' },
  })
  if (overlapping.length === 0) {
    await client.monitorGap.create({
      data: {
        monitorId,
        startTime,
        endTime,
        reason,
        errorCode: code,
      },
    })
    return
  }

  const first = overlapping[0]
  if (first === undefined) return
  const mergedStart = new Date(Math.min(
    startTime.getTime(),
    ...overlapping.map((row) => row.startTime.getTime()),
  ))
  const mergedEnd = new Date(Math.max(
    endTime.getTime(),
    ...overlapping.map((row) => row.endTime.getTime()),
  ))
  await client.monitorGap.update({
    where: { id: first.id },
    data: { startTime: mergedStart, endTime: mergedEnd },
  })
  const duplicateIds = overlapping.slice(1).map((row) => row.id)
  if (duplicateIds.length > 0) {
    await client.monitorGap.deleteMany({
      where: { id: { in: duplicateIds } },
    })
  }
}

function toView(row: MonitorRow): MonitorView {
  return {
    id: row.id,
    name: row.name,
    builtIn: row.builtIn,
    description: row.description,
    intervalMilliseconds: row.intervalMilliseconds,
    windowDays: row.windowDays,
    enabled: row.enabled,
    nextSampleTime: row.nextSampleTime?.toISOString() ?? null,
    lastSampleTime: row.lastSampleTime?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastErrorCode: row.lastErrorCode,
    experimentSpecification: experimentSpecificationViewOf(row.experimentSpecification),
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

function toSampleView(row: ObservationDetailsRow, attribution: AttributedObservation | null): MonitorSampleView {
  if (row.monitorId === null) {
    throw new Error('Monitor observation is missing monitorId')
  }
  return {
    id: row.id,
    monitorId: row.monitorId,
    phase: monitorSamplePhaseOf(row.phase),
    stage: row.stage,
    trigger: row.trigger,
    sequence: row.sequence,
    scheduledTime: (row.scheduledTime ?? row.startedTime).toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    protocol: row.protocol as MonitorSampleView['protocol'],
    model: row.model,
    streaming: row.streaming,
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint === 'TargetGateway'
      ? 'gateway'
      : row.probeEndpoint === 'MimicaiService'
        ? 'mimicai'
        : null,
    probePurpose: probePurposeOf(row),
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    statusCode: row.statusCode,
    succeeded: row.succeeded,
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    errorCode: row.errorCode,
    attribution: row.phase === 'Probe' ? null : attribution,
    details: observationApiDetails(row),
  }
}

function monitorSamplePhaseOf(phase: ObservationDetailsRow['phase']): MonitorSamplePhase {
  if (phase === 'Probe') return 'probe'
  if (phase === 'Monitor') return 'monitor'
  throw new Error(`Monitor observation cannot have ${phase} phase`)
}

function metricRowOf(row: ObservationDetailsRow): MetricRow {
  const analysis = observationAnalysisRow(row)
  return {
    id: row.id,
    phase: monitorSamplePhaseOf(row.phase),
    comparisonGroupId: analysis?.comparisonGroupId ?? row.comparisonGroupId,
    probeEndpoint: analysis?.probeEndpoint ?? (
      row.probeEndpoint === 'TargetGateway'
        ? 'gateway'
        : row.probeEndpoint === 'MimicaiService'
          ? 'mimicai'
          : null
    ),
    protocol: row.protocol,
    model: row.model,
    streaming: row.streaming,
    succeeded: row.succeeded,
    gatewayAvailability: storedGatewayAvailabilityOf(row.gatewayAvailability),
    latencyMilliseconds: row.timing?.latencyMilliseconds ?? null,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits: row.usage?.inputUnits ?? null,
    outputUnits: row.usage?.outputUnits ?? null,
    generationSpeed: row.usage?.generationSpeed ?? null,
    throughputSpeed: row.usage?.throughputSpeed ?? null,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    errorCode: row.errorCode,
    startedTime: row.startedTime,
    finishedTime: row.finishedTime,
    context: analysis?.context ?? null,
    plan: analysis?.plan ?? null,
    issues: analysis?.issues ?? [],
    observation: row,
  }
}

export function createMonitorService(db: Database, datasets: DatasetRevisionService, experiments: ExperimentSpecificationService, gateways: GatewayService, pipeline: ObservationPipeline, instrumentation: InstrumentationService, runtime: MonitorServiceRuntime, planCoordinator: ExecutionPlanCoordinator) {
  const dispatcher = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
  const clock = createSystemMonotonicClock()
  const controllers = new Map<string, AbortController>()
  const jobs = new Map<string, Promise<void>>()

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

  async function summaryFor(monitorId: string, windowDays: number, now = new Date()): Promise<{
    start: Date
    end: Date
    rows: MetricRow[]
    analysis: ObservationAnalysis
    summary: ReturnType<typeof summarizeMonitorSamples>
  }> {
    const end = now
    const start = new Date(end.getTime() - windowDays * DAY_MILLISECONDS)
    const [observations, analysis] = await Promise.all([
      db.observation.findMany({
        where: {
          monitorId,
          phase: { in: ['Probe', 'Monitor'] },
          startedTime: { gte: start, lte: end },
        },
        include: observationDetailsInclude,
      }),
      refreshMonitorAnalysis(db, monitorId, windowDays, start, end),
    ])
    const rows = observations.map(metricRowOf)
    return {
      start,
      end,
      rows,
      analysis,
      summary: summarizeMonitorSamples(rows, analysis),
    }
  }

  async function coverageFor(monitorId: string, windowStart: Date, windowEnd: Date): Promise<MonitorCoverage> {
    const [intervals, gapRows, triggerCounts] = await Promise.all([
      db.monitorScheduleInterval.findMany({
        where: {
          monitorId,
          startTime: { lt: windowEnd },
          OR: [
            { endTime: null },
            { endTime: { gt: windowStart } },
          ],
        },
        orderBy: { startTime: 'asc' },
        select: {
          startTime: true,
          endTime: true,
          intervalMilliseconds: true,
        },
      }),
      db.monitorGap.findMany({
        where: {
          monitorId,
          startTime: { lt: windowEnd },
          endTime: { gt: windowStart },
        },
        orderBy: { startTime: 'asc' },
      }),
      db.observation.groupBy({
        by: ['trigger'],
        where: {
          monitorId,
          phase: 'Monitor',
          startedTime: { gte: windowStart, lte: windowEnd },
        },
        _count: { _all: true },
      }),
    ])
    const expected = expectedScheduledSlots(intervals, windowStart, windowEnd)
    const scheduled = triggerCounts.find((row) => row.trigger === 'schedule')?._count._all ?? 0
    const manual = triggerCounts.find((row) => row.trigger === 'manual')?._count._all ?? 0
    const missed = Math.max(0, expected - scheduled)
    return {
      expected,
      observed: scheduled,
      manual,
      missed,
      rate: expected === 0 ? null : Math.min(1, scheduled / expected),
      gaps: gapRows
        .map((row) => {
          const startTime = new Date(Math.max(row.startTime.getTime(), windowStart.getTime()))
          const endTime = new Date(Math.min(row.endTime.getTime(), windowEnd.getTime()))
          return {
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
            reason: row.reason,
            errorCode: row.errorCode,
          }
        })
        .filter((row) => row.startTime < row.endTime),
    }
  }

  function trendOf(rows: readonly MetricRow[], windowStart: Date, windowEnd: Date): MonitorTrendBucket[] {
    return buildMonitorBuckets(rows, windowStart, windowEnd).map((bucket) => {
      const conclusion = bucket.attribution.conclusion
      const primary = conclusion.primaryUnit
      const trusted = conclusion.validity !== 'invalid'
      return {
        startTime: bucket.startTime,
        endTime: bucket.endTime,
        total: bucket.total,
        success: bucket.success,
        failed: bucket.failed,
        availability: bucket.availability,
        validity: conclusion.validity,
        mimicaiServiceLatencyMilliseconds: trusted
          ? primary?.mimicaiServiceLatency?.estimateMilliseconds ?? null
          : null,
        gatewayEmptyLatencyMilliseconds: trusted
          ? primary?.gatewayEmptyLatency?.estimateMilliseconds ?? null
          : null,
        gatewayLatencyMilliseconds: trusted
          ? primary?.gatewayLatency?.estimateMilliseconds ?? null
          : null,
        generationSpeedLoss: trusted
          ? primary?.generationSpeedLoss?.estimate ?? null
          : null,
        throughputSpeedLoss: trusted
          ? primary?.throughputSpeedLoss?.estimate ?? null
          : null,
      }
    })
  }

  async function refreshMonitorListProjection(monitor: Pick<MonitorRow, 'id' | 'windowDays'>, now = new Date()): Promise<{
    summary: ReturnType<typeof summarizeMonitorSamples>
    conclusion: MonitorListItem['conclusion']
    coverage: MonitorCoverage
    trend: MonitorTrendBucket[]
  }> {
    const windowDays = Math.min(monitor.windowDays, runtime.monitorRetentionDays)
    const { start, end, rows, summary } = await summaryFor(
      monitor.id,
      windowDays,
      now,
    )
    const [coverage, trend] = await Promise.all([
      coverageFor(monitor.id, start, end),
      Promise.resolve(trendOf(rows, start, end)),
    ])
    const conclusion = summary.attribution.conclusion
    const computedTime = new Date()
    await db.monitorListProjection.upsert({
      where: { monitorId: monitor.id },
      create: {
        monitorId: monitor.id,
        windowDays,
        windowStart: start,
        windowEnd: end,
        summary: summary as unknown as Prisma.InputJsonValue,
        conclusion: conclusion as unknown as Prisma.InputJsonValue,
        coverage: coverage as unknown as Prisma.InputJsonValue,
        trend: trend as unknown as Prisma.InputJsonValue,
        computedTime,
      },
      update: {
        windowDays,
        windowStart: start,
        windowEnd: end,
        summary: summary as unknown as Prisma.InputJsonValue,
        conclusion: conclusion as unknown as Prisma.InputJsonValue,
        coverage: coverage as unknown as Prisma.InputJsonValue,
        trend: trend as unknown as Prisma.InputJsonValue,
        computedTime,
      },
    })
    return { summary, conclusion, coverage, trend }
  }

  function projectionOf(monitor: MonitorListRow): {
    summary: MonitorListItem['summary']
    conclusion: MonitorListItem['conclusion']
    coverage: MonitorCoverage
    trend: MonitorTrendBucket[]
  } | null {
    const projection = monitor.listProjection
    if (projection === null) return null
    const windowDays = Math.min(monitor.windowDays, runtime.monitorRetentionDays)
    if (
      projection.windowDays !== windowDays
      || projection.computedTime.getTime() < monitor.updatedTime.getTime()
    ) {
      return null
    }
    try {
      return {
        summary: MonitorWindowSummarySchema.parse(projection.summary),
        conclusion: AttributionConclusionSchema.parse(projection.conclusion),
        coverage: MonitorCoverageSchema.parse(projection.coverage),
        trend: MonitorTrendBucketSchema.array().parse(projection.trend),
      }
    } catch (error) {
      console.error('[monitor] invalid list projection', {
        monitorId: monitor.id,
        error,
      })
      return null
    }
  }

  async function listMonitors(): Promise<MonitorListItem[]> {
    const monitors = await db.monitor.findMany({
      include: monitorListInclude,
      orderBy: [{ enabled: 'desc' }, { createdTime: 'desc' }],
    })
    const refreshed = new Map<string, Awaited<ReturnType<typeof refreshMonitorListProjection>>>()
    await Promise.all(monitors.map(async (monitor) => {
      if (projectionOf(monitor) !== null) return
      refreshed.set(monitor.id, await refreshMonitorListProjection(monitor))
    }))
    return monitors.map((monitor) => {
      const projection = refreshed.get(monitor.id) ?? projectionOf(monitor)
      if (projection === null) {
        throw new Error(`Missing monitor list projection for ${monitor.id}`)
      }
      return {
        ...toView(monitor),
        ...projection,
      }
    })
  }

  async function getMonitor(monitorId: string, requestedWindowDays?: number): Promise<MonitorDetail> {
    const monitor = await requireMonitor(monitorId)
    const analysisWindowDays = Math.min(
      Math.max(1, requestedWindowDays ?? monitor.windowDays),
      runtime.monitorRetentionDays,
    )
    const now = new Date()
    const { start, end, rows, analysis, summary } = await summaryFor(
      monitorId,
      analysisWindowDays,
      now,
    )
    const errorCounts = new Map<string, number>()
    for (const row of rows) {
      if (row.phase !== 'monitor' || row.succeeded) continue
      const code = row.errorCode ?? 'UNKNOWN'
      errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1)
    }
    const [monitorRows, probeRows] = await Promise.all([
      db.observation.findMany({
        where: {
          monitorId,
          phase: 'Monitor',
          startedTime: { gte: start, lte: end },
        },
        include: observationDetailsInclude,
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
      db.observation.findMany({
        where: {
          monitorId,
          phase: 'Probe',
          startedTime: { gte: start, lte: end },
        },
        include: observationDetailsInclude,
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
    ])
    const monitorSamples = monitorRows.map((row) => toSampleView(
      row,
      analysis.observations.get(row.id) ?? null,
    ))
    const probeSamples = [...probeRows]
      .reverse()
      .map((row) => toSampleView(row, null))
    return {
      ...toView(monitor),
      analysisWindowDays,
      retentionDays: runtime.monitorRetentionDays,
      summary,
      buckets: buildMonitorBuckets(rows, start, end),
      errors: [...errorCounts.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
      monitorSamples,
      probeSamples,
    }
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
          windowDays: Math.min(body.windowDays ?? 7, runtime.monitorRetentionDays),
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
      || definition.datasetRevisionId !== currentDefinition.datasetRevisionId
      || definition.requestConfiguration.model !== currentDefinition.requestConfiguration.model
      || definition.requestConfiguration.prompt !== currentDefinition.requestConfiguration.prompt
      || definition.requestConfiguration.streaming !== currentDefinition.requestConfiguration.streaming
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
            : { windowDays: Math.min(body.windowDays, runtime.monitorRetentionDays) }),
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
      await tx.monitorListProjection.deleteMany({
        where: { monitorId: monitor.id },
      })
      return monitor
    })
    return toView(row)
  }

  async function removeMonitor(monitorId: string): Promise<boolean> {
    const monitor = await requireMonitor(monitorId)
    if (monitor.builtIn) {
      throw new UserError(
        'BUILT_IN_MONITOR_READ_ONLY',
        { monitorId: monitor.id },
        '内置实时监控不可删除',
      )
    }
    const controller = controllers.get(monitorId)
    controller?.abort()
    await db.$transaction(async (tx) => {
      await tx.monitor.delete({ where: { id: monitorId } })
      await experiments.pruneLineage(monitor.experimentSpecification.lineageId, tx)
    })
    return true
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
      protocol: connection.protocol,
      model: definition.requestConfiguration.model,
      prompt: definition.requestConfiguration.prompt,
      datasetRevisionId: experimentSpecification.datasetRevisionId,
      datasetName: experimentSpecification.datasetRevision?.dataset.name ?? null,
      streaming: definition.requestConfiguration.streaming,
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
    await refreshMonitorListProjection(monitor).catch((projectionError: unknown) => {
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
    await refreshMonitorListProjection(monitor).catch((projectionError: unknown) => {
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
    const entries = experimentSpecification.datasetRevisionId === null
      ? []
      : datasets.entriesOfDatasetRevisionId(experimentSpecification.datasetRevisionId)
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
    const requestIdentity = executionRequestIdentity(target, entries, monitorSequence)
    const startupGroups = await db.comparisonGroup.findMany({
      where: {
        monitorId: monitor.id,
        purpose: 'Startup',
        startedTime: { gte: probeEpochStartTime },
      },
      select: {
        id: true,
        observations: {
          select: {
            succeeded: true,
            probeEndpoint: true,
            protocol: true,
            stage: true,
            path: true,
            streaming: true,
            concurrency: true,
            connectionMode: true,
          },
        },
      },
    })
    const startupContextMatches = (observation: typeof startupGroups[number]['observations'][number]): boolean => (
      observation.protocol === target.protocol
      && observation.stage === context.stage
      && observation.path === requestIdentity.path
      && observation.streaming === target.streaming
      && observation.concurrency === context.concurrency
      && observation.connectionMode === context.connectionMode
    )
    const retainedStartupGroupCount = startupGroups.filter((group) => {
      const gateway = group.observations.find((item) => item.probeEndpoint === 'TargetGateway')
      const mimicai = group.observations.find((item) => item.probeEndpoint === 'MimicaiService')
      return gateway?.succeeded === true
        && mimicai?.succeeded === true
        && startupContextMatches(gateway)
        && startupContextMatches(mimicai)
    }).length
    const startupRemainingCount = Math.max(
      0,
      startupComparisonGroupCount - retainedStartupGroupCount,
    )
    const startupMetadata = {
      startupComparisonGroupCount,
      startupProbeEpochStartTime: probeEpochStartTime.toISOString(),
      startupProbeRetainedGroupCount: retainedStartupGroupCount,
      startupProbeRemainingGroupCount: startupRemainingCount,
    }
    async function capturePostWitness(targetResults: readonly ExecutedRequest[], mimicaiProbe: ExecutedRequest, postSampleIndex: number): Promise<ExecutedRequest | null> {
      if (
        signal.aborted
        || mimicaiProbe.probeEndpoint !== 'mimicai'
        || !mimicaiProbe.succeeded
      ) {
        return null
      }
      const needsWitness = targetResults.some((item) => (
        !item.succeeded
        && item.errorCode !== 'ABORTED'
        && item.errorCode !== 'PLAN_PREPARE_FAILED'
        && item.errorCode !== 'PLAN_INTEGRITY_INVALID'
      ))
      if (!needsWitness) return null
      try {
        return await executeProbeRequest({
          target,
          entries,
          executionId,
          requestIndex: monitorSequence,
          sampleIndex: postSampleIndex,
          sampleCount: 1,
          context,
          probeEndpoint: 'mimicai',
          signal,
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
      return targetResults.map((item) => (
        annotatedGatewayAvailability(item, evidence).result
      ))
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
        index: monitorSequence,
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
      result.finishedTime,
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
    await refreshMonitorListProjection(monitor).catch((projectionError: unknown) => {
      console.error('[monitor] failed to refresh list projection', {
        monitorId: monitor.id,
        error: projectionError,
      })
    })
  }

  function launch(monitorId: string, scheduledTime: Date, scheduled: boolean): boolean {
    if (jobs.has(monitorId)) return false
    const controller = new AbortController()
    controllers.set(monitorId, controller)
    const job = executeSample(monitorId, scheduledTime, scheduled, controller.signal)
      .catch((error: unknown) => {
        console.error('[monitor] sample failed', { monitorId, error })
        if (!controller.signal.aborted) {
          return recordSampleError(monitorId, scheduledTime, scheduled, error)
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
      const open = monitor.scheduleIntervals[0]
      if (
        monitor.nextSampleTime !== null
        && now.getTime() - monitor.nextSampleTime.getTime() >= monitor.intervalMilliseconds
      ) {
        await recordMonitorGap(
          db,
          monitor.id,
          monitor.nextSampleTime,
          now,
          GAP_REASON.serviceRestart,
        )
      }
      // 进程启动即开启新的监控基线周期，首批样本会重新补足启动基线。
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
    const result = await db.monitor.updateMany({
      where: { enabled: true },
      data: {
        nextSampleTime: now,
      },
    })
    return result.count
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
      if (monitor.nextSampleTime !== null) {
        await recordMonitorGap(
          db,
          monitor.id,
          monitor.nextSampleTime,
          now,
          GAP_REASON.scheduleReconciled,
        )
      }
      const open = monitor.scheduleIntervals[0]
      if (
        open === null
        || open.intervalMilliseconds !== monitor.intervalMilliseconds
      ) {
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
    }
    const result = await db.monitor.updateMany({
      where: {
        enabled: true,
        OR: [
          { nextSampleTime: null },
          { nextSampleTime: { lte: now } },
        ],
      },
      data: { nextSampleTime: now },
    })
    return result.count
  }

  async function cleanupExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - runtime.monitorRetentionDays * DAY_MILLISECONDS)
    const expired = await db.observation.findMany({
      where: {
        source: 'Monitor',
        startedTime: { lt: cutoff },
      },
      select: { monitorId: true },
      distinct: ['monitorId'],
    })
    const monitorIds = expired
      .map((row) => row.monitorId)
      .filter((monitorId): monitorId is string => monitorId !== null)
    const deleted = await db.$transaction(async (tx) => {
      if (monitorIds.length > 0) {
        await tx.analysisResult.deleteMany({
          where: {
            monitorId: { in: monitorIds },
            subjectKind: 'MonitorWindow',
          },
        })
      }
      const observations = await tx.observation.deleteMany({
        where: {
          source: 'Monitor',
          startedTime: { lt: cutoff },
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
      await tx.monitorListProjection.deleteMany({
        where: {
          OR: [
            { windowEnd: { lt: cutoff } },
            ...(monitorIds.length === 0
              ? []
              : [{ monitorId: { in: monitorIds } }]),
          ],
        },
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
    listMonitors,
    getMonitor,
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
      await dispatcher.close()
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
    runtimeConfig,
  ] as const,
  create: (ctx) => createMonitorService(
    ctx.stores.database,
    ctx.services.datasetRevision,
    ctx.services.experimentSpecification,
    ctx.services.gateway,
    ctx.services.observationPipeline,
    ctx.services.instrumentation,
    ctx.configs.runtime,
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
