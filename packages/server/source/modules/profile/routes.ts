import { defineRouter, listResultSchema } from '@taicode/common-server'
import { z } from 'zod'

import { profileService } from './service'
import { TimingProfileSchema, UpsertTimingProfileBodySchema } from './service'

const TimingProfileNameParamsSchema = z.object({
  profileName: z.string().trim().min(1),
})

export const profileRoutes = [
  defineRouter({
    method: 'POST',
    path: '/timing/profile/list',
    operationId: 'listTimingProfile',
    summary: '时延预设列表',
    tags: ['时延预设'],
    access: 'public',
    uses: [profileService] as const,
    response: listResultSchema(TimingProfileSchema),
    async handler(_request, ctx) {
      const list = await ctx.services.profile.list()
      return { total: list.length, list }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/profile/upsert/:profileName',
    operationId: 'upsertTimingProfile',
    summary: '创建或更新时延预设',
    tags: ['时延预设'],
    access: 'public',
    uses: [profileService] as const,
    request: {
      params: TimingProfileNameParamsSchema,
      body: UpsertTimingProfileBodySchema,
    },
    response: TimingProfileSchema,
    handler(request, ctx) {
      return ctx.services.profile.upsert({
        ...request.body,
        name: request.params.profileName,
      })
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/profile/delete/:profileName',
    operationId: 'deleteTimingProfile',
    summary: '删除时延预设',
    tags: ['时延预设'],
    access: 'public',
    uses: [profileService] as const,
    request: { params: TimingProfileNameParamsSchema },
    response: z.boolean(),
    handler(request, ctx) {
      return ctx.services.profile.remove(request.params.profileName)
    },
  }),
] as const
