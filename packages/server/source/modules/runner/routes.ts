import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { RunIdBodySchema, RunTaskBodySchema } from './schema'
import { runnerService } from './service'

export const runnerRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/run',
    operationId: 'runTestTask',
    summary: '立即执行压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [runnerService] as const,
    request: { body: RunTaskBodySchema },
    response: z.object({ runId: z.string(), status: z.string() }),
    async handler(request, ctx) {
      const run = await ctx.services.runner.runNow(request.body.taskId)
      return { runId: run.id, status: run.status }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/cancel',
    operationId: 'cancelTestRun',
    summary: '取消测试运行',
    tags: ['测试报告'],
    access: 'public',
    uses: [runnerService] as const,
    request: { body: RunIdBodySchema },
    response: z.object({ cancelled: z.boolean() }),
    async handler(request, ctx) {
      return { cancelled: await ctx.services.runner.cancelRun(request.body.runId) }
    },
  }),
] as const
