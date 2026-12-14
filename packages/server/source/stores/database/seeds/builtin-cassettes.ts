import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { resolveDataDirectory } from '@helpers/data-directory'
import { sha256Buffer } from '@helpers/dataset'
import { requestModel } from '@helpers/matcher'
import { formatSseEvents } from '@helpers/sse'
import { parseImportEntries } from '@modules/cassette/schema'
import type { Prisma } from '@prisma/generated/client'
import type { RuntimeEnv } from '@root/configs/runtime'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

const BUILTIN_CASSETTE_ID = 'openai-chat-tiny'

/**
 * 自测任务依赖的极小 cassette。
 *
 * 数据来自官方仓库的 `openai-chat-tiny`，避免把请求与响应内容复制进服务源码。
 */
export const builtInCassettesSeed = defineStoreSeed<Database, RuntimeEnv>({
  name: 'builtin-cassettes',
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
    const catalogEntry = index.datasets?.find((item) => item.id === BUILTIN_CASSETTE_ID)
    if (catalogEntry === undefined) {
      throw new Error(`内置数据索引缺少 ${BUILTIN_CASSETTE_ID}`)
    }

    const bytes = await readFile(join(dataDir, catalogEntry.file))
    const checksum = sha256Buffer(bytes)
    if (checksum !== catalogEntry.sha256.toLowerCase()) {
      throw new Error(`内置数据 ${BUILTIN_CASSETTE_ID} 校验失败`)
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
      throw new Error(`内置数据 ${BUILTIN_CASSETTE_ID} 的元数据与索引不一致`)
    }

    const parsed = parseImportEntries(file.entries)
    const models = [...new Set(parsed
      .map((entry) => requestModel(entry.request.body))
      .filter((model): model is string => model !== null))]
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
      const existing = await tx.cassette.findUnique({ where: { name: catalogEntry.name } })
      const data = {
        name: catalogEntry.name,
        description,
        source: 'builtin',
        protocol: catalogEntry.protocol,
        version: catalogEntry.version,
        sha256: checksum,
        requestPath: parsed[0]?.request.path ?? null,
        requestBytes,
        responseBytes,
        entryCount: parsed.length,
        models,
      }

      let cassetteId: string
      if (existing === null) {
        const cassette = await tx.cassette.create({ data })
        cassetteId = cassette.id
      } else {
        const cassette = await tx.cassette.update({
          where: { id: existing.id },
          data,
        })
        cassetteId = cassette.id
        await tx.cassetteEntry.deleteMany({ where: { cassetteId } })
      }

      await tx.cassetteEntry.createMany({
        data: parsed.map((entry, sequence) => ({
          cassetteId,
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
      })
    })
  },
})
