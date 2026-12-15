import { UserError } from '@errors'
import {
  buildMonitorBuckets,
  type MonitorSampleMetricRow,
  summarizeMonitorSamples,
} from '@helpers/monitor-stats'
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
import type { ExperimentSpecInput } from '@modules/experiment'
import {
  ensureExperimentSpec,
  pruneExperimentSpecLineage,
} from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import {
  analyzeObservations,
  type AttributedObservation,
  createSystemMonotonicClock,
  type ObservationAnalysis,
  type ObservationAnalysisRow,
} from '@modules/measurement'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import { replayService } from '@modules/replay/service'
import type { Prisma } from '@prisma/generated/client'
import { runtimeConfig } from '@root/configs'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { Agent } from 'undici'

import type {
  CreateMonitorBody,
  MonitorDetail,
  MonitorListItem,
  MonitorSampleView,
  MonitorView,
  UpdateMonitorBody,
} from './schema'

export type MonitorService = ReturnType<typeof createMonitorService>

const DAY_MS = 86_400_000
const SAMPLE_PREVIEW_LIMIT = 200

const monitorInclude = {
  experimentSpec: {
    include: {
      gatewayEndpoint: {
        select: {
          id: true,
          protocol: true,
          gateway: { select: { id: true, name: true } },
        },
      },
      datasetRevision: {
        select: {
          id: true,
          protocol: true,
          requestPath: true,
          dataset: { select: { name: true } },
        },
      },
    },
  },
} as const

const baselineMetricSelect = {
  id: true,
  protocol: true,
  streaming: true,
  details: true,
  ok: true,
  latencyMs: true,
  totalMs: true,
  requestBytes: true,
  responseBytes: true,
  errorCode: true,
  startedTime: true,
  finishedTime: true,
} satisfies Prisma.MonitorBaselineSampleSelect

const testMetricSelect = {
  id: true,
  protocol: true,
  streaming: true,
  details: true,
  ok: true,
  latencyMs: true,
  totalMs: true,
  inputUnits: true,
  outputUnits: true,
  generationSpeed: true,
  throughputSpeed: true,
  requestBytes: true,
  responseBytes: true,
  errorCode: true,
  startedTime: true,
  finishedTime: true,
} satisfies Prisma.MonitorTestSampleSelect

type MonitorRow = Prisma.MonitorGetPayload<{ include: typeof monitorInclude }>
type MonitorBaselineSampleRow = Prisma.MonitorBaselineSampleGetPayload<Record<string, never>>
type MonitorTestSampleRow = Prisma.MonitorTestSampleGetPayload<Record<string, never>>
type MetricRow = MonitorSampleMetricRow

interface MonitorServiceRuntime {
  readonly monitorRetentionDays: number
}

type UpdateMonitorInput = UpdateMonitorBody & { readonly monitorId: string }

interface PersistMonitorSampleInput {
  monitor: MonitorRow
  sequence: number
  scheduledTime: Date
  result: ExecutedRequest
  details: Record<string, unknown>
}

function jsonRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function errorCode(error: unknown): string {
  if (UserError.is(error)) return error.type
  return 'MONITOR_TARGET_UNAVAILABLE'
}

