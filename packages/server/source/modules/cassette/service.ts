import { UserError } from '@errors'
import { DEFAULT_DATASET_VERSION, sha256Json } from '@helpers/dataset'
import type { IndexedEntry, MatchOptions, MatchRequest, MatchResult } from '@helpers/matcher'
import { findMatch, indexEntry } from '@helpers/matcher'
import { formatSseEvents } from '@helpers/sse'
import type { EntryTiming, RecordedResponse, ReplayEntry, SseEvent } from '@helpers/types'
import { normalizeUsage } from '@helpers/usage'
import type { Prisma } from '@prisma/generated/client'
import {
  getProtocolAdapter,
  inferProtocolFromPaths,
  type ProtocolAdapter,
  requireProtocolAdapter,
} from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type { CassetteImportBody, CassetteSummary, ParsedEntry } from './schema'
import { parseImportEntries } from './schema'

export type CassetteService = ReturnType<typeof createCassetteService>

function resolveImportProtocol(explicit: string | undefined, paths: readonly string[]): string {
  if (explicit !== undefined) {
    if (getProtocolAdapter(explicit) === null) {
      throw new UserError(
        'UNSUPPORTED_PROTOCOL',
        { protocol: explicit },
        `协议「${explicit}」未在代码注册表中登记`,
      )
    }
    return explicit
  }
  const inferred = inferProtocolFromPaths(paths)
  if (inferred === null) {
    throw new UserError(
      'PROTOCOL_REQUIRED',
      { paths: [...new Set(paths)] },
      '无法从请求路径推断协议，请指定已注册协议或在代码中新增 ProtocolAdapter',
    )
  }
  return inferred.id
}

function headerRecord(value: Prisma.JsonValue | null): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]))
}

interface ReplayEntrySource {
  id: string
  cassetteId: string
  sequence: number
  sessionId: string | null
  requestMethod: string
  requestPath: string
  requestModel: string | null
  requestHeaders: Prisma.JsonValue | null
  requestBody: Prisma.JsonValue
  responseStatus: number
  responseHeaders: Prisma.JsonValue | null
  responseBody: Prisma.JsonValue | null
  responseStream: Prisma.JsonValue | null
  usage: Prisma.JsonValue | null
  timing: Prisma.JsonValue | null
  tags: string[]
  cassette: { name: string; protocol: string; version: string }
}

interface CassetteSummarySource {
  id: string
  name: string
  description: string | null
  source: 'builtin' | 'official' | 'upload' | null
  protocol: string
  version: string
  sha256: string | null
  requestPath: string | null
  requestBytes: number
  responseBytes: number
  entryCount: number
  models: string[]
  createdTime: Date
  updatedTime: Date
}

type CassetteMatchOptions = Omit<MatchOptions, 'threshold' | 'onMiss'> & { threshold: number; onMiss: 'error' | 'nearest' }

function toReplayEntry(row: ReplayEntrySource): ReplayEntry {
  const stream = Array.isArray(row.responseStream) ? row.responseStream as unknown as SseEvent[] : undefined
  const response: RecordedResponse = {
    status: row.responseStatus,
    ...(headerRecord(row.responseHeaders) === undefined ? {} : { headers: headerRecord(row.responseHeaders) }),
    ...(row.responseBody === null ? {} : { body: row.responseBody }),
    ...(stream === undefined ? {} : { stream }),
  }

  return {
    id: row.id,
    cassetteId: row.cassetteId,
    cassetteName: row.cassette.name,
    protocol: row.cassette.protocol,
    cassetteVersion: row.cassette.version,
    sequence: row.sequence,
    sessionId: row.sessionId,
    request: {
      method: row.requestMethod,
      path: row.requestPath,
      ...(headerRecord(row.requestHeaders) === undefined ? {} : { headers: headerRecord(row.requestHeaders) }),
      body: row.requestBody,
    },
    response,
    usage: normalizeUsage(row.usage),
    timing: row.timing === null ? null : row.timing as unknown as EntryTiming,
    tags: row.tags,
  }
}

function enrichEntry(adapter: ProtocolAdapter, entry: ParsedEntry): ParsedEntry {
  const request = adapter.inspectRequest({
    path: entry.request.path,
    body: entry.request.body,
    ...(entry.request.headers === undefined ? {} : { headers: entry.request.headers }),
  })
  const response = adapter.parseResponse({
    streaming: entry.response.stream !== undefined,
    ...(entry.response.body === undefined ? {} : { body: entry.response.body }),
    ...(entry.response.stream === undefined ? {} : { stream: entry.response.stream }),
  })
  return {
    ...entry,
    sessionId: entry.sessionId ?? request.sessionId,
    usage: entry.usage ?? response.usage,
  }
}

