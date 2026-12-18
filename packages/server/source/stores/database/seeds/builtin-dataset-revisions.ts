import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SystemError } from '@errors'
import { resolveDataDirectory } from '@helpers/data-directory'
import { sha256Buffer } from '@helpers/dataset'
import { summarizeDatasetLoadShape } from '@helpers/load-shape'
import { formatSseEvents } from '@helpers/sse'
import { parseImportEntries } from '@modules/dataset-revision/schema'
import type { Prisma } from '@prisma/generated/client'
import type { RuntimeEnv } from '@root/configs/runtime'
import { requireProtocolAdapter } from '@root/protocols'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

export const BUILTIN_SELF_TEST_DATASET_NAME = 'openai-chat-completions-agent-cache'

/**
 * 自测任务依赖的真实 Agent 会话数据集。
 *
 * 使用真实 Agent 会话数据，避免把请求与响应内容复制进服务源码，同时给内置任务提供
 * 足够长的响应生成阶段。
 */
export const builtInDatasetRevisionsSeed = defineStoreSeed<Database, RuntimeEnv>({
  name: 'builtin-dataset-revisions',
  environments: ALL_SEED_ENVIRONMENTS,
  async load(db, ctx) {
    const dataDir = await resolveDataDirectory(ctx.env.MIMICAI_DATA_DIR?.trim() || 'data')
    const indexText = await readFile(join(dataDir, 'index.json'), 'utf8')
    const index = JSON.parse(indexText) as {
      datasets?: Array<{
        id: string
        name: string
        title?: string
        description?: string
        protocol: string
        version: string
        file: string
        sha256: string
      }>
    }
    const catalogEntry = index.datasets?.find((item) => item.id === BUILTIN_SELF_TEST_DATASET_NAME)
    if (catalogEntry === undefined) {
      throw new SystemError(
        'UNKNOWN_ERROR',
        { module: 'seed', operation: 'builtinDatasetRevisions' },
        `内置数据索引缺少 ${BUILTIN_SELF_TEST_DATASET_NAME}`,
      )
    }

    const bytes = await readFile(join(dataDir, catalogEntry.file))
    const checksum = sha256Buffer(bytes)
    if (checksum !== catalogEntry.sha256.toLowerCase()) {
      throw new SystemError(
        'UNKNOWN_ERROR',
        { module: 'seed', operation: 'builtinDatasetRevisions' },
        `内置数据 ${BUILTIN_SELF_TEST_DATASET_NAME} 校验失败`,
      )
    }

    const file = JSON.parse(bytes.toString('utf8')) as {
      name: string
      description?: string
      protocol: string
      version: string
      entries: unknown[]
    }
    if (
      file.name !== catalogEntry.name
      || file.protocol !== catalogEntry.protocol
      || file.version !== catalogEntry.version
    ) {
      throw new SystemError(
        'UNKNOWN_ERROR',
        { module: 'seed', operation: 'builtinDatasetRevisions' },
        `内置数据 ${BUILTIN_SELF_TEST_DATASET_NAME} 的元数据与索引不一致`,
      )
    }

    const parsed = parseImportEntries(file.entries)
    const adapter = requireProtocolAdapter(file.protocol)
    const enriched = parsed.map((entry) => {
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
        requestModel: request.model,
      }
    })
    const models = [...new Set(
      enriched
        .map((entry) => entry.requestModel)
        .filter((model): model is string => model !== null),
    )]
    const loadShape = summarizeDatasetLoadShape(enriched, adapter)
    const requestBytes = parsed.reduce((largest, entry) => Math.max(
      largest,
      Buffer.byteLength(
        typeof entry.request.body === 'string'
          ? entry.request.body
          : JSON.stringify(entry.request.body ?? null),
        'utf8',
      ),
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

    const description = file.description ?? catalogEntry.description ?? catalogEntry.title ?? null
    await db.$transaction(async (tx) => {
      const existing = await tx.dataset.findUnique({
        where: { name: catalogEntry.name },
        include: { revisions: { orderBy: { revisionNumber: 'desc' } } },
      })
      if (existing?.revisions.some((revision) => revision.sha256 === checksum)) return
      if (existing?.revisions.some((revision) => revision.version === catalogEntry.version)) {
        throw new SystemError(
          'UNKNOWN_ERROR',
          { module: 'seed', operation: 'builtinDatasetRevisions' },
          `内置数据 ${BUILTIN_SELF_TEST_DATASET_NAME} 的内容已变化，但版本未递增`,
        )
      }

      const dataset = existing ?? await tx.dataset.create({ data: { name: catalogEntry.name } })
      const revision = await tx.datasetRevision.create({
        data: {
          datasetId: dataset.id,
          revisionNumber: (existing?.revisions[0]?.revisionNumber ?? 0) + 1,
          description,
          source: 'builtin',
          protocol: catalogEntry.protocol,
          version: catalogEntry.version,
          sha256: checksum,
          requestPath: parsed[0]?.request.path ?? null,
          requestBytes,
          responseBytes,
          entryCount: enriched.length,
          models,
          loadShape,
        },
      })
      const entries = enriched.map((entry, sequence) => ({
        id: randomUUID(),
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
          requestModel: entry.requestModel,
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
    })
  },
})
