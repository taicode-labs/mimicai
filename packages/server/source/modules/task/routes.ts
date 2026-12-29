import { createListResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateTestTaskBodySchema,
  TestTaskViewSchema,
  UpdateTestTaskBodySchema,
} from './schema'
import { taskService } from './service'

const TaskIdParamsSchema = z.object({
  taskId: z.string().trim().min(1),
})

export const taskRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/list',
    operationId: 'listTestTask',
    summary: '压测任务列表',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    response: createListResultSchema(TestTaskViewSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.task.listTasks()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/create',
    operationId: 'createTestTask',
    summary: '创建压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    request: { body: CreateTestTaskBodySchema },
    response: TestTaskViewSchema,
    handler(request, ctx) {
      return ctx.services.task.createTask(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/update/:taskId',
    operationId: 'updateTestTask',
    summary: '更新压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    request: {
      params: TaskIdParamsSchema,
      body: UpdateTestTaskBodySchema,
    },
    response: TestTaskViewSchema,
    handler(request, ctx) {
      return ctx.services.task.updateTask({
        ...request.body,
        taskId: request.params.taskId,
      })
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/delete/:taskId',
    operationId: 'deleteTestTask',
    summary: '删除压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    request: { params: TaskIdParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.task.removeTask(request.params.taskId)
    },
  }),
] as const
