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
  revisionId: string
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
  revision: {
    protocol: string
    version: string
    dataset: { name: string }
  }
}

interface DatasetRevisionSource {
  id: string
  description: string | null
  source: 'builtin' | 'official' | 'upload'
  protocol: string
  version: string
  sha256: string
  requestPath: string | null
  requestBytes: number
  responseBytes: number
  entryCount: number
  models: string[]
  createdTime: Date
  dataset: {
    name: string
    createdTime: Date
  }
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
    cassetteId: row.revisionId,
    cassetteName: row.revision.dataset.name,
    protocol: row.revision.protocol,
    cassetteVersion: row.revision.version,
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

function summary(row: DatasetRevisionSource): CassetteSummary {
  return {
    id: row.id,
    name: row.dataset.name,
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
    createdTime: row.dataset.createdTime.toISOString(),
    updatedTime: row.createdTime.toISOString(),
  }
}

export function createCassetteService(db: Database) {
  let index: IndexedEntry[] = []
  let latestRevisionByName = new Map<string, string>()
  let reloading: Promise<void> | null = null

  async function reload(): Promise<void> {
    if (reloading !== null) return reloading
    reloading = (async () => {
      const [rows, datasets] = await Promise.all([
        db.datasetEntry.findMany({
          include: {
            revision: {
              select: {
                protocol: true,
                version: true,
                dataset: { select: { name: true } },
              },
            },
          },
          orderBy: [{ revisionId: 'asc' }, { sequence: 'asc' }],
        }),
        db.dataset.findMany({
          select: {
            name: true,
            revisions: {
              orderBy: { revisionNumber: 'desc' },
              take: 1,
              select: { id: true },
            },
          },
        }),
      ])
      index = rows.map((row) => indexEntry(toReplayEntry(row)))
      latestRevisionByName = new Map(
        datasets.flatMap((dataset) => {
          const latest = dataset.revisions[0]
          return latest === undefined ? [] : [[dataset.name, latest.id] as const]
        }),
      )
    })()
    try {
      await reloading
    } finally {
      reloading = null
    }
  }

  async function list(): Promise<CassetteSummary[]> {
    const rows = await db.dataset.findMany({
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          take: 1,
          include: { dataset: { select: { name: true, createdTime: true } } },
        },
      },
      orderBy: { updatedTime: 'desc' },
    })
    return rows.flatMap((row) => row.revisions[0] === undefined ? [] : [summary(row.revisions[0])])
  }

  async function requireRevisionByName(name: string) {
    const dataset = await db.dataset.findUnique({
      where: { name },
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          take: 1,
          include: { dataset: { select: { name: true, createdTime: true } } },
        },
      },
    })
    const revision = dataset?.revisions[0]
    if (revision === undefined) {
      throw new UserError('CASSETTE_NOT_FOUND', { name }, `测试数据集「${name}」不存在`)
    }
    return revision
  }

  async function get(name: string) {
    return summary(await requireRevisionByName(name))
  }

  async function requireRevisionById(id: string) {
    const revision = await db.datasetRevision.findUnique({
      where: { id },
      include: { dataset: { select: { name: true, createdTime: true } } },
    })
    if (revision === null) throw new UserError('CASSETTE_NOT_FOUND', { id }, '测试数据集版本不存在')
    return revision
  }

  async function getById(id: string) {
    return summary(await requireRevisionById(id))
  }

  async function listEntries(name: string, limit = 200, offset = 0) {
    const revision = await requireRevisionByName(name)
    const rows = await db.datasetEntry.findMany({
      where: { revisionId: revision.id },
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
      total: revision.entryCount,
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
    const row = await db.datasetEntry.findUnique({
      where: { id: entryId },
      include: {
        revision: {
          select: {
            protocol: true,
            version: true,
            dataset: { select: { name: true } },
          },
        },
      },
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
    }).toLowerCase()

    const existing = await db.dataset.findUnique({
      where: { name: body.name },
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          include: { dataset: { select: { name: true, createdTime: true } } },
        },
      },
    })
    const identical = existing?.revisions.find((revision) => revision.sha256 === sha256)
    if (identical !== undefined) return summary(identical)
    if (existing !== null && body.replace !== true) {
      throw new UserError(
        'CASSETTE_EXISTS',
        { name: body.name },
        `测试数据集「${body.name}」已存在；如需发布新版本请传 replace=true`,
      )
    }
    if (existing?.revisions.some((revision) => revision.version === version)) {
      throw new UserError(
        'DATASET_REVISION_CONFLICT',
        { datasetName: body.name, version, sha256 },
        `测试数据集「${body.name}」的版本 ${version} 已发布且内容不同，请递增版本号`,
      )
    }

    const revision = await db.$transaction(async (tx) => {
      const dataset = existing === null
        ? await tx.dataset.create({ data: { name: body.name } })
        : existing
      const revision = await tx.datasetRevision.create({
        data: {
          datasetId: dataset.id,
          revisionNumber: (existing?.revisions[0]?.revisionNumber ?? 0) + 1,
          description: body.description ?? null,
          source: body.source ?? 'upload',
          protocol,
          version,
          sha256,
          requestPath,
          requestBytes,
          responseBytes,
          entryCount: enriched.length,
          models,
        },
        include: { dataset: { select: { name: true, createdTime: true } } },
      })
      await tx.datasetEntry.createMany({
        data: enriched.map((entry: ParsedEntry, sequence) => ({
          ...(entry.id === undefined ? {} : { id: entry.id }),
          revisionId: revision.id,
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
      if (existing !== null) {
        await tx.dataset.update({
          where: { id: dataset.id },
          data: { updatedTime: new Date() },
        })
      }
      return revision
    })

    await reload()
    return summary(revision)
  }

  async function remove(name: string): Promise<boolean> {
    const dataset = await db.dataset.findUnique({
      where: { name },
      include: {
        revisions: {
          select: {
            _count: { select: { experimentSpecs: true } },
            experimentSpecs: {
              where: {
                OR: [
                  { tasks: { some: {} } },
                  { monitors: { some: {} } },
                ],
              },
              select: {
                _count: { select: { tasks: true, monitors: true } },
              },
            },
          },
        },
      },
    })
    if (dataset === null) {
      throw new UserError('CASSETTE_NOT_FOUND', { name }, `测试数据集「${name}」不存在`)
    }
    const taskCount = dataset.revisions.reduce(
      (sum, revision) => sum + revision.experimentSpecs.reduce(
        (count, spec) => count + spec._count.tasks,
        0,
      ),
      0,
    )
    const monitorCount = dataset.revisions.reduce(
      (sum, revision) => sum + revision.experimentSpecs.reduce(
        (count, spec) => count + spec._count.monitors,
        0,
      ),
      0,
    )
    const specCount = dataset.revisions.reduce(
      (sum, revision) => sum + revision._count.experimentSpecs,
      0,
    )
    if (specCount > 0) {
      throw new UserError(
        'CASSETTE_IN_USE',
        { cassetteId: dataset.id, taskCount, monitorCount, specCount },
        `测试数据集「${dataset.name}」仍被 ${taskCount} 个测试任务、${monitorCount} 个实时监控和 ${specCount} 个实验规格（含历史版本）引用`,
      )
    }
    await db.dataset.delete({ where: { id: dataset.id } })
    await reload()
    return true
  }

  function match(request: MatchRequest, options: CassetteMatchOptions): MatchResult | null {
    if (options.datasetRevisionId !== undefined) {
      return findMatch(index, request, options)
    }
    if (options.cassetteName !== undefined) {
      return findMatch(index, request, {
        ...options,
        datasetRevisionId: latestRevisionByName.get(options.cassetteName) ?? '__missing__',
      })
    }
    if (options.entryId !== undefined) {
      return findMatch(index, request, options)
    }
    const latestRevisionIds = new Set(latestRevisionByName.values())
    return findMatch(
      index.filter((candidate) => latestRevisionIds.has(candidate.entry.cassetteId)),
      request,
      options,
    )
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
    requireById: requireRevisionById,
    listEntries,
    getEntry,
    importCassette,
    remove,
    match,
    entriesOfCassetteId,
    stats() {
      const latestRevisionIds = new Set(latestRevisionByName.values())
      const latestIndex = index.filter((candidate) => latestRevisionIds.has(candidate.entry.cassetteId))
      return {
        cassettes: latestRevisionByName.size,
        entries: latestIndex.length,
        sessions: new Set(
          latestIndex.map((candidate) => `${candidate.entry.cassetteId}:${candidate.entry.sessionId ?? ''}`),
        ).size,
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
