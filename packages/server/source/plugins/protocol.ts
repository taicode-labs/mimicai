import {
  createSystemMonotonicClock,
  type MonotonicClock,
} from '@modules/measurement'
import { replayService } from '@modules/replay/service'
import {
  buildEmptyTaskResponse,
  extractProtocolRequestControl,
  inferProtocolFromPath,
  listBuiltinProtocols,
  stripProtocolRequestControl,
} from '@root/protocols'
import { definePlugin, routerSchema } from '@taicode/common-server'

const clock = createSystemMonotonicClock()

async function waitUntil(deadlineMilliseconds: number, monotonicClock: MonotonicClock, signal?: AbortSignal): Promise<void> {
  for (;;) {
    if (signal?.aborted === true) return
    const remaining = deadlineMilliseconds - monotonicClock.now().monotonicMilliseconds
    if (remaining <= 0) return
    // 定时器允许略晚触发，但不允许提前。直接等完整剩余时间，避免在最后
    // 几十毫秒用 setImmediate 忙轮询；并发流较多时，那种写法会制造数十万
    // 次无意义回调并饿死定时器，导致整批响应停在最后阶段。
    await new Promise<void>((resolve) => {
      let settled = false
      let timer: NodeJS.Timeout | null = null
      const onAbort = () => {
        if (timer !== null) clearTimeout(timer)
        finish()
      }
      const finish = () => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      timer = setTimeout(finish, Math.max(1, Math.ceil(remaining)))
      if (signal?.aborted === true) {
        onAbort()
      } else {
        signal?.addEventListener('abort', onAbort, { once: true })
      }
    })
  }
}

function writeAsync(stream: NodeJS.WritableStream, chunk: string): Promise<boolean> {
  return new Promise((resolve) => {
    const accepted = stream.write(chunk)
    if (accepted) {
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
        const inferredProtocol = inferProtocolFromPath(path)
        const control = inferredProtocol === null
          ? null
          : extractProtocolRequestControl(inferredProtocol.id, {
              path,
              body,
              headers,
            })

        if (control?.requestKind === 'empty-task') {
          if (inferredProtocol === null) {
            reply.status(404).send({
              error: {
                code: 'UNSUPPORTED_PROTOCOL',
                message: `没有为路径「${path}」注册协议适配器`,
              },
            })
            return
          }
          const semanticRequest = stripProtocolRequestControl(inferredProtocol.id, {
            path,
            body,
            headers,
          })
          const emptyTaskProbe = buildEmptyTaskResponse(inferredProtocol.id, {
            path,
            body: semanticRequest.body,
            headers,
          })
          reply.status(emptyTaskProbe.status).headers(emptyTaskProbe.headers).send(emptyTaskProbe.body)
          return
        }

        const startedMilliseconds = clock.now().monotonicMilliseconds
        const result = await ctx.services.replay.begin({
          method: request.method,
          path,
          body,
          headers,
          query: request.query as Record<string, string | undefined>,
        })

        if (!result.succeeded) {
          reply.status(result.status).headers(result.headers).send(result.body)
          return
        }

        const plan = result.plan
        const planId = result.simulationPlanId

        if (plan.mode === 'json') {
          let completed = false
          try {
            const wait = plan.events[0]?.elapsedMilliseconds ?? 0
            if (wait > 0) await waitUntil(startedMilliseconds + wait, clock)
            reply.status(plan.status).headers(plan.headers).send(plan.body)
            completed = true
          } finally {
            if (planId !== null) {
              ctx.services.replay.completePlan({
                planId,
                succeeded: completed,
                ...(completed ? {} : { failureCode: 'PLAN_EXECUTION_FAILED' }),
              })
            }
          }
          return
        }

        reply.hijack()
        const raw = reply.raw
        raw.writeHead(plan.status, plan.headers)
        raw.flushHeaders()

        let aborted = false
        const streamAbort = new AbortController()
        const onClose = () => {
          if (!raw.writableEnded) {
            aborted = true
            streamAbort.abort()
          }
        }
        raw.on('close', onClose)

        let streamCompleted = false
        let streamFailureCode: string | undefined
        try {
          for (let index = 0; index < plan.events.length;) {
            const event = plan.events[index]
            if (event === undefined) break
            await waitUntil(startedMilliseconds + event.elapsedMilliseconds, clock, streamAbort.signal)
            if (aborted || raw.destroyed) {
              streamFailureCode = 'CLIENT_ABORTED'
              break
            }

            let frames = event.frame
            index += 1
            while (index < plan.events.length && plan.events[index]?.elapsedMilliseconds === event.elapsedMilliseconds) {
              frames += plan.events[index]?.frame ?? ''
              index += 1
            }

            const wrote = await writeAsync(raw, frames)
            if (!wrote) {
              streamFailureCode = 'STREAM_WRITE_FAILED'
              break
            }
          }
          if (!aborted && !raw.destroyed && streamFailureCode === undefined) {
            streamCompleted = true
          }
        } catch {
          streamFailureCode = 'PLAN_EXECUTION_FAILED'
        } finally {
          raw.off('close', onClose)
          if (!raw.destroyed) raw.end()
          if (planId !== null) {
            ctx.services.replay.completePlan({
              planId,
              succeeded: streamCompleted,
              ...(streamCompleted
                ? {}
                : { failureCode: streamFailureCode ?? 'PLAN_EXECUTION_FAILED' }),
            })
          }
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
