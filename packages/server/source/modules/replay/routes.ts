import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { observationService } from './observation'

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
    path: '/replay/summary/get',
    operationId: 'getReplaySummary',
    summary: '回放请求汇总',
    tags: ['回放统计'],
    access: 'public',
    uses: [observationService] as const,
    request: { body: z.object({ hours: z.number().min(1).max(720).optional() }) },
    response: ReplaySummarySchema,
    handler(request, ctx) {
      return ctx.services.observation.summary(request.body.hours ?? 24)
    },
  }),
] as const
