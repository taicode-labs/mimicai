import { replayService } from '@modules/replay/service'
import {
  buildBaselineResponse,
  inferProtocolFromPath,
  isBaselineProbe,
  listBuiltinProtocols,
} from '@root/protocols'
import { definePlugin, routerSchema } from '@taicode/common-server'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function writeAsync(stream: NodeJS.WritableStream, chunk: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ok = stream.write(chunk)
    if (ok) {
      resolve(true)
      return
    }
    const onDrain = () => {
      stream.off('error', onError)
      resolve(true)
    }
    const onError = () => {
      stream.off('drain', onDrain)
      resolve(false)
    }
    stream.once('drain', onDrain)
    stream.once('error', onError)
  })
}

/**
 * OpenAI / Anthropic / Gemini 等协议数据面。
 *
 * 与 account 的协议例外一致：这些路径由外部协议固定，不进入 OpenAPI 与权限目录；
 * 使用 `NoLoginRequired` 关闭登录，管理 token 由 adminAuthPlugin 单独处理。
 */
export const protocolPlugin = definePlugin({
  name: 'protocol',
  uses: [replayService] as const,
  setup(app, ctx) {
    const protocolSchema = routerSchema({
      operationId: 'replayProtocol',
      summary: 'AI 协议回放数据面',
      description: 'OpenAI / Anthropic / Responses 等协议回放入口，不进入权限目录。',
      tags: ['协议回放'],
      roles: [],
    })
    const statusSchema = routerSchema({
      operationId: 'replayProtocolStatus',
      summary: '回放数据面状态',
      description: '返回数据面支持的协议路径。',
      tags: ['协议回放'],
      roles: [],
    })

    for (const url of ['/v1/*', '/v1beta/*'] as const) {
      app.route({
        method: ['POST', 'GET'],
        url,
        bodyLimit: 32 * 1024 * 1024,
        schema: protocolSchema,
        config: { accessControls: ['NoLoginRequired', 'IgnorePermission'] },
        async handler(request, reply) {
        const body = request.body ?? {}
        const path = request.url.split('?')[0]
        const headers = request.headers as Record<string, string | string[] | undefined>

        if (isBaselineProbe(headers)) {
          const baseline = buildBaselineResponse(inferProtocolFromPath(path)?.id ?? null, {
            path,
            body,
            headers,
          })
          reply.status(baseline.status).headers(baseline.headers).send(baseline.body)
          return
        }

        const startedAt = Date.now()
        const result = await ctx.services.replay.begin({
          method: request.method,
          path,
          body,
          headers,
          query: request.query as Record<string, string | undefined>,
          clientIp: request.ip,
          userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null,
        })

        if (!result.ok) {
          ctx.services.replay.fail(result)
          reply.status(result.status).headers(result.headers).send(result.body)
          return
        }

        const plan = result.plan

        if (plan.mode === 'json') {
          const wait = plan.events[0]?.atMs ?? 0
          if (wait > 0) await sleep(wait)
          const totalMs = Date.now() - startedAt
          reply.status(plan.status).headers(plan.headers).send(plan.body)
          ctx.services.replay.complete(result, {
            latencyMs: totalMs,
            totalMs,
            httpStatus: plan.status,
          })
          return
        }

        reply.hijack()
        const raw = reply.raw
        raw.writeHead(plan.status, plan.headers)
        raw.flushHeaders()

        let firstAt: number | null = null
        let aborted = false
        const onClose = () => {
          if (!raw.writableEnded) aborted = true
        }
        request.raw.on('close', onClose)

        try {
          for (const event of plan.events) {
            const target = startedAt + event.atMs
            const wait = target - Date.now()
            if (wait > 0) await sleep(wait)
            if (aborted || raw.destroyed) break
            const ok = await writeAsync(raw, event.frame)
            if (!ok) break
            if (firstAt === null) firstAt = Date.now()
          }
        } finally {
          request.raw.off('close', onClose)
          if (!raw.destroyed) raw.end()
        }

        const totalMs = Date.now() - startedAt
        const latencyMs = firstAt === null ? null : firstAt - startedAt
        if (aborted) {
          ctx.services.replay.fail({
            ...result,
            ok: false,
            status: 499,
            headers: {},
            body: '',
            code: 'CLIENT_ABORT',
            message: '客户端提前断开',
            cassetteName: result.entry.cassetteName,
          }, 499, 'CLIENT_ABORT')
          return
        }

        ctx.services.replay.complete(result, {
          latencyMs,
          totalMs,
          httpStatus: plan.status,
        })
        },
      })
    }

    const protocolPaths = listBuiltinProtocols().flatMap((protocol) => protocol.requestPaths)
    for (const url of ['/v1', '/v1beta'] as const) {
      app.get(url, {
        config: { accessControls: ['NoLoginRequired', 'IgnorePermission'] },
        schema: statusSchema,
      }, async (_request, reply) => {
        reply.send({
          status: 'SUCCESS',
          message: 'mimicai upstream ready',
          data: {
            paths: protocolPaths,
            protocols: listBuiltinProtocols().map((protocol) => ({
              id: protocol.id,
              title: protocol.title,
              requestPaths: protocol.requestPaths,
            })),
          },
        })
      })
    }
  },
})
