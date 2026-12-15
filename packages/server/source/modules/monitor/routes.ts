import { defineRouter, listResultSchema } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateMonitorBodySchema,
  MonitorDetailSchema,
  MonitorListItemSchema,
  MonitorViewSchema,
  UpdateMonitorBodySchema,
} from './schema'
import { monitorService } from './service'

const MonitorIdParamsSchema = z.object({
  monitorId: z.string().trim().min(1),
})

const MonitorGetQuerySchema = z.object({
  windowDays: z.coerce.number().int().min(1).max(365).optional(),
}).strict()

export const monitorRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/monitor/list',
    operationId: 'listMonitor',
    summary: '实时监控列表',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    response: listResultSchema(MonitorListItemSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.monitor.listMonitors()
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
