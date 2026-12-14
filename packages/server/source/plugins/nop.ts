import { definePlugin, routerSchema } from '@taicode/common-server'

/**
 * 基础延迟测量接口。
 *
 * `/nop` 不做任何业务处理、不写库、不排队，只用于测量目标网关到 MimicAI 的
 * 固定转发开销。压测任务在正式发压前先打若干次 nop，报告里把这段基线从
 * 「实测 TTFT - 设定 TTFT」中扣除，得到更接近网关自身的增量。
 */
export const nopPlugin = definePlugin({
  name: 'nop',
  setup(app) {
    const methods = ['GET', 'POST'] as const
    const nopSchema = routerSchema({
      operationId: 'nopProbe',
      summary: '空状态延迟探测',
      description: '空请求基线路由，用于测量网关到 MimicAI 的固定转发开销。',
      tags: ['延迟探测'],
      roles: [],
    })
    const pingSchema = routerSchema({
      operationId: 'nopPing',
      summary: '空状态延迟探测（JSON）',
      description: '返回极简 JSON，便于只能消费 JSON 响应的网关做基线探测。',
      tags: ['延迟探测'],
      roles: [],
    })

    for (const method of methods) {
      app.route({
        method,
        url: '/nop',
        schema: nopSchema,
        config: { accessControls: ['NoLoginRequired', 'IgnorePermission'] },
        handler(_request, reply) {
          reply.header('x-mimicai-nop', '1')
          reply.status(204).send()
        },
      })

      app.route({
        method,
        url: '/v1/nop',
        schema: nopSchema,
        config: { accessControls: ['NoLoginRequired', 'IgnorePermission'] },
        handler(_request, reply) {
          reply.header('x-mimicai-nop', '1')
          reply.status(204).send()
        },
      })

      app.route({
        method,
        url: '/nop/ping',
        schema: pingSchema,
        config: { accessControls: ['NoLoginRequired', 'IgnorePermission'] },
        handler(_request, reply) {
          reply.header('x-mimicai-nop', '1')
          reply.send({ status: 'SUCCESS', message: 'pong', data: { nop: true } })
        },
      })
    }
  },
})
