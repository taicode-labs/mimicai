import { defineRouter } from '@taicode/common-server'
import { z } from 'zod'

import { profileService } from './service'
import { TimingProfileSchema, UpsertTimingProfileBodySchema } from './service'

export const profileRoutes = [
  defineRouter({
    method: 'POST',
    path: '/timing/profile/list',
    operationId: 'listTimingProfile',
    summary: 'Timing profile 列表',
    tags: ['时延配置'],
    access: 'public',
    uses: [profileService] as const,
    response: z.object({ list: z.array(TimingProfileSchema) }),
    async handler(_request, ctx) {
      return { list: await ctx.services.profile.list() }
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/profile/upsert',
    operationId: 'upsertTimingProfile',
    summary: '创建或更新 Timing profile',
    tags: ['时延配置'],
    access: 'public',
    uses: [profileService] as const,
    request: { body: UpsertTimingProfileBodySchema },
    response: TimingProfileSchema,
    handler(request, ctx) {
      return ctx.services.profile.upsert(request.body)
    },
  }),

  defineRouter({
    method: 'POST',
    path: '/timing/profile/delete',
    operationId: 'deleteTimingProfile',
    summary: '删除 Timing profile',
    tags: ['时延配置'],
    access: 'public',
    uses: [profileService] as const,
    request: { body: z.object({ name: z.string().min(1) }) },
    response: z.object({ deleted: z.boolean() }),
    async handler(request, ctx) {
      return { deleted: await ctx.services.profile.remove(request.body.name) }
    },
  }),
] as const