function summary(row: CassetteSummarySource): CassetteSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    source: row.source,
    protocol: row.protocol,
    version: row.version,
    sha256: row.sha256,
    requestPath: row.requestPath,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    entryCount: row.entryCount,
    models: row.models,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function createCassetteService(db: Database) {
  let index: IndexedEntry[] = []
  let reloading: Promise<void> | null = null

  async function reload(): Promise<void> {
    if (reloading !== null) return reloading
    reloading = (async () => {
      const rows = await db.cassetteEntry.findMany({
        include: { cassette: { select: { name: true, protocol: true, version: true } } },
        orderBy: [{ cassetteId: 'asc' }, { sequence: 'asc' }],
      })
      index = rows.map((row) => indexEntry(toReplayEntry(row)))
    })()
    try {
      await reloading
    } finally {
      reloading = null
    }
  }

  async function list(): Promise<CassetteSummary[]> {
    const rows = await db.cassette.findMany({ orderBy: { updatedTime: 'desc' } })
    return rows.map(summary)
  }

  async function requireCassette(name: string) {
    const cassette = await db.cassette.findUnique({ where: { name } })
    if (cassette === null) throw new UserError('CASSETTE_NOT_FOUND', { name }, `Cassette「${name}」不存在`)
    return cassette
  }

  async function get(name: string) {
    return summary(await requireCassette(name))
  }

  async function requireById(id: string) {
    const cassette = await db.cassette.findUnique({ where: { id } })
    if (cassette === null) throw new UserError('CASSETTE_NOT_FOUND', { id }, 'Cassette 不存在')
    return cassette
  }

  async function getById(id: string) {
    return summary(await requireById(id))
  }

  async function listEntries(name: string, limit = 200, offset = 0) {
    const cassette = await requireCassette(name)
    const rows = await db.cassetteEntry.findMany({
      where: { cassetteId: cassette.id },
      orderBy: { sequence: 'asc' },
      skip: offset,
      take: Math.min(500, Math.max(1, limit)),
      select: {
        id: true,
        sequence: true,
        sessionId: true,
        requestMethod: true,
        requestPath: true,
        requestModel: true,
        responseStatus: true,
        responseStream: true,
        usage: true,
        tags: true,
      },
    })

    return {
      total: cassette.entryCount,
      list: rows.map((row) => ({
        id: row.id,
        sequence: row.sequence,
        sessionId: row.sessionId,
        requestMethod: row.requestMethod,
        requestPath: row.requestPath,
        requestModel: row.requestModel,
        responseStatus: row.responseStatus,
        streaming: row.responseStream !== null,
        outputUnits: normalizeUsage(row.usage)?.outputUnits ?? null,
        tags: row.tags,
      })),
    }
  }

  async function getEntry(entryId: string): Promise<ReplayEntry> {
    const row = await db.cassetteEntry.findUnique({
      where: { id: entryId },
      include: { cassette: { select: { name: true, protocol: true, version: true } } },
    })
    if (row === null) throw new UserError('CASSETTE_ENTRY_NOT_FOUND', { entryId })
    return toReplayEntry(row)
  }

  async function importCassette(body: CassetteImportBody): Promise<CassetteSummary> {
    const parsed = parseImportEntries(body.entries)
    const requestPath = parsed[0]?.request.path ?? null
    const requestBytes = parsed.reduce((largest, entry) => (
      Math.max(largest, Buffer.byteLength(
        typeof entry.request.body === 'string' ? entry.request.body : JSON.stringify(entry.request.body ?? null),
        'utf8',
      ))
    ), 0)
    const responseBytes = parsed.reduce((largest, entry) => {
      const stream = entry.response.stream
      const payload = Array.isArray(stream)
        ? stream.map((event) => formatSseEvents(event)).join('')
        : typeof entry.response.body === 'string'
          ? entry.response.body
          : JSON.stringify(entry.response.body ?? null)
      return Math.max(largest, Buffer.byteLength(payload, 'utf8'))
    }, 0)
    const existing = await db.cassette.findUnique({ where: { name: body.name } })
    if (existing !== null && body.replace !== true) {
      throw new UserError('CASSETTE_EXISTS', { name: body.name }, `Cassette「${body.name}」已存在；如需覆盖请传 replace=true`)
    }

    const protocol = resolveImportProtocol(
      body.protocol,
      parsed.map((entry) => entry.request.path),
    )
    const adapter = requireProtocolAdapter(protocol)
    const enriched = parsed.map((entry) => enrichEntry(adapter, entry))
    const models = [
      ...new Set(
        enriched
          .map((entry) => adapter.inspectRequest({
            path: entry.request.path,
            body: entry.request.body,
            ...(entry.request.headers === undefined ? {} : { headers: entry.request.headers }),
          }).model)
          .filter((model): model is string => model !== null),
      ),
    ]
    const version = body.version ?? DEFAULT_DATASET_VERSION
    const sha256 = body.sha256 ?? sha256Json({
      name: body.name,
      description: body.description ?? null,
      protocol,
      version,
      entries: parsed,
    })

    const cassette = await db.$transaction(async (tx) => {
      const data = {
        name: body.name,
        description: body.description ?? null,
        source: body.source ?? null,
        protocol,
        version,
        sha256,
        requestPath,
        requestBytes,
        responseBytes,
        entryCount: enriched.length,
        models,
      }
      const cassetteId = existing === null
        ? (await tx.cassette.create({ data })).id
        : (await tx.cassette.update({ where: { id: existing.id }, data })).id

      if (existing !== null) {
        await tx.cassetteEntry.deleteMany({ where: { cassetteId } })
      }
      await tx.cassetteEntry.createMany({
        data: enriched.map((entry: ParsedEntry, sequence) => ({
          ...(entry.id === undefined ? {} : { id: entry.id }),
          cassetteId,
          sequence,
          sessionId: entry.sessionId,
          requestMethod: entry.request.method,
          requestPath: entry.request.path,
          requestModel: adapter.inspectRequest({
            path: entry.request.path,
            body: entry.request.body,
            ...(entry.request.headers === undefined ? {} : { headers: entry.request.headers }),
          }).model,
          requestHeaders: (entry.request.headers ?? null) as Prisma.InputJsonValue,
          requestBody: entry.request.body as Prisma.InputJsonValue,
          responseStatus: entry.response.status,
          responseHeaders: (entry.response.headers ?? null) as Prisma.InputJsonValue,
          responseBody: (entry.response.body ?? null) as Prisma.InputJsonValue,
          responseStream: (entry.response.stream ?? null) as unknown as Prisma.InputJsonValue,
          usage: (entry.usage ?? null) as Prisma.InputJsonValue,
          timing: (entry.timing ?? null) as Prisma.InputJsonValue,
          tags: entry.tags,
        })),
      })
      return tx.cassette.findUniqueOrThrow({ where: { id: cassetteId } })
    })

    await reload()
    return summary(cassette)
  }

  async function remove(name: string): Promise<boolean> {
    const cassette = await db.cassette.findUnique({
      where: { name },
      include: { _count: { select: { tasks: true, monitors: true } } },
    })
    if (cassette === null) {
      throw new UserError('CASSETTE_NOT_FOUND', { name }, `Cassette「${name}」不存在`)
    }
    if (cassette._count.tasks + cassette._count.monitors > 0) {
      throw new UserError(
        'CASSETTE_IN_USE',
        { cassetteId: cassette.id, taskCount: cassette._count.tasks, monitorCount: cassette._count.monitors },
        `Cassette「${cassette.name}」仍被 ${cassette._count.tasks} 个测试任务和 ${cassette._count.monitors} 个实时监控引用`,
      )
    }
    await db.cassette.delete({ where: { id: cassette.id } })
    await reload()
    return true
  }

  function match(request: MatchRequest, options: CassetteMatchOptions): MatchResult | null {
    return findMatch(index, request, options)
  }

  function entriesOfCassetteId(cassetteId: string): ReplayEntry[] {
    return index
      .filter((candidate) => candidate.entry.cassetteId === cassetteId)
      .map((candidate) => candidate.entry)
  }

  return {
    reload,
    list,
    get,
    getById,
    requireById,
    listEntries,
    getEntry,
    importCassette,
    remove,
    match,
    entriesOfCassetteId,
    stats() {
      return {
        cassettes: new Set(index.map((candidate) => candidate.entry.cassetteId)).size,
        entries: index.length,
        sessions: new Set(index.map((candidate) => `${candidate.entry.cassetteId}:${candidate.entry.sessionId ?? ''}`)).size,
      }
    },
    async dispose() {},
  }
}

export const cassetteService = defineService({
  name: 'cassette',
  uses: [databaseStore] as const,
  create: (ctx) => createCassetteService(ctx.stores.database),
  async init(service) {
    await service.reload()
  },
})
