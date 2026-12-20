import { randomUUID } from 'node:crypto'

import { UserError } from '@errors'
import { DEFAULT_DATASET_VERSION, sha256Json } from '@modules/dataset/format'
import {
  DatasetLoadShapeSchema,
  summarizeDatasetLoadShape,
} from '@modules/dataset-revision/load-shape'
import type { IndexedEntry, MatchOptions, MatchRequest, MatchResult } from '@modules/dataset-revision/matcher'
import { findMatch, indexEntry } from '@modules/dataset-revision/matcher'
import type { Prisma } from '@prisma/generated/client'
import {
  getProtocolAdapter,
  inferProtocolFromPaths,
  type ProtocolAdapter,
  requireProtocolAdapter,
} from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { formatSseEvents } from '@shared/sse'
import type { RecordedResponse, RecordedTiming, ReplayEntry, SseEvent } from '@shared/types'
import { normalizeUsage } from '@shared/usage'
import { defineService } from '@taicode/common-server'

import type {
  DatasetRevisionImportBody,
  DatasetRevisionSummary,
  ParsedEntry,
  ResponseSampleSummary,
} from './schema'
import { parseImportEntries } from './schema'

export interface ResponseSample {
  readonly id: string
  readonly entryId: string
  readonly datasetRevisionId: string
  readonly datasetName: string
  readonly datasetVersion: string
  readonly protocol: string
  readonly sequence: number
  readonly requestPath: string
  readonly response: RecordedResponse
  readonly usage: ReturnType<typeof normalizeUsage>
  readonly timing: RecordedTiming | null
}

export type DatasetRevisionService = ReturnType<typeof createDatasetRevisionService>
export type DatasetRevisionMatchOptions = Omit<
  MatchOptions,
  'threshold' | 'onMiss'
> & {
  threshold: number
  onMiss: 'error' | 'nearest'
}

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
  response: {
    id: string
    statusCode: number
    headers: Prisma.JsonValue | null
    body: Prisma.JsonValue | null
    stream: Prisma.JsonValue | null
    usage: Prisma.JsonValue | null
    timing: Prisma.JsonValue | null
  } | null
  tags: string[]
  revision: {
    protocol: string
    version: string
    dataset: { name: string }
  }
}

interface DatasetRevisionSource {
  id: string
  datasetId: string
  revisionNumber: number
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
  loadShape: Prisma.JsonValue | null
  createdTime: Date
  dataset: { name: string }
}

function toReplayEntry(row: ReplayEntrySource): ReplayEntry {
  const storedResponse = row.response
  const stream = Array.isArray(storedResponse?.stream)
    ? storedResponse.stream as unknown as SseEvent[]
    : undefined
  const responseHeaders = headerRecord(storedResponse?.headers ?? null)
  const responseBody = storedResponse?.body ?? null
  const response: RecordedResponse = {
    status: storedResponse?.statusCode ?? 200,
    ...(responseHeaders === undefined ? {} : { headers: responseHeaders }),
    ...(responseBody === null ? {} : { body: responseBody }),
    ...(stream === undefined ? {} : { stream }),
  }

  return {
    id: row.id,
    datasetRevisionId: row.revisionId,
    datasetName: row.revision.dataset.name,
    protocol: row.revision.protocol,
    datasetVersion: row.revision.version,
    sequence: row.sequence,
    sessionId: row.sessionId,
    request: {
      method: row.requestMethod,
      path: row.requestPath,
      ...(headerRecord(row.requestHeaders) === undefined
        ? {}
        : { headers: headerRecord(row.requestHeaders) }),
      body: row.requestBody,
    },
    response,
    usage: normalizeUsage(storedResponse?.usage ?? null),
    timing: storedResponse?.timing === null || storedResponse?.timing === undefined
      ? null
      : storedResponse.timing as unknown as RecordedTiming,
    tags: row.tags,
  }
}

