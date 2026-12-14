import { UserError } from '@errors'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { z } from 'zod'

export const TimingProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  ttftMs: z.number().int(),
  tps: z.number(),
  ttftJitter: z.number(),
  tpsJitter: z.number(),
  createdTime: z.string(),
  updatedTime: z.string(),
})

export type TimingProfileView = z.infer<typeof TimingProfileSchema>

export const UpsertTimingProfileBodySchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  ttftMs: z.number().int().min(0).max(600_000),
  tps: z.number().positive().max(100_000),
  ttftJitter: z.number().min(0).max(1).optional(),
  tpsJitter: z.number().min(0).max(1).optional(),
})

export type UpsertTimingProfileBody = z.infer<typeof UpsertTimingProfileBodySchema>

export type ProfileService = ReturnType<typeof createProfileService>

function toView(row: {
  id: string
  name: string
  description: string | null
  ttftMs: number
  tps: number
  ttftJitter: number
  tpsJitter: number
  createdTime: Date
  updatedTime: Date
}): TimingProfileView {
  return {
    ...row,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function createProfileService(db: Database) {
  async function list(): Promise<TimingProfileView[]> {
    const rows = await db.timingProfile.findMany({ orderBy: { name: 'asc' } })
    return rows.map(toView)
  }

  async function find(name: string): Promise<TimingProfileView | null> {
    const row = await db.timingProfile.findUnique({ where: { name } })
    return row === null ? null : toView(row)
  }

  async function requireByName(name: string): Promise<TimingProfileView> {
    const row = await find(name)
    if (row === null) throw new UserError('TIMING_PROFILE_NOT_FOUND', { name }, `Timing profile「${name}」不存在`)
    return row
  }

  async function upsert(body: UpsertTimingProfileBody): Promise<TimingProfileView> {
    const row = await db.timingProfile.upsert({
      where: { name: body.name },
      update: {
        description: body.description ?? null,
        ttftMs: body.ttftMs,
        tps: body.tps,
        ttftJitter: body.ttftJitter ?? 0,
        tpsJitter: body.tpsJitter ?? 0,
      },
      create: {
        name: body.name,
        description: body.description ?? null,
        ttftMs: body.ttftMs,
        tps: body.tps,
        ttftJitter: body.ttftJitter ?? 0,
        tpsJitter: body.tpsJitter ?? 0,
      },
    })
    return toView(row)
  }

  async function remove(name: string): Promise<boolean> {
    await requireByName(name)
    await db.timingProfile.delete({ where: { name } })
    return true
  }

  return {
    list,
    find,
    requireByName,
    upsert,
    remove,
    async dispose() {},
  }
}

export const profileService = defineService({
  name: 'profile',
  uses: [databaseStore] as const,
  create: (ctx) => createProfileService(ctx.stores.database),
})
