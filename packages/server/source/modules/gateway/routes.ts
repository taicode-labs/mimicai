import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateGatewayBodySchema,
  GatewayConnectionTestBodySchema,
  GatewayConnectionTestViewSchema,
  GatewayViewSchema,
  UpdateGatewayBodySchema,
} from './schema'
import { gatewayService } from './service'

export const gatewayRoutes = [
  defineRouter({
    method: 'POST',
    path: '/gateway/list',
    operationId: 'listGateway',
    summary: '目标网关列表',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    response: z.object({ list: z.array(GatewayViewSchema) }),
    async handler(_request, ctx) {
      return { list: await ctx.services.gateway.list() }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/gateway/create',
    operationId: 'createGateway',
    summary: '创建目标网关',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { body: CreateGatewayBodySchema },
    response: GatewayViewSchema,
    handler(request, ctx) {
      return ctx.services.gateway.create(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/gateway/update',
    operationId: 'updateGateway',
    summary: '更新目标网关',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { body: UpdateGatewayBodySchema },
    response: GatewayViewSchema,
    handler(request, ctx) {
      return ctx.services.gateway.update(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/gateway/delete',
    operationId: 'deleteGateway',
    summary: '删除目标网关',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { body: z.object({ gatewayId: z.string().min(1) }) },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.gateway.remove(request.body.gatewayId) }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/gateway/test',
    operationId: 'testGateway',
    summary: '测试目标网关与 MimicAI 连接',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { body: GatewayConnectionTestBodySchema },
    response: GatewayConnectionTestViewSchema,
    handler(request, ctx) {
      return ctx.services.gateway.testConnection(request.body)
    },
  }),
] as const
