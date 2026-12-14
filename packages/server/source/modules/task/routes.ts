import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateTestTaskBodySchema,
  TestTaskViewSchema,
  UpdateTestTaskBodySchema,
} from './schema'
import { taskService } from './service'

const TaskIdBodySchema = z.object({ taskId: z.string().min(1) })

export const taskRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/list',
    operationId: 'listTestTask',
    summary: '压测任务列表',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    response: z.object({ list: z.array(TestTaskViewSchema) }),
    async handler(_request, ctx) {
      return { list: await ctx.services.task.listTasks() }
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
    path: '/test/task/update',
    operationId: 'updateTestTask',
    summary: '更新压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    request: { body: UpdateTestTaskBodySchema },
    response: TestTaskViewSchema,
    handler(request, ctx) {
      return ctx.services.task.updateTask(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/delete',
    operationId: 'deleteTestTask',
    summary: '删除压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [taskService] as const,
    request: { body: TaskIdBodySchema },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.task.removeTask(request.body.taskId) }
    },
  }),
] as const
