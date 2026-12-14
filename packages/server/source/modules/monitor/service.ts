import { UserError } from '@errors'
import {
  buildMonitorBuckets,
  type MonitorSampleMetricRow,
  summarizeMonitorSamples,
} from '@helpers/monitor-stats'
import { percentile } from '@helpers/stats'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { ExecutionTarget } from '@modules/execution'
import {
  executeBaselineRequest,
  executeFormalRequest,
  resolveExecutionPath,
  resolveExecutionProtocol,
} from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import type { Prisma } from '@prisma/generated/client'
import { runtimeConfig } from '@root/configs'
import { getProtocolAdapter } from '@root/protocols'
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
  gateway: { select: { name: true } },
} as const

const metricSelect = {
  kind: true,
  ok: true,
  latencyMs: true,
  gatewayLatencyMs: true,
  totalMs: true,
  outputTokens: true,
  generationSpeed: true,
  throughputSpeed: true,
  requestBytes: true,
  responseBytes: true,
  errorCode: true,
  startedTime: true,
  finishedTime: true,
} satisfies Prisma.MonitorSampleSelect

type MonitorRow = Prisma.MonitorGetPayload<{ include: typeof monitorInclude }>
type MonitorSampleRow = Prisma.MonitorSampleGetPayload<Record<string, never>>
type MetricRow = MonitorSampleMetricRow & { readonly errorCode: string | null }

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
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

function toView(row: MonitorRow): MonitorView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    gatewayId: row.gatewayId,
    gatewayName: row.gateway.name,
    protocol: row.protocol,
    protocolConfig: asRecord(row.protocolConfig),
    model: row.model,
    path: row.path,
    prompt: row.prompt,
    cassetteName: row.cassetteName,
    profileName: row.profileName,
    streaming: row.streaming,
    intervalMs: row.intervalMs,
    windowDays: row.windowDays,
    timeoutMs: row.timeoutMs,
    expectedLatencyMs: row.expectedLatencyMs,
    expectedGenerationSpeed: row.expectedGenerationSpeed,
    baselineRequests: row.baselineRequests,
    baselineRefreshSamples: row.baselineRefreshSamples,
    baselineLatencyMs: row.baselineLatencyMs,
    samplesSinceBaseline: row.samplesSinceBaseline,
    enabled: row.enabled,
    nextSampleTime: row.nextSampleTime?.toISOString() ?? null,
    lastSampleTime: row.lastSampleTime?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastErrorCode: row.lastErrorCode,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

function toSampleView(row: MonitorSampleRow): MonitorSampleView {
  return {
    ...row,
    kind: row.kind === 'baseline' ? 'baseline' : 'test',
    scheduledTime: row.scheduledTime.toISOString(),
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    details: jsonRecord(row.details),
  }
}