function nextGridTime(previous: Date, now: Date, intervalMs: number): Date {
  const previousMs = previous.getTime()
  const nowMs = now.getTime()
  if (nowMs < previousMs + intervalMs) return new Date(previousMs + intervalMs)
  const skipped = Math.floor((nowMs - previousMs) / intervalMs) + 1
  return new Date(previousMs + skipped * intervalMs)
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

function toView(row: MonitorRow): MonitorView {
  const spec = row.experimentSpec
  const path = resolveExecutionPath(spec.gatewayEndpoint.protocol, {
    model: spec.model,
    streaming: spec.streaming,
    recordedPath: spec.datasetRevision?.requestPath ?? null,
  })
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    gatewayEndpointId: spec.gatewayEndpointId,
    gatewayId: spec.gatewayEndpoint.gateway.id,
    gatewayName: spec.gatewayEndpoint.gateway.name,
    protocol: spec.gatewayEndpoint.protocol,
    model: spec.model,
    path,
    prompt: spec.prompt,
    cassetteId: spec.datasetRevisionId,
    cassetteName: spec.datasetRevision?.dataset.name ?? null,
    timingProfileId: spec.timingPresetId,
    timingProfileName: spec.timingPresetName,
    streaming: spec.streaming,
    intervalMs: row.intervalMs,
    windowDays: row.windowDays,
    timeoutMs: spec.timeoutMs,
    expectedLatencyMs: spec.expectedLatencyMs,
    expectedLatencyJitter: spec.expectedLatencyJitter,
    expectedGenerationSpeed: spec.expectedGenerationSpeed,
    expectedGenerationSpeedJitter: spec.expectedGenerationSpeedJitter,
    baselineRequests: spec.baselineRequests,
    enabled: row.enabled,
    nextSampleTime: row.nextSampleTime?.toISOString() ?? null,
    lastSampleTime: row.lastSampleTime?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastErrorCode: row.lastErrorCode,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

function experimentInputOf(spec: MonitorRow['experimentSpec']): ExperimentSpecInput {
  return {
    gatewayEndpointId: spec.gatewayEndpointId,
    model: spec.model,
    prompt: spec.prompt,
    datasetRevisionId: spec.datasetRevisionId,
    timingPresetId: spec.timingPresetId,
    timingPresetName: spec.timingPresetName,
    streaming: spec.streaming,
    concurrency: spec.concurrency,
    turbo: spec.turbo,
    requestsPerStage: spec.requestsPerStage,
    warmupRequests: spec.warmupRequests,
    timeoutMs: spec.timeoutMs,
    expectedLatencyMs: spec.expectedLatencyMs,
    expectedLatencyJitter: spec.expectedLatencyJitter,
    expectedGenerationSpeed: spec.expectedGenerationSpeed,
    expectedGenerationSpeedJitter: spec.expectedGenerationSpeedJitter,
    baselineRequests: spec.baselineRequests,
    connectionMode: spec.connectionMode as ExperimentSpecInput['connectionMode'],
  }
}

function toBaselineSampleView(row: MonitorBaselineSampleRow): MonitorSampleView {
  return {
    id: row.id,
    monitorId: row.monitorId,
    kind: 'baseline',
    sequence: row.sequence,
    scheduledTime: row.scheduledTime.toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    protocol: row.protocol as MonitorSampleView['protocol'],
    model: row.model,
    streaming: row.streaming,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    statusCode: row.statusCode,
    ok: row.ok,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalMs,
    inputUnits: null,
    outputUnits: null,
    generationSpeed: null,
    throughputSpeed: null,
    errorCode: row.errorCode,
    attribution: null,
    details: jsonRecord(row.details),
  }
}

function toTestSampleView(row: MonitorTestSampleRow, attribution: AttributedObservation | null): MonitorSampleView {
  return {
    id: row.id,
    monitorId: row.monitorId,
    kind: 'test',
    sequence: row.sequence,
    scheduledTime: row.scheduledTime.toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    protocol: row.protocol as MonitorSampleView['protocol'],
    model: row.model,
    streaming: row.streaming,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    statusCode: row.statusCode,
    ok: row.ok,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalMs,
    inputUnits: row.inputUnits,
    outputUnits: row.outputUnits,
    generationSpeed: row.generationSpeed,
    throughputSpeed: row.throughputSpeed,
    errorCode: row.errorCode,
    attribution,
    details: jsonRecord(row.details),
  }
}

function analysisOf(rows: readonly MetricRow[]): ObservationAnalysis {
  const observations: ObservationAnalysisRow[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind === 'baseline' ? 'baseline' : 'formal',
    ok: row.ok,
    protocol: row.protocol,
    streaming: row.streaming,
    latencyMs: row.latencyMs,
    totalDurationMs: row.totalDurationMs,
    generationSpeed: row.generationSpeed,
    throughputSpeed: row.throughputSpeed,
    inputUnits: row.inputUnits,
    outputUnits: row.outputUnits,
    details: row.details,
  }))
  return analyzeObservations(observations)
}

