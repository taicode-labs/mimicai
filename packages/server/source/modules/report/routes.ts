import { defineRouter, queryResultSchema } from '@taicode/common-server'
import { z } from 'zod'

import {
  QueryTestRunBodySchema,
  RunExportBodySchema,
  RunExportResponseSchema,
  TestRunDetailSchema,
  TestRunListItemSchema,
} from './schema'
import { reportService } from './service'

const RunIdParamsSchema = z.object({
  runId: z.string().trim().min(1),
})

export const reportRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/run/query',
    operationId: 'queryTestRun',
    summary: '压测运行分页查询',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { body: QueryTestRunBodySchema },
    response: queryResultSchema(TestRunListItemSchema),
    async handler(request, ctx) {
      return ctx.services.report.listRuns(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/get/:runId',
    operationId: 'getTestRun',
    summary: '测试报告详情',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { params: RunIdParamsSchema },
    response: TestRunDetailSchema,
    handler(request, ctx) {
      return ctx.services.report.getRun(request.params.runId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/export/:runId',
    operationId: 'exportTestRun',
    summary: '导出测试报告',
    description: '将指定测试运行导出为 Markdown 摘要或 CSV 原始数据；不修改运行记录。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: {
      params: RunIdParamsSchema,
      body: RunExportBodySchema,
    },
    response: RunExportResponseSchema,
    handler(request, ctx) {
      return ctx.services.report.exportRun({
        ...request.body,
        runId: request.params.runId,
      })
    },
  }),
] as const
