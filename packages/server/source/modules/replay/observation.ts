import { percentile } from '@helpers/stats'
import type { Prisma } from '@prisma/generated/client'
import { runtimeConfig } from '@root/configs'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

export type ObservationService = ReturnType<typeof createObservationService>

export interface ReplayObservationInput {
  requestId: string
  startTime: Date
  endTime: Date
  method: string
  path: string
  model: string | null
  protocol: string | null
  streaming: boolean
  cassetteId: string | null
  cassetteName: string | null
  entryId: string | null
  matchScore: number | null
  matchMode: string | null
  status: 'success' | 'miss' | 'error'
  httpStatus: number
  latencyMs: number | null
  totalMs: number | null
  outputTokens: number | null
  generationSpeed: number | null
  throughputSpeed: number | null
  clientIp: string | null
  userAgent: string | null
  errorCode: string | null
}

export function createObservationService(db: Database, retentionHours: number) {
  let buffer: Prisma.ReplayRequestCreateManyInput[] = []
  let flushing: Promise<void> | null = null
  let timer: NodeJS.Timeout | null = null

  async function flush(): Promise<void> {
    if (flushing !== null) return flushing
    if (buffer.length === 0) return
    const rows = buffer
    buffer = []
    flushing = (async () => {
      try {
        await db.replayRequest.createMany({ data: rows, skipDuplicates: true })
      } catch (error) {
        buffer = [...rows, ...buffer]
        throw error
      }
    })()
    try {
      await flushing
    } finally {
      flushing = null
    }
  }

  function record(input: ReplayObservationInput): void {
    buffer.push({
      requestId: input.requestId,
      startTime: input.startTime,
      endTime: input.endTime,
      method: input.method,
      path: input.path,
      model: input.model,
      protocol: input.protocol,
      streaming: input.streaming,
      cassetteId: input.cassetteId,
      cassetteName: input.cassetteName,
      entryId: input.entryId,
      matchScore: input.matchScore,
      matchMode: input.matchMode,
      status: input.status,
      httpStatus: input.httpStatus,
      latencyMs: input.latencyMs,
      totalMs: input.totalMs,
      outputTokens: input.outputTokens,
      generationSpeed: input.generationSpeed,
      throughputSpeed: input.throughputSpeed,
      clientIp: input.clientIp,
      userAgent: input.userAgent,
      errorCode: input.errorCode,
    })
    if (buffer.length >= 100) void flush()
  }

  async function list(options: { limit?: number; status?: string; model?: string; protocol?: string; cassetteName?: string } = {}) {
    const rows = await db.replayRequest.findMany({
      where: {
        ...(options.status === undefined ? {} : { status: options.status }),
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.protocol === undefined ? {} : { protocol: options.protocol }),
        ...(options.cassetteName === undefined ? {} : { cassetteName: options.cassetteName }),
      },
      orderBy: { startTime: 'desc' },
      take: Math.min(500, Math.max(1, options.limit ?? 100)),
    })
    return rows.map((row) => ({
      ...row,
      startTime: row.startTime.toISOString(),
      endTime: row.endTime?.toISOString() ?? null,
    }))
  }

  async function summary(hours = 24) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000)
    const rows = await db.replayRequest.findMany({
      where: { startTime: { gte: since } },
      orderBy: { startTime: 'desc' },
      take: 5000,
      select: {
        status: true,
        latencyMs: true,
        totalMs: true,
        generationSpeed: true,
        throughputSpeed: true,
        outputTokens: true,
        streaming: true,
        startTime: true,
      },
    })

    const latencies = rows.map((row) => row.latencyMs).filter((value): value is number => value !== null)
    const totals = rows.map((row) => row.totalMs).filter((value): value is number => value !== null)
    const generationSpeeds = rows
      .map((row) => row.generationSpeed)
      .filter((value): value is number => value !== null)
    const throughputSpeeds = rows
      .map((row) => row.throughputSpeed)
      .filter((value): value is number => value !== null)
    const success = rows.filter((row) => row.status === 'success').length
    const miss = rows.filter((row) => row.status === 'miss').length
    const error = rows.filter((row) => row.status === 'error').length

    return {
      hours,
      total: rows.length,
      success,
      miss,
      error,
      matchRate: rows.length === 0 ? null : success / rows.length,
      streaming: rows.filter((row) => row.streaming).length,
      latencyAvgMs: latencies.length === 0 ? null : latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
      latencyP50Ms: percentile(latencies, 0.5),
      latencyP95Ms: percentile(latencies, 0.95),
      totalP50: percentile(totals, 0.5),
      totalP95: percentile(totals, 0.95),
      generationSpeedAvg: generationSpeeds.length === 0
        ? null
        : generationSpeeds.reduce((sum, value) => sum + value, 0) / generationSpeeds.length,
      throughputSpeedAvg: throughputSpeeds.length === 0
        ? null
        : throughputSpeeds.reduce((sum, value) => sum + value, 0) / throughputSpeeds.length,
      totalOutputTokens: rows.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0),
    }
  }

  async function purgeOld(): Promise<number> {
    const cutoff = new Date(Date.now() - retentionHours * 60 * 60 * 1000)
    const result = await db.replayRequest.deleteMany({ where: { startTime: { lt: cutoff } } })
    return result.count
  }

  async function clear(): Promise<number> {
    await flush()
    const result = await db.replayRequest.deleteMany()
    return result.count
  }

  return {
    record,
    flush,
    list,
    summary,
    purgeOld,
    clear,
    async init() {
      timer = setInterval(() => {
        void flush().catch((error: unknown) => console.error('[observation] flush failed', error))
      }, 1000)
      timer.unref()
      void purgeOld().catch((error: unknown) => console.error('[observation] purge failed', error))
    },
    async dispose() {
      if (timer !== null) clearInterval(timer)
      timer = null
      await flush()
    },
  }
}

export const observationService = defineService({
  name: 'observation',
  uses: [databaseStore, runtimeConfig] as const,
  create: (ctx) => createObservationService(ctx.stores.database, ctx.configs.runtime.requestRetentionHours),
  async init(service) {
    await service.init()
  },
  async dispose(service) {
    await service.dispose()
  },
})
