import { ProtocolDescriptorSchema } from '@root/protocols'
import { createListResultSchema, defineRouter } from '@taicode/common-server'

import { protocolService } from './service'

export const protocolRoutes = [
  defineRouter({
    method: 'POST',
    path: '/protocol/list',
    operationId: 'listProtocol',
    summary: '支持的协议列表',
    description: '返回代码注册表中已启用的 AI 协议、展示名称和请求路径。',
    tags: ['协议目录'],
    access: 'public',
    uses: [protocolService] as const,
    response: createListResultSchema(ProtocolDescriptorSchema),
    handler(_request, ctx) {
      const list = ctx.services.protocol.list()
      return { total: list.length, list }
    },
  }),
] as const
