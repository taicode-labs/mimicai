import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { ExecutionStatusSchema } from './schema'
import { runnerService } from './service'

const ExecuteTaskParamsSchema = z.object({
  taskId: z.string().trim().min(1),
})

const ExecutionIdParamsSchema = z.object({
  executionId: z.string().trim().min(1),
})

export const runnerRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/execute/:taskId',
    operationId: 'executeTestTask',
    summary: '触发一次压测任务',
    description: '为指定任务创建一个新的手动测试运行；任务已有运行中的运行时拒绝创建。',
    tags: ['压测任务'],
    access: 'public',
    uses: [runnerService] as const,
    request: { params: ExecuteTaskParamsSchema },
    response: z.object({
      executionId: z.string().trim().min(1),
      status: ExecutionStatusSchema,
    }),
    async handler(request, ctx) {
      const execution = await ctx.services.runner.executeTask(request.params.taskId)
      return { executionId: execution.id, status: execution.status }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/execution/cancel/:executionId',
    operationId: 'cancelTestExecution',
    summary: '取消测试运行',
    description: '取消尚未结束的测试运行；已经结束的运行保持不变。',
    tags: ['测试报告'],
    access: 'public',
    uses: [runnerService] as const,
    request: { params: ExecutionIdParamsSchema },
    response: z.boolean(),
    async handler(request, ctx) {
      return ctx.services.runner.cancelExecution(request.params.executionId)
    },
  }),
] as const
