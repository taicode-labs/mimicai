import { defineRouter, queryResultSchema } from '@taicode/common-server'
import { z } from 'zod'

import {
  QueryTestRunBodySchema,
  QueryTestRunRequestBodySchema,
  RunExportBodySchema,
  RunExportResponseSchema,
  TestRunDetailSchema,
  TestRunListItemSchema,
  TestRunRequestSummarySchema,
  TestRunRequestViewSchema,
} from './schema'
import { reportService } from './service'

const RunIdParamsSchema = z.object({
  runId: z.string().trim().min(1),
})

const ObservationIdParamsSchema = z.object({
  observationId: z.string().trim().min(1),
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
    path: '/test/run/request/query/:runId',
    operationId: 'queryTestRunRequest',
    summary: '测试请求证据分页查询',
    description: '按阶段、探测用途与链路、结果、损耗状态、并发与关键词筛选测试运行中的请求证据。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: {
      params: RunIdParamsSchema,
      body: QueryTestRunRequestBodySchema,
    },
    response: queryResultSchema(TestRunRequestSummarySchema),
    handler(request, ctx) {
      return ctx.services.report.queryRunRequests(
        request.params.runId,
        request.body,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/run/request/get/:observationId',
    operationId: 'getTestRunRequest',
    summary: '单条请求证据详情',
    description: '返回单条请求的完整观测、模拟基准、测算依据与附加详情。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { params: ObservationIdParamsSchema },
    response: TestRunRequestViewSchema,
    handler(request, ctx) {
      return ctx.services.report.getRunRequest(request.params.observationId)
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
