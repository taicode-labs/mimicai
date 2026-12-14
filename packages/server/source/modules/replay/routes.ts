import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { observationService } from './observation'

const ReplayRequestSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  startTime: z.string(),
  endTime: z.string().nullable(),
  method: z.string(),
  path: z.string(),
  model: z.string().nullable(),
  protocol: z.string().nullable(),
  streaming: z.boolean(),
  cassetteId: z.string().nullable(),
  cassetteName: z.string().nullable(),
  entryId: z.string().nullable(),
  matchScore: z.number().nullable(),
  matchMode: z.string().nullable(),
  status: z.string(),
  httpStatus: z.number().int().nullable(),
  latencyMs: z.number().int().nullable(),
  totalMs: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  clientIp: z.string().nullable(),
  userAgent: z.string().nullable(),
  errorCode: z.string().nullable(),
})

const ReplayListBodySchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  status: z.string().optional(),
  model: z.string().optional(),
  protocol: z.string().optional(),
  cassetteName: z.string().optional(),
})

const ReplaySummarySchema = z.object({
  hours: z.number(),
  total: z.number().int(),
  success: z.number().int(),
  miss: z.number().int(),
  error: z.number().int(),
  matchRate: z.number().nullable(),
  streaming: z.number().int(),
  latencyAvgMs: z.number().nullable(),
  latencyP50Ms: z.number().nullable(),
  latencyP95Ms: z.number().nullable(),
  totalP50: z.number().nullable(),
  totalP95: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
  throughputSpeedAvg: z.number().nullable(),
  totalOutputTokens: z.number(),
})

export const replayRoutes = [
  defineRouter({
    method: 'POST',
    path: '/replay/request/list',
    operationId: 'listReplayRequest',
    summary: '最近的回放请求',
    tags: ['请求观测'],
    access: 'public',
    uses: [observationService] as const,
    request: { body: ReplayListBodySchema },
    response: z.object({ list: z.array(ReplayRequestSchema) }),
    async handler(request, ctx) {
      const list = await ctx.services.observation.list(request.body)
      return { list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/replay/summary/get',
    operationId: 'getReplaySummary',
    summary: '回放请求汇总',
    tags: ['请求观测'],
    access: 'public',
    uses: [observationService] as const,
    request: { body: z.object({ hours: z.number().min(1).max(720).optional() }) },
    response: ReplaySummarySchema,
    handler(request, ctx) {
      return ctx.services.observation.summary(request.body.hours ?? 24)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/replay/request/clear',
    operationId: 'clearReplayRequests',
    summary: '清空回放请求',
    tags: ['请求观测'],
    access: 'public',
    uses: [observationService] as const,
    response: z.object({ deleted: z.number().int() }),
    async handler(_request, ctx) {
      return { deleted: await ctx.services.observation.clear() }
    },
  }),
] as const
