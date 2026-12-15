import { RunStatusSchema } from '@modules/runner/schema'
import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  RunExportBodySchema,
  RunExportResponseSchema,
  TestRunDetailSchema,
  TestRunViewSchema,
} from './schema'
import { reportService } from './service'

const RunIdBodySchema = z.object({ runId: z.string().min(1) })

export const reportRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/run/list',
    operationId: 'listTestRun',
    summary: '压测运行列表',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: {
      body: z.object({
        limit: z.number().int().min(1).max(200).optional(),
        taskId: z.string().optional(),
        gatewayId: z.string().optional(),
        status: RunStatusSchema.optional(),
      }),
    },
    response: z.object({ list: z.array(TestRunViewSchema) }),
    async handler(request, ctx) {
      return { list: await ctx.services.report.listRuns(request.body) }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/get',
    operationId: 'getTestRun',
    summary: '测试报告详情',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { body: RunIdBodySchema },
    response: TestRunDetailSchema,
    handler(request, ctx) {
      return ctx.services.report.getRun(request.body.runId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/export',
    operationId: 'exportTestRun',
    summary: '导出测试报告',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { body: RunExportBodySchema },
    response: RunExportResponseSchema,
    handler(request, ctx) {
      return ctx.services.report.exportRun(request.body)
    },
  }),
] as const
