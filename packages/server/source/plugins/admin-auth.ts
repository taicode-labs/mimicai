import { timingSafeEqual } from 'node:crypto'

import { runtimeConfig } from '@root/configs'
import { definePlugin } from '@taicode/common-server'

const PUBLIC_PREFIXES = ['/health', '/system/health', '/system/info', '/system/openapi', '/v1', '/v1beta']

export function isPublicRequestPath(url: string): boolean {
  const path = url.split('?')[0]
  return PUBLIC_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

function tokenMatches(actual: string, expected: string): boolean {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * 管理接口的可选 Bearer 保护。
 *
 * 没有登录体系，因此这里不接 account；部署在共享环境时设置 MIMICAI_ADMIN_TOKEN 即可。
 * `/v1/*` 与 `/v1beta/*` 是模拟上游数据面，永远不校验管理 token。
 */
export const adminAuthPlugin = definePlugin({
  name: 'adminAuth',
  uses: [runtimeConfig] as const,
  setup(app, ctx) {
    app.addHook('onRequest', async (request, reply) => {
      const token = ctx.configs.runtime.adminToken
      if (token === null || isPublicRequestPath(request.url)) return

      const authorization = request.headers.authorization
      const actual = typeof authorization === 'string' && authorization.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length).trim()
        : ''

      if (actual === '' || !tokenMatches(actual, token)) {
        return reply.status(401).send({
          status: 'INVALID_TOKEN',
          message: '管理接口需要 Authorization: Bearer <MIMICAI_ADMIN_TOKEN>',
          data: null,
        })
      }
    })
  },
})