export function createMonitorService(
  db: Database,
  cassettes: CassetteService,
  profiles: ProfileService,
  gateways: GatewayService,
  runtime: { readonly monitorRetentionDays: number },
) {
  const dispatcher = new Agent({
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
    connect: { timeout: 10_000 },
  })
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

  async function resolveExpectations(
    body: Pick<
      Partial<CreateMonitorBody>,
      'profileName' | 'expectedLatencyMs' | 'expectedGenerationSpeed'
    >,
    existing?: MonitorRow,
  ): Promise<{ expectedLatencyMs: number; expectedGenerationSpeed: number }> {
    let expectedLatencyMs = body.expectedLatencyMs ?? existing?.expectedLatencyMs
    let expectedGenerationSpeed = body.expectedGenerationSpeed ?? existing?.expectedGenerationSpeed
    if (body.profileName !== undefined && body.profileName !== '') {
      const profile = await profiles.find(body.profileName)
      if (profile === null) {
        throw new UserError('TIMING_PROFILE_NOT_FOUND', { name: body.profileName }, `时延预设「${body.profileName}」不存在`)
      }
      expectedLatencyMs = body.expectedLatencyMs ?? profile.latencyMs
      expectedGenerationSpeed = body.expectedGenerationSpeed ?? profile.generationSpeed
    }
    return {
      expectedLatencyMs: expectedLatencyMs ?? 800,
      expectedGenerationSpeed: expectedGenerationSpeed ?? 40,
    }
  }

  async function resolveCassette(name: string | null) {
    return name === null ? null : cassettes.get(name)
  }

  async function summaryFor(
    monitorId: string,
    windowDays: number,
    now = new Date(),
  ): Promise<{
    start: Date
    end: Date
    rows: MetricRow[]
    summary: ReturnType<typeof summarizeMonitorSamples>
  }> {
    const end = now
    const start = new Date(end.getTime() - windowDays * DAY_MS)
    const rows = await db.monitorSample.findMany({
      where: {
        monitorId,
        startedTime: { gte: start, lte: end },
      },
      select: metricSelect,
    })
    return {
      start,
      end,
      rows,
      summary: summarizeMonitorSamples(rows),
    }
  }

  async function listMonitors(): Promise<MonitorListItem[]> {
    const monitors = await db.monitor.findMany({
      include: monitorInclude,
      orderBy: [{ enabled: 'desc' }, { createdTime: 'desc' }],
      take: 100,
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
    const { start, end, rows, summary } = await summaryFor(monitorId, analysisWindowDays, now)
    const errorCounts = new Map<string, number>()
    for (const row of rows) {
      if (row.kind !== 'test' || row.ok) continue
      const code = row.errorCode ?? 'UNKNOWN'
      errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1)
    }
    const [samples, baselineDescending] = await Promise.all([
      db.monitorSample.findMany({
        where: { monitorId, startedTime: { gte: start, lte: end } },
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
      db.monitorSample.findMany({
        where: { monitorId, kind: 'baseline', startedTime: { gte: start, lte: end } },
        orderBy: [{ startedTime: 'desc' }, { sequence: 'desc' }],
        take: SAMPLE_PREVIEW_LIMIT,
      }),
    ])
    return {
      ...toView(monitor),
      analysisWindowDays,
      retentionDays: runtime.monitorRetentionDays,
      summary,
      buckets: buildMonitorBuckets(rows, start, end),
      errors: [...errorCounts.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code)),
      samples: samples.map(toSampleView),
      baselineSamples: baselineDescending.reverse().map(toSampleView),
    }
  }

  async function createMonitor(body: CreateMonitorBody): Promise<MonitorView> {
    const name = body.name.trim()
    await ensureNameAvailable(name)
    const cassetteName = body.cassetteName?.trim() || null
    const cassette = await resolveCassette(cassetteName)
    const responseMode = body.streaming ?? true
    const protocol = resolveExecutionProtocol({
      bodyProtocol: body.protocol,
      cassetteProtocol: cassette?.protocol,
      path: body.path ?? cassette?.requestPath ?? '',
    })
    const path = resolveExecutionPath(protocol, body.path ?? cassette?.requestPath ?? undefined, responseMode)
    const expectations = await resolveExpectations(body)
    const gateway = await gateways.requireGateway(body.gatewayId)
    await gateways.requireEndpoint(gateway.id, protocol)
    const enabled = body.enabled ?? false

    const row = await db.monitor.create({
      data: {
        name,
        description: body.description?.trim() || null,
        gatewayId: gateway.id,
        protocol,
        protocolConfig: (body.protocolConfig ?? {}) as Prisma.InputJsonValue,
        model: body.model.trim(),
        path,
        prompt: body.prompt ?? null,
        cassetteName,
        profileName: body.profileName?.trim() || null,
        streaming: responseMode,
        intervalMs: body.intervalMs ?? 60_000,
        windowDays: Math.min(body.windowDays ?? 7, runtime.monitorRetentionDays),
        timeoutMs: body.timeoutMs ?? 120_000,
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        baselineRequests: body.baselineRequests ?? 3,
        baselineRefreshSamples: body.baselineRefreshSamples ?? 100,
        enabled,
        nextSampleTime: enabled ? new Date() : null,
      },
      include: monitorInclude,
    })
    return toView(row)
  }

  async function updateMonitor(body: UpdateMonitorBody): Promise<MonitorView> {
    const existing = await requireMonitor(body.monitorId)
    if (body.name !== undefined) await ensureNameAvailable(body.name.trim(), existing.id)
    const cassetteName = body.cassetteName === undefined
      ? existing.cassetteName
      : body.cassetteName.trim() || null
    const cassette = await resolveCassette(cassetteName)
    const responseMode = body.streaming ?? existing.streaming
    const protocol = resolveExecutionProtocol({
      bodyProtocol: body.protocol,
      cassetteProtocol: cassette?.protocol,
      path: body.path ?? cassette?.requestPath ?? existing.path,
      fallback: existing.protocol,
    })
    const protocolChanged = protocol !== existing.protocol
    const fallbackPath = protocolChanged
      ? getProtocolAdapter(protocol)?.descriptor.requestPaths[0]
      : existing.path
    const candidatePath = body.path
      ?? (body.cassetteName !== undefined && cassette !== null
        ? cassette.requestPath ?? fallbackPath
        : fallbackPath)
      ?? existing.path
    const path = resolveExecutionPath(protocol, candidatePath, responseMode)
    const model = body.model?.trim() ?? existing.model
    const gatewayId = body.gatewayId ?? existing.gatewayId
    await gateways.requireEndpoint(gatewayId, protocol)
    const expectations = await resolveExpectations({
      profileName: body.profileName ?? existing.profileName ?? undefined,
      expectedLatencyMs: body.expectedLatencyMs,
      expectedGenerationSpeed: body.expectedGenerationSpeed,
    }, existing)
    const enabled = body.enabled ?? existing.enabled
    const enabledNow = !existing.enabled && enabled
    const targetChanged = gatewayId !== existing.gatewayId
      || protocol !== existing.protocol
      || path !== existing.path
      || model !== existing.model
      || cassetteName !== existing.cassetteName
      || responseMode !== existing.streaming
    const baselineRequests = body.baselineRequests ?? existing.baselineRequests
    const resetBaseline = enabledNow
      || targetChanged
      || baselineRequests !== existing.baselineRequests
      || baselineRequests === 0
    const nextSampleTime = !enabled
      ? null
      : enabledNow || body.enabled === true && existing.nextSampleTime === null
        ? new Date()
        : existing.nextSampleTime

    const row = await db.monitor.update({
      where: { id: existing.id },
      data: {
        ...(body.name === undefined ? {} : { name: body.name.trim() }),
        ...(body.description === undefined ? {} : { description: body.description?.trim() || null }),
        gatewayId,
        protocol,
        ...(body.protocolConfig === undefined ? {} : { protocolConfig: body.protocolConfig as Prisma.InputJsonValue }),
        model,
        path,
        ...(body.prompt === undefined ? {} : { prompt: body.prompt ?? null }),
        cassetteName,
        ...(body.profileName === undefined ? {} : { profileName: body.profileName?.trim() || null }),
        streaming: responseMode,
        ...(body.intervalMs === undefined ? {} : { intervalMs: body.intervalMs }),
        ...(body.windowDays === undefined
          ? {}
          : { windowDays: Math.min(body.windowDays, runtime.monitorRetentionDays) }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        baselineRequests,
        ...(body.baselineRefreshSamples === undefined
          ? {}
          : { baselineRefreshSamples: body.baselineRefreshSamples }),
        ...(resetBaseline
          ? { baselineLatencyMs: null, samplesSinceBaseline: 0 }
          : {}),
        enabled,
        nextSampleTime,
      },
      include: monitorInclude,
    })
    return toView(row)
  }

  async function removeMonitor(monitorId: string): Promise<boolean> {
    await requireMonitor(monitorId)
    const controller = controllers.get(monitorId)
    controller?.abort()
    await db.monitor.delete({ where: { id: monitorId } })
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

  async function nextSequence(monitorId: string): Promise<number> {
    const latest = await db.monitorSample.findFirst({
      where: { monitorId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    })
    return (latest?.sequence ?? -1) + 1
  }

  async function persistSample(input: {
    monitor: MonitorRow
    kind: 'baseline' | 'test'
    sequence: number
    scheduledTime: Date
    result: Awaited<ReturnType<typeof executeFormalRequest>>
    details: Record<string, unknown>
  }): Promise<void> {
    const { monitor, kind, sequence, scheduledTime, result, details } = input
    await db.monitorSample.create({
      data: {
        monitorId: monitor.id,
        kind,
        sequence,
        scheduledTime,
        startedTime: result.startedTime,
        finishedTime: result.finishedTime,
        method: result.method,
        path: result.path,
        protocol: monitor.protocol,
        model: monitor.model,
        streaming: monitor.streaming,
        requestBytes: result.requestBytes,
        responseBytes: result.responseBytes,
        statusCode: result.statusCode,
        ok: result.ok,
        latencyMs: result.latencyMs,
        expectedLatencyMs: kind === 'test' ? monitor.expectedLatencyMs : null,
        expectedGenerationSpeed: kind === 'test' ? monitor.expectedGenerationSpeed : null,
        baselineLatencyMs: result.baselineLatencyMs,
        gatewayLatencyMs: result.gatewayLatencyMs,
        totalMs: result.totalMs,
        outputTokens: result.outputTokens,
        generationSpeed: result.generationSpeed,
        throughputSpeed: result.throughputSpeed,
        errorCode: result.errorCode,
        details: details as Prisma.InputJsonValue,
      },
    })
  }

  async function resolveTarget(monitor: MonitorRow): Promise<ExecutionTarget> {
    const connection = await gateways.resolveConnection(monitor.gatewayId, monitor.protocol)
    return {
      gatewayId: connection.gatewayId,
      gatewayName: connection.gatewayName,
      gatewayBaseUrl: connection.baseUrl,
      apiKey: connection.apiKey,
      protocol: monitor.protocol,
      protocolConfig: asRecord(monitor.protocolConfig),
      model: monitor.model,
      path: monitor.path,
      prompt: monitor.prompt,
      cassetteName: monitor.cassetteName,
      profileName: monitor.profileName,
      streaming: monitor.streaming,
      timeoutMs: monitor.timeoutMs,
      expectedLatencyMs: monitor.expectedLatencyMs,
      expectedGenerationSpeed: monitor.expectedGenerationSpeed,
    }
  }

  async function computeNextSchedule(
    monitorId: string,
    scheduledTime: Date,
    completedTime: Date,
    scheduled: boolean,
  ): Promise<Date | null> {
    const latest = await db.monitor.findUnique({
      where: { id: monitorId },
      select: { enabled: true, intervalMs: true, nextSampleTime: true },
    })
    if (latest === null || !latest.enabled) return null
    if (!scheduled) return latest.nextSampleTime
    return nextGridTime(latest.nextSampleTime ?? scheduledTime, completedTime, latest.intervalMs)
  }

  async function recordTargetError(
    monitor: MonitorRow,
    scheduledTime: Date,
    scheduled: boolean,
    error: unknown,
  ): Promise<void> {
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

  async function executeSample(
    monitorId: string,
    scheduledTime: Date,
    scheduled: boolean,
    signal: AbortSignal,
  ): Promise<void> {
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
    const entries = monitor.cassetteName === null ? [] : cassettes.entriesOfCassette(monitor.cassetteName)
    const executionId = `monitor:${monitor.id}`
    let baselineLatencyMs = monitor.baselineLatencyMs
    let samplesSinceBaseline = monitor.samplesSinceBaseline
    let baselineState: 'not_configured' | 'reused' | 'refreshed' | 'failed' = 'not_configured'
    let baselineBatchP50Ms: number | null = null

    if (monitor.baselineRequests > 0) {
      const shouldRefresh = baselineLatencyMs === null
        || samplesSinceBaseline >= monitor.baselineRefreshSamples
      if (shouldRefresh) {
        const results = []
        for (let index = 0; index < monitor.baselineRequests; index += 1) {
          if (signal.aborted) break
          const result = await executeBaselineRequest({
            target,
            entries,
            executionId,
            signal,
            dispatcher,
          })
          const sequence = await nextSequence(monitor.id)
          await persistSample({
            monitor,
            kind: 'baseline',
            sequence,
            scheduledTime,
            result,
            details: {
              ...result.details,
              baselineState: 'probe',
            },
          })
          results.push(result)
        }
        const batchP50 = percentile(
          results.filter((result) => result.ok).map((result) => result.totalMs),
          0.5,
        )
        if (batchP50 !== null) {
          baselineBatchP50Ms = Math.round(batchP50)
          baselineLatencyMs = baselineBatchP50Ms
          samplesSinceBaseline = 0
          baselineState = 'refreshed'
        } else {
          baselineState = 'failed'
        }
      } else {
        baselineState = 'reused'
      }
    } else {
      baselineLatencyMs = null
    }

    const formalSequence = await nextSequence(monitor.id)
    const result = await executeFormalRequest({
      target,
      entries,
      executionId,
      index: formalSequence,
      baselineLatencyMs,
      signal,
      dispatcher,
    })
    await persistSample({
      monitor,
      kind: 'test',
      sequence: formalSequence,
      scheduledTime,
      result,
      details: {
        ...result.details,
        baselineState,
        baselineLatencyMs,
        baselineBatchP50Ms,
      },
    })
    const nextSamplesSinceBaseline = monitor.baselineRequests === 0
      ? 0
      : samplesSinceBaseline + 1
    const nextSampleTime = await computeNextSchedule(
      monitor.id,
      scheduledTime,
      result.finishedTime,
      scheduled,
    )
    await db.monitor.update({
      where: { id: monitor.id },
      data: {
        baselineLatencyMs: monitor.baselineRequests === 0 ? null : baselineLatencyMs,
        samplesSinceBaseline: nextSamplesSinceBaseline,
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
    const result = await db.monitorSample.deleteMany({
      where: { startedTime: { lt: cutoff } },
    })
    return result.count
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
  uses: [databaseStore, cassetteService, profileService, gatewayService, runtimeConfig] as const,
  create: (ctx) => createMonitorService(
    ctx.stores.database,
    ctx.services.cassette,
    ctx.services.profile,
    ctx.services.gateway,
    ctx.configs.runtime,
  ),
  async init(service) {
    await service.reconcileSchedules()
    await service.cleanupExpired()
  },
  async dispose(service) {
    await service.dispose()
  },
})