function responseBytesOf(response: RecordedResponse): number {
  if (response.stream !== undefined) {
    return Buffer.byteLength(
      response.stream.map((event) => formatSseEvents(event)).join(''),
      'utf8',
    )
  }
  const body = typeof response.body === 'string'
    ? response.body
    : JSON.stringify(response.body ?? null)
  return Buffer.byteLength(body, 'utf8')
}

function toResponseSample(row: ReplayEntrySource): ResponseSample | null {
  if (row.response === null) return null
  const entry = toReplayEntry(row)
  return {
    id: row.response.id,
    entryId: row.id,
    datasetRevisionId: row.revisionId,
    datasetName: row.revision.dataset.name,
    datasetVersion: row.revision.version,
    protocol: row.revision.protocol,
    sequence: row.sequence,
    requestPath: row.requestPath,
    response: entry.response,
    usage: entry.usage,
    timing: entry.timing,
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

function summary(row: DatasetRevisionSource): DatasetRevisionSummary {
  const parsedLoadShape = row.loadShape === null
    ? null
    : DatasetLoadShapeSchema.safeParse(row.loadShape)
  return {
    id: row.id,
    datasetId: row.datasetId,
    datasetName: row.dataset.name,
    revisionNumber: row.revisionNumber,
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
    loadShape: parsedLoadShape?.success === true ? parsedLoadShape.data : null,
    createdTime: row.createdTime.toISOString(),
  }
}

const revisionInclude = {
  dataset: { select: { name: true } },
} as const

export function createDatasetRevisionService(db: Database) {
  let index: IndexedEntry[] = []
  let responseSamples = new Map<string, ResponseSample>()
  let latestRevisionByName = new Map<string, string>()
  let latestRevisionIds = new Set<string>()
  let reloading: Promise<void> | null = null

  async function reload(): Promise<void> {
    if (reloading !== null) return reloading
    reloading = (async () => {
      const [rows, datasets] = await Promise.all([
        db.datasetEntry.findMany({
          include: {
            response: true,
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
      responseSamples = new Map(
        rows.flatMap((row) => {
          const sample = toResponseSample(row)
          return sample === null ? [] : [[sample.id, sample] as const]
        }),
      )
      latestRevisionByName = new Map(
        datasets.flatMap((dataset) => {
          const latest = dataset.revisions[0]
          return latest === undefined ? [] : [[dataset.name, latest.id] as const]
        }),
      )
      latestRevisionIds = new Set(latestRevisionByName.values())
    })()
    try {
      await reloading
    } finally {
      reloading = null
    }
  }

  async function list(): Promise<DatasetRevisionSummary[]> {
    const rows = await db.dataset.findMany({
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          take: 1,
          include: revisionInclude,
        },
      },
      orderBy: { updatedTime: 'desc' },
    })
    return rows.flatMap((row) => (
      row.revisions[0] === undefined ? [] : [summary(row.revisions[0])]
    ))
  }

  async function requireRevisionById(id: string) {
    const revision = await db.datasetRevision.findUnique({
      where: { id },
      include: revisionInclude,
    })
    if (revision === null) {
      throw new UserError('DATASET_REVISION_NOT_FOUND', { datasetRevisionId: id })
    }
    return revision
  }

  async function requireRevisionByName(name: string) {
    const dataset = await db.dataset.findUnique({
      where: { name },
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          take: 1,
          include: revisionInclude,
        },
      },
    })
    const revision = dataset?.revisions[0]
    if (revision === undefined) {
      throw new UserError(
        'DATASET_REVISION_NOT_FOUND',
        { name },
        `测试数据「${name}」不存在`,
      )
    }
    return revision
  }

  async function getById(id: string): Promise<DatasetRevisionSummary> {
    return summary(await requireRevisionById(id))
  }

  async function getByName(name: string): Promise<DatasetRevisionSummary> {
    return summary(await requireRevisionByName(name))
  }

  async function listEntries(datasetRevisionId: string, limit = 200, offset = 0) {
    const revision = await requireRevisionById(datasetRevisionId)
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
        response: {
          select: {
            statusCode: true,
            stream: true,
            usage: true,
          },
        },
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
        responseStatus: row.response?.statusCode ?? 200,
        streaming: row.response?.stream != null,
        outputUnits: normalizeUsage(row.response?.usage ?? null)?.outputUnits ?? null,
        tags: row.tags,
      })),
    }
  }

  async function getEntry(entryId: string): Promise<ReplayEntry> {
    const row = await db.datasetEntry.findUnique({
      where: { id: entryId },
      include: {
        response: true,
        revision: {
          select: {
            protocol: true,
            version: true,
            dataset: { select: { name: true } },
          },
        },
      },
    })
    if (row === null) {
      throw new UserError('DATASET_ENTRY_NOT_FOUND', { entryId })
    }
    return toReplayEntry(row)
  }

  async function importRevision(
    body: DatasetRevisionImportBody,
  ): Promise<DatasetRevisionSummary> {
    const parsed = parseImportEntries(body.entries)
    const requestPath = parsed[0]?.request.path ?? null
    const requestBytes = parsed.reduce((largest, entry) => (
      Math.max(largest, Buffer.byteLength(
        typeof entry.request.body === 'string'
          ? entry.request.body
          : JSON.stringify(entry.request.body ?? null),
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
    const loadShape = summarizeDatasetLoadShape(enriched, adapter)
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
      name: body.datasetName,
      description: body.description ?? null,
      protocol,
      version,
      entries: parsed,
    }).toLowerCase()

    const existing = await db.dataset.findUnique({
      where: { name: body.datasetName },
      include: {
        revisions: {
          orderBy: { revisionNumber: 'desc' },
          include: revisionInclude,
        },
      },
    })
    const identical = existing?.revisions.find((revision) => revision.sha256 === sha256)
    if (identical !== undefined) return summary(identical)
    if (existing !== null && body.replace !== true) {
      throw new UserError(
        'DATASET_REVISION_NAME_EXISTS',
        { name: body.datasetName },
        `测试数据「${body.datasetName}」已存在；如需发布新版本请传 replace=true`,
      )
    }
    if (existing?.revisions.some((revision) => revision.version === version)) {
      throw new UserError(
        'DATASET_REVISION_CONFLICT',
        { datasetName: body.datasetName, version, sha256 },
        `测试数据「${body.datasetName}」的版本 ${version} 已发布且内容不同，请递增版本号`,
      )
    }

    const revision = await db.$transaction(async (tx) => {
      const dataset = existing === null
        ? await tx.dataset.create({ data: { name: body.datasetName } })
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
          loadShape,
        },
        include: revisionInclude,
      })
      const entries = enriched.map((entry: ParsedEntry, sequence) => ({
        id: entry.id ?? randomUUID(),
        entry,
        sequence,
      }))
      await tx.datasetEntry.createMany({
        data: entries.map(({ id, entry, sequence }) => ({
          id,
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
          tags: entry.tags,
        })),
      })
      await tx.datasetResponse.createMany({
        data: entries.map(({ id, entry }) => ({
          entryId: id,
          statusCode: entry.response.status,
          headers: (entry.response.headers ?? null) as Prisma.InputJsonValue,
          body: (entry.response.body ?? null) as Prisma.InputJsonValue,
          stream: (entry.response.stream ?? null) as unknown as Prisma.InputJsonValue,
          usage: (entry.usage ?? null) as Prisma.InputJsonValue,
          timing: (entry.timing ?? null) as Prisma.InputJsonValue,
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

  async function removeDataset(datasetName: string): Promise<boolean> {
    const dataset = await db.dataset.findUnique({
      where: { name: datasetName },
      select: { id: true, name: true },
    })
    if (dataset === null) {
      throw new UserError(
        'DATASET_REVISION_NOT_FOUND',
        { name: datasetName },
        `测试数据「${datasetName}」不存在`,
      )
    }
    const specifications = await db.experimentSpecification.findMany({
      where: {
        OR: [
          { requestDatasetRevision: { datasetId: dataset.id } },
          { responseSample: { entry: { revision: { datasetId: dataset.id } } } },
        ],
      },
      select: {
        id: true,
        tasks: { select: { id: true } },
        monitors: { select: { id: true } },
      },
    })
    const taskIds = new Set<string>()
    const monitorIds = new Set<string>()
    const specificationIds = new Set<string>()
    for (const specification of specifications) {
      specificationIds.add(specification.id)
      for (const task of specification.tasks) taskIds.add(task.id)
      for (const monitor of specification.monitors) monitorIds.add(monitor.id)
    }
    const taskCount = taskIds.size
    const monitorCount = monitorIds.size
    const experimentSpecificationCount = specificationIds.size
    if (experimentSpecificationCount > 0) {
      throw new UserError(
        'DATASET_REVISION_IN_USE',
        {
          datasetId: dataset.id,
          taskCount,
          monitorCount,
          experimentSpecificationCount,
        },
        `测试数据「${dataset.name}」仍被 ${taskCount} 个测试任务、${monitorCount} 个实时监控和 ${experimentSpecificationCount} 个实验规格（含历史版本）引用`,
      )
    }
    await db.dataset.delete({ where: { id: dataset.id } })
    await reload()
    return true
  }

  function match(request: MatchRequest, options: DatasetRevisionMatchOptions): MatchResult | null {
    if (options.datasetRevisionId !== undefined) {
      return findMatch(index, request, options)
    }
    if (options.datasetName !== undefined) {
      return findMatch(index, request, {
        ...options,
        datasetRevisionId: latestRevisionByName.get(options.datasetName) ?? '__missing__',
      })
    }
    if (options.entryId !== undefined) {
      return findMatch(index, request, options)
    }
    return findMatch(
      index.filter((candidate) => latestRevisionIds.has(candidate.entry.datasetRevisionId)),
      request,
      options,
    )
  }

  function entriesOfDatasetRevisionId(datasetRevisionId: string): ReplayEntry[] {
    return index
      .filter((candidate) => candidate.entry.datasetRevisionId === datasetRevisionId)
      .map((candidate) => candidate.entry)
  }

  function getResponseSample(responseSampleId: string): ResponseSample | null {
    return responseSamples.get(responseSampleId) ?? null
  }

  function listResponseSamples(): ResponseSampleSummary[] {
    return [...responseSamples.values()]
      .sort((left, right) => (
        left.datasetName.localeCompare(right.datasetName)
        || right.datasetVersion.localeCompare(left.datasetVersion)
        || left.sequence - right.sequence
      ))
      .map((sample) => ({
        id: sample.id,
        datasetRevisionId: sample.datasetRevisionId,
        datasetName: sample.datasetName,
        datasetVersion: sample.datasetVersion,
        protocol: sample.protocol,
        sequence: sample.sequence,
        requestPath: sample.requestPath,
        responseStatus: sample.response.status,
        streaming: sample.response.stream !== undefined,
        responseBytes: responseBytesOf(sample.response),
        outputUnits: sample.usage?.outputUnits ?? null,
      }))
  }

  return {
    reload,
    list,
    getById,
    getByName,
    requireById: requireRevisionById,
    listEntries,
    getEntry,
    importRevision,
    removeDataset,
    match,
    entriesOfDatasetRevisionId,
    getResponseSample,
    listResponseSamples,
    stats() {
      const latestIndex = index.filter(
        (candidate) => latestRevisionIds.has(candidate.entry.datasetRevisionId),
      )
      return {
        datasets: latestRevisionByName.size,
        revisions: latestRevisionIds.size,
        entries: latestIndex.length,
        sessions: new Set(
          latestIndex.map(
            (candidate) => `${candidate.entry.datasetRevisionId}:${candidate.entry.sessionId ?? ''}`,
          ),
        ).size,
      }
    },
    async dispose() {},
  }
}

export const datasetRevisionService = defineService({
  name: 'datasetRevision',
  uses: [databaseStore] as const,
  create: (ctx) => createDatasetRevisionService(ctx.stores.database),
  async init(service) {
    await service.reload()
  },
})
