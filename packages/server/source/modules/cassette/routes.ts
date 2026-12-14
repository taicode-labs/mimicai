import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { CassetteEntryPreviewSchema, CassetteImportBodySchema, CassetteSummarySchema } from './schema'
import { cassetteService } from './service'

const CassetteListResponseSchema = z.object({
  list: z.array(CassetteSummarySchema),
  stats: z.object({
    cassettes: z.number().int(),
    entries: z.number().int(),
    sessions: z.number().int(),
  }),
})

const CassetteNameBodySchema = z.object({
  name: z.string().min(1),
})

const CassetteEntriesBodySchema = z.object({
  name: z.string().min(1),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
})

const CassetteEntriesResponseSchema = z.object({
  total: z.number().int(),
  list: z.array(CassetteEntryPreviewSchema),
})

const CassetteEntryResponseSchema = z.object({
  entry: z.record(z.string(), z.unknown()),
})

export const cassetteRoutes = [
  defineRouter({
    method: 'POST',
    path: '/cassette/list',
    operationId: 'listCassette',
    summary: 'Cassette 列表',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    response: CassetteListResponseSchema,
    async handler(_request, ctx) {
      const list = await ctx.services.cassette.list()
      return { list, stats: ctx.services.cassette.stats() }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/import',
    operationId: 'importCassette',
    summary: '导入 Cassette',
    description: '接受完整 entry 数组，也接受 request/response 原始事件数组（按 requestId 合并）。',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { body: CassetteImportBodySchema },
    response: CassetteSummarySchema,
    handler(request, ctx) {
      return ctx.services.cassette.importCassette(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/get',
    operationId: 'getCassette',
    summary: 'Cassette 详情',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { body: CassetteNameBodySchema },
    response: CassetteSummarySchema,
    handler(request, ctx) {
      return ctx.services.cassette.get(request.body.name)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/entry/list',
    operationId: 'listCassetteEntry',
    summary: 'Cassette 条目列表',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { body: CassetteEntriesBodySchema },
    response: CassetteEntriesResponseSchema,
    handler(request, ctx) {
      return ctx.services.cassette.listEntries(request.body.name, request.body.limit, request.body.offset)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/entry/get',
    operationId: 'getCassetteEntry',
    summary: 'Cassette 条目详情',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { body: z.object({ entryId: z.string().min(1) }) },
    response: CassetteEntryResponseSchema,
    async handler(request, ctx) {
      return { entry: await ctx.services.cassette.getEntry(request.body.entryId) as unknown as Record<string, unknown> }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/delete',
    operationId: 'deleteCassette',
    summary: '删除 Cassette',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { body: CassetteNameBodySchema },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.cassette.remove(request.body.name) }
    },
  }),
] as const
