import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  CreateTestTaskBodySchema,
  RunSampleSchema,
  TestRunViewSchema,
  TestTaskViewSchema,
  UpdateTestTaskBodySchema,
} from './schema'
import { testService } from './service'

const TaskIdBodySchema = z.object({ taskId: z.string().min(1) })
const RunIdBodySchema = z.object({ runId: z.string().min(1) })

const RunDetailSchema = TestRunViewSchema.extend({
  samples: z.array(RunSampleSchema),
})

export const testRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/task/list',
    operationId: 'listTestTask',
    summary: '压测任务列表',
    tags: ['压测任务'],
    access: 'public',
    uses: [testService] as const,
    response: z.object({ list: z.array(TestTaskViewSchema) }),
    async handler(_request, ctx) {
      return { list: await ctx.services.test.listTasks() }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/create',
    operationId: 'createTestTask',
    summary: '创建压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [testService] as const,
    request: { body: CreateTestTaskBodySchema },
    response: TestTaskViewSchema,
    handler(request, ctx) {
      return ctx.services.test.createTask(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/update',
    operationId: 'updateTestTask',
    summary: '更新压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [testService] as const,
    request: { body: UpdateTestTaskBodySchema },
    response: TestTaskViewSchema,
    handler(request, ctx) {
      return ctx.services.test.updateTask(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/delete',
    operationId: 'deleteTestTask',
    summary: '删除压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [testService] as const,
    request: { body: TaskIdBodySchema },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.test.removeTask(request.body.taskId) }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/task/run',
    operationId: 'runTestTask',
    summary: '立即执行压测任务',
    tags: ['压测任务'],
    access: 'public',
    uses: [testService] as const,
    request: { body: TaskIdBodySchema },
    response: z.object({ runId: z.string(), status: z.string() }),
    async handler(request, ctx) {
      const run = await ctx.services.test.runNow(request.body.taskId)
      return { runId: run.id, status: run.status }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/list',
    operationId: 'listTestRun',
    summary: '压测运行列表',
    tags: ['测试报告'],
    access: 'public',
    uses: [testService] as const,
    request: {
      body: z.object({
        limit: z.number().int().min(1).max(200).optional(),
        taskId: z.string().optional(),
        status: z.string().optional(),
      }),
    },
    response: z.object({ list: z.array(TestRunViewSchema) }),
    async handler(request, ctx) {
      return { list: await ctx.services.test.listRuns(request.body) }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/get',
    operationId: 'getTestRun',
    summary: '测试报告详情',
    tags: ['测试报告'],
    access: 'public',
    uses: [testService] as const,
    request: { body: RunIdBodySchema },
    response: RunDetailSchema,
    handler(request, ctx) {
      return ctx.services.test.getRun(request.body.runId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/cancel',
    operationId: 'cancelTestRun',
    summary: '取消压测运行',
    tags: ['测试报告'],
    access: 'public',
    uses: [testService] as const,
    request: { body: RunIdBodySchema },
    response: z.object({ cancelled: z.boolean() }),
    async handler(request, ctx) {
      return { cancelled: await ctx.services.test.cancelRun(request.body.runId) }
    },
  }),

] as const
