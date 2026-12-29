import { createListResultSchema, createQueryParamsSchema, createQueryResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  DatasetRevisionEntryDetailSchema,
  DatasetRevisionEntryPreviewSchema,
  DatasetRevisionImportBodySchema,
  DatasetRevisionStatsSchema,
  DatasetRevisionSummarySchema,
  ResponseSampleSummarySchema,
} from './schema'
import { datasetRevisionService } from './service'

const DatasetRevisionIdParamsSchema = z.object({
  datasetRevisionId: z.string().trim().min(1),
})

const DatasetRevisionEntriesQueryBodySchema = createQueryParamsSchema(
  z.object({}).strict(),
).strict()

const DatasetEntryParamsSchema = z.object({
  entryId: z.string().trim().min(1),
})

export const datasetRevisionRoutes = [
  defineRouter({
    method: 'POST',
    path: '/dataset/revision/list',
    operationId: 'listDatasetRevision',
    summary: '数据集版本列表',
    description: '返回每个数据集的最新不可变版本。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    response: createListResultSchema(DatasetRevisionSummarySchema),
    async handler(_request, ctx) {
      const list = await ctx.services.datasetRevision.list()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/response-sample/list',
    operationId: 'listDatasetResponseSample',
    summary: '响应样本列表',
    description: '返回可被测试规格引用的不可变响应样本。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    response: createListResultSchema(ResponseSampleSummarySchema),
    handler(_request, ctx) {
      const list = ctx.services.datasetRevision.listResponseSamples()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/revision/stats/get',
    operationId: 'getDatasetRevisionStats',
    summary: '数据集版本统计',
    description: '返回已保存的数据集、最新数据版本、条目和会话数量快照。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    response: DatasetRevisionStatsSchema,
    handler(_request, ctx) {
      return ctx.services.datasetRevision.stats()
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/revision/import',
    operationId: 'importDatasetRevision',
    summary: '导入数据集版本',
    description: '导入不可变的数据版本。数据集已存在时必须显式传 replace=true。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    request: { body: DatasetRevisionImportBodySchema },
    response: DatasetRevisionSummarySchema,
    handler(request, ctx) {
      return ctx.services.datasetRevision.importRevision(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/revision/get/:datasetRevisionId',
    operationId: 'getDatasetRevision',
    summary: '数据集版本详情',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    request: { params: DatasetRevisionIdParamsSchema },
    response: DatasetRevisionSummarySchema,
    handler(request, ctx) {
      return ctx.services.datasetRevision.getById(request.params.datasetRevisionId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/revision/entry/query/:datasetRevisionId',
    operationId: 'queryDatasetRevisionEntry',
    summary: '数据集版本条目分页查询',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    request: {
      params: DatasetRevisionIdParamsSchema,
      body: DatasetRevisionEntriesQueryBodySchema,
    },
    response: createQueryResultSchema(DatasetRevisionEntryPreviewSchema),
    handler(request, ctx) {
      const { index, size } = request.body.paging
      return ctx.services.datasetRevision.listEntries(
        request.params.datasetRevisionId,
        size,
        (index - 1) * size,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/revision/entry/get/:entryId',
    operationId: 'getDatasetRevisionEntry',
    summary: '数据集条目详情',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetRevisionService] as const,
    request: { params: DatasetEntryParamsSchema },
    response: DatasetRevisionEntryDetailSchema,
    handler(request, ctx) {
      return ctx.services.datasetRevision.getEntry(request.params.entryId)
    },
  }),
] as const
