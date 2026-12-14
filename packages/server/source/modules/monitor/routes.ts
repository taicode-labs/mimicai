import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateMonitorBodySchema,
  MonitorDetailSchema,
  MonitorListItemSchema,
  MonitorViewSchema,
  UpdateMonitorBodySchema,
} from './schema'
import { monitorService } from './service'

const MonitorIdBodySchema = z.object({ monitorId: z.string().min(1) })

export const monitorRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/monitor/list',
    operationId: 'listMonitor',
    summary: '实时监控列表',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    response: z.object({ list: z.array(MonitorListItemSchema) }),
    async handler(_request, ctx) {
      return { list: await ctx.services.monitor.listMonitors() }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/get',
    operationId: 'getMonitor',
    summary: '实时监控详情',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: {
      body: MonitorIdBodySchema.extend({
        windowDays: z.number().int().min(1).max(365).optional(),
      }),
    },
    response: MonitorDetailSchema,
    handler(request, ctx) {
      return ctx.services.monitor.getMonitor(request.body.monitorId, request.body.windowDays)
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
    path: '/test/monitor/update',
    operationId: 'updateMonitor',
    summary: '更新实时监控',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { body: UpdateMonitorBodySchema },
    response: MonitorViewSchema,
    handler(request, ctx) {
      return ctx.services.monitor.updateMonitor(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/delete',
    operationId: 'deleteMonitor',
    summary: '删除实时监控',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { body: MonitorIdBodySchema },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.monitor.removeMonitor(request.body.monitorId) }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/monitor/sample',
    operationId: 'sampleMonitor',
    summary: '立即执行一次监控采样',
    tags: ['实时监控'],
    access: 'public',
    uses: [monitorService] as const,
    request: { body: MonitorIdBodySchema },
    response: z.object({ started: z.boolean() }),
    handler(request, ctx) {
      return ctx.services.monitor.sampleNow(request.body.monitorId)
    },
  }),
] as const
