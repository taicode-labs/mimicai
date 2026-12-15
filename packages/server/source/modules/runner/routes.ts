import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { RunStatusSchema } from './schema'
import { runnerService } from './service'

const RunTaskParamsSchema = z.object({
  taskId: z.string().trim().min(1),
})

const RunIdParamsSchema = z.object({
  runId: z.string().trim().min(1),
})

export const runnerRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/run/:taskId',
    operationId: 'runTestTask',
    summary: '触发一次压测任务',
    description: '为指定任务创建一个新的手动测试运行；任务已有运行中的运行时拒绝创建。',
    tags: ['压测任务'],
    access: 'public',
    uses: [runnerService] as const,
    request: { params: RunTaskParamsSchema },
    response: z.object({
      runId: z.string().trim().min(1),
      status: RunStatusSchema,
    }),
    async handler(request, ctx) {
      const run = await ctx.services.runner.runNow(request.params.taskId)
      return { runId: run.id, status: run.status }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/cancel/:runId',
    operationId: 'cancelTestRun',
    summary: '取消测试运行',
    description: '取消尚未结束的测试运行；已经结束的运行保持不变。',
    tags: ['测试报告'],
    access: 'public',
    uses: [runnerService] as const,
    request: { params: RunIdParamsSchema },
    response: z.boolean(),
    async handler(request, ctx) {
      return ctx.services.runner.cancelRun(request.params.runId)
    },
  }),
] as const
