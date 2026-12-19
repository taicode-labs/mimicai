import { defineRouter } from '@taicode/common-server'

import { PublicConfigViewSchema } from './schema'
import { configService } from './service'

export const configRoutes = [
  defineRouter({
    method: 'POST',
    path: '/config/get',
    operationId: 'getConfig',
    summary: '公开运行配置',
    description: '返回控制台可用的公开运行配置；未配置公开地址时返回空字符串。',
    tags: ['系统配置'],
    access: 'public',
    uses: [configService] as const,
    response: PublicConfigViewSchema,
    handler(_request, ctx) {
      return ctx.services.config.getPublic()
    },
  }),
] as const