export function createMonitorService(db: Database, cassettes: CassetteService, profiles: ProfileService, gateways: GatewayService, runtime: MonitorServiceRuntime, planRequester: ExecutionPlanRequester) {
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

  async function resolveExpectations(body: Pick<Partial<CreateMonitorBody>, 'timingProfileId' | 'expectedLatencyMs' | 'expectedLatencyJitter' | 'expectedGenerationSpeed' | 'expectedGenerationSpeedJitter'>, existing?: ExperimentSpecInput): Promise<{
    timingProfileId: string | null
    timingPresetName: string | null
    expectedLatencyMs: number
    expectedLatencyJitter: number
    expectedGenerationSpeed: number
    expectedGenerationSpeedJitter: number
  }> {
    const timingProfileId = body.timingProfileId === undefined
      ? existing?.timingPresetId ?? null
      : body.timingProfileId
    const profile = body.timingProfileId === undefined || timingProfileId === null
      ? null
      : await profiles.requireById(timingProfileId)
    const profileChanged = body.timingProfileId !== undefined
      && body.timingProfileId !== (existing?.timingPresetId ?? null)
    const profileDefaults = profileChanged ? profile : null
    return {
      timingProfileId,
      timingPresetName: body.timingProfileId === null
        ? null
        : profile?.name ?? existing?.timingPresetName ?? null,
      expectedLatencyMs: body.expectedLatencyMs
        ?? profileDefaults?.latencyMs
        ?? existing?.expectedLatencyMs
        ?? profile?.latencyMs
        ?? 800,
      expectedLatencyJitter: body.expectedLatencyJitter
        ?? profileDefaults?.latencyJitter
        ?? existing?.expectedLatencyJitter
        ?? profile?.latencyJitter
        ?? 0,
      expectedGenerationSpeed: body.expectedGenerationSpeed
        ?? profileDefaults?.generationSpeed
        ?? existing?.expectedGenerationSpeed
        ?? profile?.generationSpeed
        ?? 40,
      expectedGenerationSpeedJitter: body.expectedGenerationSpeedJitter
        ?? profileDefaults?.generationSpeedJitter
        ?? existing?.expectedGenerationSpeedJitter
        ?? profile?.generationSpeedJitter
        ?? 0,
    }
  }

  async function resolveCassette(cassetteId: string | null) {
    return cassetteId === null ? null : cassettes.getById(cassetteId)
  }

  async function summaryFor(monitorId: string, windowDays: number, now = new Date()): Promise<{
    start: Date
    end: Date
    rows: MetricRow[]
    analysis: ObservationAnalysis
    summary: ReturnType<typeof summarizeMonitorSamples>
  }> {
    const end = now
    const start = new Date(end.getTime() - windowDays * DAY_MS)
    const [baseline, test] = await Promise.all([
      db.monitorBaselineSample.findMany({
        where: {
          monitorId,
          startedTime: { gte: start, lte: end },
        },
        select: baselineMetricSelect,
      }),
      db.monitorTestSample.findMany({
        where: {
          monitorId,
          startedTime: { gte: start, lte: end },
        },
        select: testMetricSelect,
      }),
    ])
    const rows: MetricRow[] = [
      ...baseline.map((row) => ({
        id: row.id,
        kind: 'baseline' as const,
        protocol: row.protocol,
        streaming: row.streaming,
        details: row.details,
        ok: row.ok,
        latencyMs: row.latencyMs,
        totalDurationMs: row.totalMs,
        inputUnits: null,
        outputUnits: null,
        generationSpeed: null,
        throughputSpeed: null,
        requestBytes: row.requestBytes,
        responseBytes: row.responseBytes,
        errorCode: row.errorCode,
        startedTime: row.startedTime,
        finishedTime: row.finishedTime,
      })),
      ...test.map((row) => ({
        id: row.id,
        kind: 'test' as const,
        protocol: row.protocol,
        streaming: row.streaming,
        details: row.details,
        ok: row.ok,
        latencyMs: row.latencyMs,
        totalDurationMs: row.totalMs,
        inputUnits: row.inputUnits,
        outputUnits: row.outputUnits,
        generationSpeed: row.generationSpeed,
        throughputSpeed: row.throughputSpeed,
        requestBytes: row.requestBytes,
        responseBytes: row.responseBytes,
        errorCode: row.errorCode,
        startedTime: row.startedTime,
        finishedTime: row.finishedTime,
      })),
    ]
    const analysis = analysisOf(rows)
    return {
      start,
      end,
      rows,
      analysis,
      summary: summarizeMonitorSamples(rows, analysis),
    }
  }

  async function listMonitors(): Promise<MonitorListItem[]> {
    const monitors = await db.monitor.findMany({
      include: monitorInclude,
      orderBy: [{ enabled: 'desc' }, { createdTime: 'desc' }],
    })
    return Promise.all(monitors.map(async (monitor) => {
      const windowDays = Math.min(monitor.windowDays, runtime.monitorRetentionDays)
      const { summary } = await summaryFor(monitor.id, windowDays)
      return { ...toView(monitor), summary }
    }))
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
      if (row.kind !== 'test' || row.ok) continue
      const code = row.errorCode ?? 'UNKNOWN'
      errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1)
    }
    const [testSamples, baselineDescending] = await Promise.all([
      db.monitorTestSample.findMany({
        where: { monitorId, startedTime: { gte: start, lte: end } },
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
      db.monitorBaselineSample.findMany({
        where: { monitorId, startedTime: { gte: start, lte: end } },
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
    ])
    const samples = [
      ...testSamples.map((row) => toTestSampleView(row, analysis.observations.get(row.id) ?? null)),
      ...baselineDescending.map(toBaselineSampleView),
    ]
      .sort((left, right) => (
        right.startedTime.localeCompare(left.startedTime)
        || right.sequence - left.sequence
      ))
      .slice(0, SAMPLE_PREVIEW_LIMIT)
    return {
      ...toView(monitor),
      analysisWindowDays,
      retentionDays: runtime.monitorRetentionDays,
      summary,
      buckets: buildMonitorBuckets(rows, start, end),
      errors: [...errorCounts.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
      samples,
      baselineSamples: [...baselineDescending].reverse().map(toBaselineSampleView),
    }
  }

  async function createMonitor(body: CreateMonitorBody): Promise<MonitorView> {
    const name = body.name.trim()
    await ensureNameAvailable(name)
    const endpoint = await gateways.requireEndpointById(body.gatewayEndpointId)
    const cassetteId = body.cassetteId ?? null
    const cassette = await resolveCassette(cassetteId)
    const protocol = endpoint.protocol
    if (cassette !== null && cassette.protocol !== protocol) {
      throw new UserError(
        'PROTOCOL_CASSETTE_MISMATCH',
        { protocol, cassetteProtocol: cassette.protocol },
        '网关协议入口与测试数据协议不一致',
      )
    }
    const responseMode = body.streaming ?? true
    resolveExecutionPath(protocol, {
      model: body.model.trim(),
      streaming: responseMode,
      recordedPath: cassette?.requestPath ?? null,
    })
    const expectations = await resolveExpectations(body)
    const enabled = body.enabled ?? false
    const experimentInput: ExperimentSpecInput = {
      gatewayEndpointId: endpoint.gatewayEndpointId,
      model: body.model.trim(),
      prompt: body.prompt ?? null,
      datasetRevisionId: cassetteId,
      timingPresetId: expectations.timingProfileId,
      timingPresetName: expectations.timingPresetName,
      streaming: responseMode,
      concurrency: 1,
      turbo: false,
      requestsPerStage: 1,
      warmupRequests: 0,
      timeoutMs: body.timeoutMs ?? 120_000,
      expectedLatencyMs: expectations.expectedLatencyMs,
      expectedLatencyJitter: expectations.expectedLatencyJitter,
      expectedGenerationSpeed: expectations.expectedGenerationSpeed,
      expectedGenerationSpeedJitter: expectations.expectedGenerationSpeedJitter,
      baselineRequests: body.baselineRequests ?? 3,
      connectionMode: 'shared-agent',
    }

    const row = await db.$transaction(async (tx) => {
      const spec = await ensureExperimentSpec(tx, experimentInput)
      return tx.monitor.create({
        data: {
          name,
          description: body.description?.trim() || null,
          experimentSpecId: spec.id,
          intervalMs: body.intervalMs ?? 60_000,
          windowDays: Math.min(body.windowDays ?? 7, runtime.monitorRetentionDays),
          enabled,
          nextSampleTime: enabled ? new Date() : null,
        },
        include: monitorInclude,
      })
    })
    return toView(row)
  }

  async function updateMonitor(body: UpdateMonitorInput): Promise<MonitorView> {
    const existing = await requireMonitor(body.monitorId)
    if (body.name !== undefined) await ensureNameAvailable(body.name.trim(), existing.id)
    const current = existing.experimentSpec
    const endpoint = await gateways.requireEndpointById(
      body.gatewayEndpointId ?? current.gatewayEndpointId,
    )
    const cassetteId = body.cassetteId === undefined ? current.datasetRevisionId : body.cassetteId
    const cassette = await resolveCassette(cassetteId)
    const protocol = endpoint.protocol
    if (cassette !== null && cassette.protocol !== protocol) {
      throw new UserError(
        'PROTOCOL_CASSETTE_MISMATCH',
        { protocol, cassetteProtocol: cassette.protocol },
        '网关协议入口与测试数据协议不一致',
      )
    }
    const responseMode = body.streaming ?? current.streaming
    const model = body.model?.trim() ?? current.model
    resolveExecutionPath(protocol, {
      model,
      streaming: responseMode,
      recordedPath: cassette?.requestPath ?? null,
    })
    const currentInput = experimentInputOf(current)
    const expectations = await resolveExpectations(body, currentInput)
    const enabled = body.enabled ?? existing.enabled
    const enabledNow = !existing.enabled && enabled
    const targetChanged = endpoint.gatewayEndpointId !== current.gatewayEndpointId
      || protocol !== current.gatewayEndpoint.protocol
      || model !== current.model
      || cassetteId !== current.datasetRevisionId
      || responseMode !== current.streaming
    const nextSampleTime = !enabled
      ? null
      : enabledNow || targetChanged || existing.nextSampleTime === null
        ? new Date()
        : existing.nextSampleTime
    const experimentInput: ExperimentSpecInput = {
      gatewayEndpointId: endpoint.gatewayEndpointId,
      model,
      prompt: body.prompt === undefined ? current.prompt : body.prompt ?? null,
      datasetRevisionId: cassetteId,
      timingPresetId: expectations.timingProfileId,
      timingPresetName: expectations.timingPresetName,
      streaming: responseMode,
      concurrency: current.concurrency,
      turbo: current.turbo,
      requestsPerStage: current.requestsPerStage,
      warmupRequests: current.warmupRequests,
      timeoutMs: body.timeoutMs ?? current.timeoutMs,
      expectedLatencyMs: expectations.expectedLatencyMs,
      expectedLatencyJitter: expectations.expectedLatencyJitter,
      expectedGenerationSpeed: expectations.expectedGenerationSpeed,
      expectedGenerationSpeedJitter: expectations.expectedGenerationSpeedJitter,
      baselineRequests: body.baselineRequests ?? current.baselineRequests,
      connectionMode: current.connectionMode as ExperimentSpecInput['connectionMode'],
    }

    const row = await db.$transaction(async (tx) => {
      const spec = await ensureExperimentSpec(tx, experimentInput, {
        lineageId: current.lineageId,
      })
      return tx.monitor.update({
        where: { id: existing.id },
        data: {
          ...(body.name === undefined ? {} : { name: body.name.trim() }),
          ...(body.description === undefined ? {} : { description: body.description?.trim() || null }),
          experimentSpecId: spec.id,
          ...(body.intervalMs === undefined ? {} : { intervalMs: body.intervalMs }),
          ...(body.windowDays === undefined
            ? {}
            : { windowDays: Math.min(body.windowDays, runtime.monitorRetentionDays) }),
          enabled,
          nextSampleTime,
        },
        include: monitorInclude,
      })
    })
    return toView(row)
  }

  async function removeMonitor(monitorId: string): Promise<boolean> {
    const monitor = await requireMonitor(monitorId)
    const controller = controllers.get(monitorId)
    controller?.abort()
    await db.$transaction(async (tx) => {
      await tx.monitor.delete({ where: { id: monitorId } })
      await pruneExperimentSpecLineage(tx, monitor.experimentSpec.lineageId)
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

  async function nextSequence(monitorId: string, kind: 'baseline' | 'test'): Promise<number> {
    const latest = kind === 'baseline'
      ? await db.monitorBaselineSample.findFirst({
          where: { monitorId },
          orderBy: { sequence: 'desc' },
          select: { sequence: true },
        })
      : await db.monitorTestSample.findFirst({
          where: { monitorId },
          orderBy: { sequence: 'desc' },
          select: { sequence: true },
        })
    return (latest?.sequence ?? -1) + 1
  }

  async function persistBaselineSample(input: PersistMonitorSampleInput): Promise<void> {
    const { monitor, sequence, scheduledTime, result, details } = input
    const spec = monitor.experimentSpec
    await db.monitorBaselineSample.create({
      data: {
        monitorId: monitor.id,
        sequence,
        scheduledTime,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        method: result.method,
        path: result.path,
        protocol: spec.gatewayEndpoint.protocol,
        model: spec.model,
        streaming: spec.streaming,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: storedMs(result.latencyMs),
        totalMs: Math.round(result.totalDurationMs),
        errorCode: result.errorCode,
        details: { ...observationDetails(result, false), ...details } as Prisma.InputJsonValue,
      },
    })
  }

  async function persistTestSample(input: PersistMonitorSampleInput): Promise<void> {
    const { monitor, sequence, scheduledTime, result, details } = input
    const spec = monitor.experimentSpec
    await db.monitorTestSample.create({
      data: {
        monitorId: monitor.id,
        sequence,
        scheduledTime,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        method: result.method,
        path: result.path,
        protocol: spec.gatewayEndpoint.protocol,
        model: spec.model,
        streaming: spec.streaming,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: storedMs(result.latencyMs),
        totalMs: Math.round(result.totalDurationMs),
        inputUnits: result.inputUnits,
        outputUnits: result.outputUnits,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        errorCode: result.errorCode,
        details: { ...observationDetails(result, true), ...details } as Prisma.InputJsonValue,
      },
    })
  }

  async function resolveTarget(monitor: MonitorRow): Promise<ExecutionTarget> {
    const spec = monitor.experimentSpec
    const connection = await gateways.resolveEndpointConnection(spec.gatewayEndpointId)
    return {
      gatewayId: connection.gatewayId,
      gatewayName: connection.gatewayName,
      gatewayBaseUrl: connection.baseUrl,
      apiKey: connection.apiKey,
      protocol: connection.protocol,
      model: spec.model,
      prompt: spec.prompt,
      cassetteId: spec.datasetRevisionId,
      streaming: spec.streaming,
      timeoutMs: spec.timeoutMs,
      timing: {
        latencyMs: spec.expectedLatencyMs,
        generationSpeed: spec.expectedGenerationSpeed,
        latencyJitter: spec.expectedLatencyJitter,
        generationSpeedJitter: spec.expectedGenerationSpeedJitter,
      },
    }
  }

  async function computeNextSchedule(monitorId: string, scheduledTime: Date, completedTime: Date, scheduled: boolean): Promise<Date | null> {
    const latest = await db.monitor.findUnique({
      where: { id: monitorId },
      select: { enabled: true, intervalMs: true, nextSampleTime: true },
    })
    if (latest === null || !latest.enabled) return null
    if (!scheduled) return latest.nextSampleTime
    return nextGridTime(latest.nextSampleTime ?? scheduledTime, completedTime, latest.intervalMs)
  }

  async function recordTargetError(monitor: MonitorRow, scheduledTime: Date, scheduled: boolean, error: unknown): Promise<void> {
    const now = new Date()
    const nextSampleTime = await computeNextSchedule(monitor.id, scheduledTime, now, scheduled)
    await db.monitor.update({
      where: { id: monitor.id },
      data: {
        lastSampleTime: now,
        lastStatus: 'Error',
        lastErrorCode: errorCode(error),
        nextSampleTime,
      },
    }).catch(() => {})
  }

  async function executeSample(monitorId: string, scheduledTime: Date, scheduled: boolean, signal: AbortSignal): Promise<void> {
    const monitor = await db.monitor.findUnique({
      where: { id: monitorId },
      include: monitorInclude,
    })
    if (monitor === null || (scheduled && !monitor.enabled)) return

    let target: ExecutionTarget
    try {
      target = await resolveTarget(monitor)
    } catch (error) {
      await recordTargetError(monitor, scheduledTime, scheduled, error)
      return
    }
    const spec = monitor.experimentSpec
    const entries = spec.datasetRevisionId === null
      ? []
      : cassettes.entriesOfCassetteId(spec.datasetRevisionId)
    const executionId = `monitor:${monitor.id}`
    let baselineState: 'not_configured' | 'refreshed' | 'failed' = 'not_configured'
    const baselineRequests = spec.baselineRequests
    const formalSequence = await nextSequence(monitor.id, 'test')
    const context: ObservationContext = {
      phase: 'monitor',
      batchId: `${monitor.id}:sample:${formalSequence}`,
      stage: scheduled ? 'scheduled' : 'manual',
      concurrency: 1,
      connectionMode: spec.connectionMode as ObservationContext['connectionMode'],
    }
    let baselineSuccessfulCount = 0
    let baselineFailedCount = 0
    if (baselineRequests > 0) {
      for (let sampleIndex = 0; sampleIndex < baselineRequests; sampleIndex += 1) {
        const result = await executeBaselineRequest({
          target,
          entries,
          executionId,
          requestIndex: formalSequence,
          sampleIndex,
          sampleCount: baselineRequests,
          context,
          signal,
          dispatcher,
          clock,
        })
        const sequence = await nextSequence(monitor.id, 'baseline')
        await persistBaselineSample({
          monitor,
          sequence,
          scheduledTime,
          result,
          details: {
            baselinePhase: 'sample',
            baselineBatchId: context.batchId,
          },
        })
        if (result.ok) baselineSuccessfulCount += 1
        else baselineFailedCount += 1
      }
      baselineState = baselineFailedCount === 0 ? 'refreshed' : 'failed'
    }

    const result = await executeFormalRequest({
      target,
      entries,
      executionId,
      index: formalSequence,
      requestKey: `sample:${formalSequence}`,
      context,
      signal,
      dispatcher,
      planRequester,
      clock,
    })
    await persistTestSample({
      monitor,
      sequence: formalSequence,
      scheduledTime,
      result,
      details: {
        baselineState,
        baselineBatchId: context.batchId,
        baselineExpectedCount: baselineRequests,
        baselineSampleCount: baselineSuccessfulCount + baselineFailedCount,
        baselineSuccessfulCount,
        baselineFailedCount,
      },
    })
    const nextSampleTime = await computeNextSchedule(
      monitor.id,
      scheduledTime,
      result.finishedTime,
      scheduled,
    )
    await db.monitor.update({
      where: { id: monitor.id },
      data: {
        lastSampleTime: result.startedTime,
        lastStatus: result.ok ? 'Success' : 'Failed',
        lastErrorCode: result.errorCode,
        nextSampleTime,
      },
    })
  }

  function launch(monitorId: string, scheduledTime: Date, scheduled: boolean): boolean {
    if (jobs.has(monitorId)) return false
    const controller = new AbortController()
    controllers.set(monitorId, controller)
    const job = executeSample(monitorId, scheduledTime, scheduled, controller.signal)
      .catch((error: unknown) => {
        console.error('[monitor] sample failed', { monitorId, error })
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
    const result = await db.monitor.updateMany({
      where: { enabled: true },
      data: {
        nextSampleTime: now,
      },
    })
    return result.count
  }

  async function reconcileSchedules(now = new Date()): Promise<number> {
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
    const cutoff = new Date(now.getTime() - runtime.monitorRetentionDays * DAY_MS)
    const [baseline, test] = await Promise.all([
      db.monitorBaselineSample.deleteMany({
        where: { startedTime: { lt: cutoff } },
      }),
      db.monitorTestSample.deleteMany({
        where: { startedTime: { lt: cutoff } },
      }),
    ])
    return baseline.count + test.count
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
    cassetteService,
    profileService,
    gatewayService,
    replayService,
    runtimeConfig,
  ] as const,
  create: (ctx) => createMonitorService(
    ctx.stores.database,
    ctx.services.cassette,
    ctx.services.profile,
    ctx.services.gateway,
    ctx.configs.runtime,
    (input) => ctx.services.replay.prepare(input),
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
