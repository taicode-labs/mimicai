import { createListResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateGatewayBodySchema,
  GatewayConnectionTestBodySchema,
  GatewayConnectionTestViewSchema,
  GatewayMimicaiTestBodySchema,
  GatewayProbeResultSchema,
  GatewayViewSchema,
  UpdateGatewayBodySchema,
} from './schema'
import { gatewayService } from './service'

const GatewayIdParamsSchema = z.object({
  gatewayId: z.string().trim().min(1),
})

export const gatewayRoutes = [
  defineRouter({
    method: 'POST',
    path: '/gateway/list',
    operationId: 'listGateway',
    summary: '目标网关列表',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    response: createListResultSchema(GatewayViewSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.gateway.list()
      return { total: list.length, list }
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
    path: '/gateway/update/:gatewayId',
    operationId: 'updateGateway',
    summary: '更新目标网关',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: {
      params: GatewayIdParamsSchema,
      body: UpdateGatewayBodySchema,
    },
    response: GatewayViewSchema,
    handler(request, ctx) {
      return ctx.services.gateway.update({
        ...request.body,
        gatewayId: request.params.gatewayId,
      })
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/gateway/delete/:gatewayId',
    operationId: 'deleteGateway',
    summary: '删除目标网关',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { params: GatewayIdParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.gateway.remove(request.params.gatewayId)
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

  defineRouter({
    method: 'POST',
    path: '/gateway/test-mimicai',
    operationId: 'testMimicaiGateway',
    summary: '测试 MimicAI 上游地址',
    tags: ['网关管理'],
    access: 'public',
    uses: [gatewayService] as const,
    request: { body: GatewayMimicaiTestBodySchema },
    response: GatewayProbeResultSchema,
    handler(request, ctx) {
      return ctx.services.gateway.testMimicaiAddress(request.body)
    },
  }),
] as const
