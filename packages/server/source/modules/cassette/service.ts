import { UserError } from '@errors'
import { DEFAULT_DATASET_VERSION, sha256Json } from '@helpers/dataset'
import type { IndexedEntry, MatchOptions, MatchRequest, MatchResult } from '@helpers/matcher'
import { requestModel } from '@helpers/matcher'
import { findMatch,indexEntry } from '@helpers/matcher'
import { formatSseEvents } from '@helpers/sse'
import type { EntryTiming, RecordedResponse, ReplayEntry, SseEvent, Usage } from '@helpers/types'
import type { Prisma } from '@prisma/generated/client'
import { getProtocolAdapter, inferProtocolFromPaths } from '@root/protocols'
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

function toReplayEntry(row: {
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
}): ReplayEntry {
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
    usage: row.usage === null ? null : row.usage as unknown as Usage,
    timing: row.timing === null ? null : row.timing as unknown as EntryTiming,
    tags: row.tags,
  }
}

function summary(row: {
  id: string
  name: string
  description: string | null
  source: string | null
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
}): CassetteSummary {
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
        outputTokens: (row.usage as { outputTokens?: number } | null)?.outputTokens ?? null,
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

    const models = [...new Set(parsed.map((entry) => requestModel(entry.request.body)).filter((model): model is string => model !== null))]
    const protocol = resolveImportProtocol(
      body.protocol,
      parsed.map((entry) => entry.request.path),
    )
    const version = body.version ?? DEFAULT_DATASET_VERSION
    const sha256 = body.sha256 ?? sha256Json({
      name: body.name,
      description: body.description ?? null,
      protocol,
      version,
      entries: parsed,
    })

    const cassette = await db.$transaction(async (tx) => {
      if (existing !== null) await tx.cassette.delete({ where: { id: existing.id } })
      return tx.cassette.create({
        data: {
          name: body.name,
          description: body.description ?? null,
          source: body.source ?? null,
          protocol,
          version,
          sha256,
          requestPath,
          requestBytes,
          responseBytes,
          entryCount: parsed.length,
          models,
          entries: {
            create: parsed.map((entry: ParsedEntry, sequence) => ({
              ...(entry.id === undefined ? {} : { id: entry.id }),
              sequence,
              sessionId: entry.sessionId,
              requestMethod: entry.request.method,
              requestPath: entry.request.path,
              requestModel: requestModel(entry.request.body),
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
          },
        },
      })
    })

    await reload()
    return summary(cassette)
  }

  async function remove(name: string): Promise<boolean> {
    const cassette = await requireCassette(name)
    await db.cassette.delete({ where: { id: cassette.id } })
    await reload()
    return true
  }

  function match(request: MatchRequest, options: Omit<MatchOptions, 'threshold' | 'onMiss'> & { threshold: number; onMiss: 'error' | 'nearest' }): MatchResult | null {
    return findMatch(index, request, options)
  }

  function entriesOfCassette(name: string): ReplayEntry[] {
    return index
      .filter((candidate) => candidate.entry.cassetteName === name)
      .map((candidate) => candidate.entry)
  }

  return {
    reload,
    list,
    get,
    listEntries,
    getEntry,
    importCassette,
    remove,
    match,
    entriesOfCassette,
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
