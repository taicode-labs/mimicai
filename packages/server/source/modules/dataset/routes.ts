import { DatasetRevisionSummarySchema } from '@modules/dataset-revision/schema'
import { createListResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  DatasetInstallBodySchema,
  DatasetRefreshResponseSchema,
  DatasetUploadBodySchema,
  DatasetViewSchema,
  OfficialDatasetSourceSchema,
} from './schema'
import { datasetService } from './service'

const DatasetInstallParamsSchema = z.object({
  datasetId: z.string().trim().min(1),
})

const DatasetNameParamsSchema = z.object({
  datasetName: z.string().trim().min(1),
})

export const datasetRoutes = [
  defineRouter({
    method: 'POST',
    path: '/dataset/list',
    operationId: 'listDataset',
    summary: '测试数据列表',
    description: '合并仓库内置索引与官方远端索引，返回带本地安装状态的测试数据列表。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    response: createListResultSchema(DatasetViewSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.dataset.list()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/source/get',
    operationId: 'getDatasetSource',
    summary: '官方数据集源状态',
    description: '返回官方数据集仓库的配置地址、最近刷新时间和最近一次错误。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    response: OfficialDatasetSourceSchema,
    handler(_request, ctx) {
      return ctx.services.dataset.source()
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/refresh',
    operationId: 'refreshDataset',
    summary: '刷新官方数据集索引',
    description: '重新拉取官方 index.json 并更新可用数据集列表。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    response: DatasetRefreshResponseSchema,
    handler(_request, ctx) {
      return ctx.services.dataset.refresh()
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/install/:datasetId',
    operationId: 'installDataset',
    summary: '安装内置或官方数据集',
    description: '按目录中的稳定 datasetId 幂等安装内置或官方数据集，覆盖已安装版本时必须显式传 replace=true。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: {
      params: DatasetInstallParamsSchema,
      body: DatasetInstallBodySchema,
    },
    response: DatasetRevisionSummarySchema,
    async handler(request, ctx) {
      return ctx.services.dataset.install(request.params.datasetId, request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/upload',
    operationId: 'uploadDataset',
    summary: '上传自定义数据集',
    description: '上传完整自定义数据集；名称已存在时必须显式传 replace=true。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: { body: DatasetUploadBodySchema },
    response: DatasetRevisionSummarySchema,
    async handler(request, ctx) {
      return ctx.services.dataset.upload(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/delete/:datasetName',
    operationId: 'deleteDataset',
    summary: '删除已安装数据集',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: { params: DatasetNameParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.dataset.remove(request.params.datasetName)
    },
  }),
] as const
