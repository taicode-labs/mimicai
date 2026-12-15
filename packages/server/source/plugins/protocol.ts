import { performance } from 'node:perf_hooks'

import { replayService } from '@modules/replay/service'
import {
  buildBaselineResponse,
  inferProtocolFromPath,
  isBaselineProbe,
  listBuiltinProtocols,
} from '@root/protocols'
import { definePlugin, routerSchema } from '@taicode/common-server'

async function waitUntil(deadline: number): Promise<void> {
  for (;;) {
    const remaining = deadline - performance.now()
    if (remaining <= 0) return
    await new Promise((resolve) => setTimeout(resolve, remaining))
  }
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
          const protocol = inferProtocolFromPath(path)
          if (protocol === null) {
            reply.status(404).send({
              error: {
                code: 'UNSUPPORTED_PROTOCOL',
                message: `没有为路径「${path}」注册协议适配器`,
              },
            })
            return
          }
          const baseline = buildBaselineResponse(protocol.id, {
            path,
            body,
            headers,
          })
          reply.status(baseline.status).headers(baseline.headers).send(baseline.body)
          return
        }

        const startedAt = performance.now()
        const result = await ctx.services.replay.begin({
          method: request.method,
          path,
          body,
          headers,
          query: request.query as Record<string, string | undefined>,
        })

        if (!result.ok) {
          reply.status(result.status).headers(result.headers).send(result.body)
          return
        }

        const plan = result.plan

        if (plan.mode === 'json') {
          const wait = plan.events[0]?.atMs ?? 0
          if (wait > 0) await waitUntil(startedAt + wait)
          reply.status(plan.status).headers(plan.headers).send(plan.body)
          return
        }

        reply.hijack()
        const raw = reply.raw
        raw.writeHead(plan.status, plan.headers)
        raw.flushHeaders()

        let aborted = false
        const onClose = () => {
          if (!raw.writableEnded) aborted = true
        }
        request.raw.on('close', onClose)

        try {
          for (let index = 0; index < plan.events.length;) {
            const event = plan.events[index]
            if (event === undefined) break
            await waitUntil(startedAt + event.atMs)
            if (aborted || raw.destroyed) break

            let frames = event.frame
            index += 1
            while (index < plan.events.length && plan.events[index]?.atMs === event.atMs) {
              frames += plan.events[index]?.frame ?? ''
              index += 1
            }

            const ok = await writeAsync(raw, frames)
            if (!ok) break
          }
        } finally {
          request.raw.off('close', onClose)
          if (!raw.destroyed) raw.end()
        }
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
