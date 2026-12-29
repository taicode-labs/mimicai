import { createQueryResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  QueryTestExecutionBodySchema,
  QueryTestExecutionRequestBodySchema,
  TestExecutionDetailSchema,
  TestExecutionExportBodySchema,
  TestExecutionExportResponseSchema,
  TestExecutionListItemSchema,
  TestExecutionRequestSummarySchema,
  TestExecutionRequestViewSchema,
} from './schema'
import { reportService } from './service'

const ExecutionIdParamsSchema = z.object({
  executionId: z.string().trim().min(1),
})

const ObservationIdParamsSchema = z.object({
  observationId: z.string().trim().min(1),
})

export const reportRoutes = [
  defineRouter({
    method: 'POST',
    path: '/test/execution/query',
    operationId: 'queryTestExecution',
    summary: '测试报告分页查询',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { body: QueryTestExecutionBodySchema },
    response: createQueryResultSchema(TestExecutionListItemSchema),
    async handler(request, ctx) {
      return ctx.services.report.listExecutions(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/execution/get/:executionId',
    operationId: 'getTestExecution',
    summary: '测试报告详情',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { params: ExecutionIdParamsSchema },
    response: TestExecutionDetailSchema,
    handler(request, ctx) {
      return ctx.services.report.getExecution(request.params.executionId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/execution/request/query/:executionId',
    operationId: 'queryTestExecutionRequest',
    summary: '测试请求证据分页查询',
    description: '按阶段、探测用途与链路、结果、损耗状态、并发与关键词筛选测试运行中的请求证据。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: {
      params: ExecutionIdParamsSchema,
      body: QueryTestExecutionRequestBodySchema,
    },
    response: createQueryResultSchema(TestExecutionRequestSummarySchema),
    handler(request, ctx) {
      return ctx.services.report.queryExecutionRequests(
        request.params.executionId,
        request.body,
      )
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/execution/request/get/:observationId',
    operationId: 'getTestExecutionRequest',
    summary: '单条请求证据详情',
    description: '返回单条请求的完整观测、模拟基准、测算依据与附加详情。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: { params: ObservationIdParamsSchema },
    response: TestExecutionRequestViewSchema,
    handler(request, ctx) {
      return ctx.services.report.getExecutionRequest(request.params.observationId)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/test/execution/export/:executionId',
    operationId: 'exportTestExecution',
    summary: '导出测试报告',
    description: '将指定测试运行导出为 Markdown 摘要或 CSV 原始数据；不修改运行记录。',
    tags: ['测试报告'],
    access: 'public',
    uses: [reportService] as const,
    request: {
      params: ExecutionIdParamsSchema,
      body: TestExecutionExportBodySchema,
    },
    response: TestExecutionExportResponseSchema,
    handler(request, ctx) {
      return ctx.services.report.exportExecution({
        ...request.body,
        executionId: request.params.executionId,
      })
    },
  }),
] as const
