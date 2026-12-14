import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  DatasetInstallBodySchema,
  DatasetRefreshResponseSchema,
  DatasetUploadBodySchema,
  DatasetViewSchema,
} from './schema'
import { datasetService } from './service'

export const datasetRoutes = [
  defineRouter({
    method: 'POST',
    path: '/dataset/list',
    operationId: 'listDataset',
    summary: '测试数据列表',
    description: '合并仓库内置 catalog 与官方远端 catalog，并标记本地是否已安装。',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    response: z.object({
      list: z.array(DatasetViewSchema),
      officialConfigured: z.boolean(),
      remoteError: z.string().nullable(),
      remoteFetchedAt: z.string().nullable(),
    }),
    async handler(_request, ctx) {
      const result = await ctx.services.dataset.list()
      return {
        list: result.datasets,
        officialConfigured: result.officialConfigured,
        remoteError: result.remoteError,
        remoteFetchedAt: result.remoteFetchedAt,
      }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/refresh',
    operationId: 'refreshDataset',
    summary: '从官方仓库刷新 catalog',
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
    path: '/dataset/install',
    operationId: 'installDataset',
    summary: '安装内置或官方数据集',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: { body: DatasetInstallBodySchema },
    response: z.record(z.string(), z.unknown()),
    async handler(request, ctx) {
      return await ctx.services.dataset.install(request.body) as unknown as Record<string, unknown>
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/upload',
    operationId: 'uploadDataset',
    summary: '上传自定义 cassette',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: { body: DatasetUploadBodySchema },
    response: z.record(z.string(), z.unknown()),
    async handler(request, ctx) {
      return await ctx.services.dataset.upload(request.body) as unknown as Record<string, unknown>
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/dataset/delete',
    operationId: 'deleteDataset',
    summary: '删除已安装数据集',
    tags: ['测试数据'],
    access: 'public',
    uses: [datasetService] as const,
    request: { body: z.object({ name: z.string().min(1) }) },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.dataset.remove(request.body.name) }
    },
  }),
] as const
