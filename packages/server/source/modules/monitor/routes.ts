import { createListResultSchema, createQueryResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateMonitorBodySchema,
  MonitorDetailSchema,
  MonitorExportBodySchema,
  MonitorExportResponseSchema,
  MonitorListItemSchema,
  MonitorSampleSummarySchema,
  MonitorSampleViewSchema,
  MonitorViewSchema,
  QueryMonitorSampleBodySchema,
  UpdateMonitorBodySchema,
} from './schema'
import { monitorService } from './service'

const MonitorIdParamsSchema = z.object({
  monitorId: z.string().trim().min(1),
})

const MonitorGetQuerySchema = z.object({
  windowDays: z.coerce.number().int().min(1).max(365).optional(),
}).strict()

const MonitorSampleIdParamsSchema = z.object({
  observationId: z.string().trim().min(1),
})

export const monitorRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/monitor/config/list',
    operationId: 'listMonitorConfig',
    summary: '实时监控配置列表',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    response: createListResultSchema(MonitorViewSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.monitor.listMonitorConfigurations()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/analysis/list',
    operationId: 'listMonitorAnalysis',
    summary: '实时监控分析列表',
    description: '按每个监控配置的统计窗口批量返回摘要、覆盖率和趋势。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    response: createListResultSchema(MonitorListItemSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.monitor.listMonitors()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/overview/list',
    operationId: 'listMonitorOverview',
    summary: '实时监控概览',
    description: '批量返回每个监控最近 7 天的摘要与趋势。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    response: createListResultSchema(MonitorListItemSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.monitor.listMonitorOverview()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/get/:monitorId',
    operationId: 'getMonitor',
    summary: '实时监控详情',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: {
      params: MonitorIdParamsSchema,
      query: MonitorGetQuerySchema,
    },
    response: MonitorDetailSchema,
    handler(request, ctx) {
      return ctx.services.monitor.getMonitor(request.params.monitorId, request.query.windowDays)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/sample/query/:monitorId',
    operationId: 'queryMonitorSample',
    summary: '实时监控样本分页查询',
    description: '按阶段、探测用途与链路、结果、损耗状态与关键词筛选监控窗口内的样本和探测证据。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: {
      params: MonitorIdParamsSchema,
      query: MonitorGetQuerySchema,
      body: QueryMonitorSampleBodySchema,
    },
    response: createQueryResultSchema(MonitorSampleSummarySchema),
    handler(request, ctx) {
      return ctx.services.monitor.queryMonitorSamples(
        request.params.monitorId,
        request.query.windowDays,
        request.body,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/export/:monitorId',
    operationId: 'exportMonitor',
    summary: '导出实时监控报告',
    description: '将指定监控窗口导出为 Markdown 摘要或 CSV 原始样本；不修改监控记录。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: {
      params: MonitorIdParamsSchema,
      query: MonitorGetQuerySchema,
      body: MonitorExportBodySchema,
    },
    response: MonitorExportResponseSchema,
    handler(request, ctx) {
      return ctx.services.monitor.exportMonitor(
        request.params.monitorId,
        request.query.windowDays,
        request.body.format,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/sample/get/:observationId',
    operationId: 'getMonitorSample',
    summary: '单条实时监控样本详情',
    description: '返回单条监控样本或探测的完整观测、模拟基准、测算依据与附加详情。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { params: MonitorSampleIdParamsSchema },
    response: MonitorSampleViewSchema,
    handler(request, ctx) {
      return ctx.services.monitor.getMonitorSample(request.params.observationId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/create',
    operationId: 'createMonitor',
    summary: '创建实时监控',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { body: CreateMonitorBodySchema },
    response: MonitorViewSchema,
    handler(request, ctx) {
      return ctx.services.monitor.createMonitor(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/update/:monitorId',
    operationId: 'updateMonitor',
    summary: '更新实时监控',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: {
      params: MonitorIdParamsSchema,
      body: UpdateMonitorBodySchema,
    },
    response: MonitorViewSchema,
    handler(request, ctx) {
      return ctx.services.monitor.updateMonitor({
        ...request.body,
        monitorId: request.params.monitorId,
      })
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/delete/:monitorId',
    operationId: 'deleteMonitor',
    summary: '删除实时监控',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { params: MonitorIdParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.monitor.removeMonitor(request.params.monitorId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/sample/:monitorId',
    operationId: 'sampleMonitor',
    summary: '立即执行一次监控采样',
    description: '立即为该监控安排一次正式采样，并返回任务是否已成功启动。',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { params: MonitorIdParamsSchema },
    response: z.object({ started: z.boolean() }),
    handler(request, ctx) {
      return ctx.services.monitor.sampleNow(request.params.monitorId)
    },
  }),
] as const
