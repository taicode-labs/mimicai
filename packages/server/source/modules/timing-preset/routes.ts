import { createListResultSchema, defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import {
  TimingPresetViewSchema,
  UpsertTimingPresetBodySchema,
} from './schema'
import { timingPresetService } from './service'

const TimingPresetNameParamsSchema = z.object({
  timingPresetName: z.string().trim().min(1),
})

export const timingPresetRoutes = [
  defineRouter({
    method: 'POST',
    path: '/timing/preset/list',
    operationId: 'listTimingPreset',
    summary: '时延预设列表',
    tags: ['时延预设'],
    access: 'public',
    uses: [timingPresetService] as const,
    response: createListResultSchema(TimingPresetViewSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.timingPreset.list()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/preset/upsert/:timingPresetName',
    operationId: 'upsertTimingPreset',
    summary: '创建或更新时延预设',
    tags: ['时延预设'],
    access: 'public',
    uses: [timingPresetService] as const,
    request: {
      params: TimingPresetNameParamsSchema,
      body: UpsertTimingPresetBodySchema,
    },
    response: TimingPresetViewSchema,
    handler(request, ctx) {
      return ctx.services.timingPreset.upsert({
        ...request.body,
        name: request.params.timingPresetName,
      })
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/preset/delete/:timingPresetName',
    operationId: 'deleteTimingPreset',
    summary: '删除时延预设',
    tags: ['时延预设'],
    access: 'public',
    uses: [timingPresetService] as const,
    request: { params: TimingPresetNameParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.timingPreset.remove(request.params.timingPresetName)
    },
  }),
] as const
