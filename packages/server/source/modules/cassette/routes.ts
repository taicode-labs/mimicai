import { defineRouter, listResultSchema, queryParamsSchema, queryResultSchema } from '@taicode/common-server'
import { z } from 'zod'

import {
  CassetteEntryDetailSchema,
  CassetteEntryPreviewSchema,
  CassetteImportBodySchema,
  CassetteStatsSchema,
  CassetteSummarySchema,
} from './schema'
import { cassetteService } from './service'

const CassetteNameParamsSchema = z.object({
  cassetteName: z.string().trim().min(1),
})

const CassetteEntriesParamsSchema = z.object({
  cassetteName: z.string().trim().min(1),
})

const CassetteEntriesQueryBodySchema = queryParamsSchema(z.object({}).strict()).strict()

const CassetteEntryParamsSchema = z.object({
  entryId: z.string().trim().min(1),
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
    response: listResultSchema(CassetteSummarySchema),
    async handler(_request, ctx) {
      const list = await ctx.services.cassette.list()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/stats/get',
    operationId: 'getCassetteStats',
    summary: 'Cassette 统计',
    description: '返回已保存的 Cassette、条目和会话数量快照。',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    response: CassetteStatsSchema,
    handler(_request, ctx) {
      return ctx.services.cassette.stats()
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/import',
    operationId: 'importCassette',
    summary: '导入 Cassette',
    description: '导入完整 Cassette 聚合。目标名称已存在时必须显式传 replace=true；条目既可以是完整 entry，也可以是按 requestId 合并的 request/response 原始事件。',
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
    path: '/cassette/get/:cassetteName',
    operationId: 'getCassette',
    summary: 'Cassette 详情',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { params: CassetteNameParamsSchema },
    response: CassetteSummarySchema,
    handler(request, ctx) {
      return ctx.services.cassette.get(request.params.cassetteName)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/entry/query/:cassetteName',
    operationId: 'queryCassetteEntry',
    summary: 'Cassette 条目分页查询',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: {
      params: CassetteEntriesParamsSchema,
      body: CassetteEntriesQueryBodySchema,
    },
    response: queryResultSchema(CassetteEntryPreviewSchema),
    handler(request, ctx) {
      const { index, size } = request.body.paging
      return ctx.services.cassette.listEntries(
        request.params.cassetteName,
        size,
        (index - 1) * size,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/entry/get/:entryId',
    operationId: 'getCassetteEntry',
    summary: 'Cassette 条目详情',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { params: CassetteEntryParamsSchema },
    response: CassetteEntryDetailSchema,
    handler(request, ctx) {
      return ctx.services.cassette.getEntry(request.params.entryId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/cassette/delete/:cassetteName',
    operationId: 'deleteCassette',
    summary: '删除 Cassette',
    tags: ['录制素材'],
    access: 'public',
    uses: [cassetteService] as const,
    request: { params: CassetteNameParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.cassette.remove(request.params.cassetteName)
    },
  }),
] as const
