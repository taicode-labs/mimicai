import { UserError } from '@errors'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { z } from 'zod'

export const TimingProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  latencyMs: z.number().int(),
  generationSpeed: z.number(),
  latencyJitter: z.number(),
  generationSpeedJitter: z.number(),
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})

export type TimingProfileView = z.infer<typeof TimingProfileSchema>

export const UpsertTimingProfileBodySchema = z.object({
  description: z.string().trim().max(500).optional(),
  latencyMs: z.number().int().min(0).max(600_000),
  generationSpeed: z.number().positive().max(100_000),
  latencyJitter: z.number().min(0).max(1).optional(),
  generationSpeedJitter: z.number().min(0).max(1).optional(),
}).strict()

export type UpsertTimingProfileBody = z.infer<typeof UpsertTimingProfileBodySchema>

export type ProfileService = ReturnType<typeof createProfileService>

interface TimingProfileRow {
  id: string
  name: string
  description: string | null
  latencyMs: number
  generationSpeed: number
  latencyJitter: number
  generationSpeedJitter: number
  createdTime: Date
  updatedTime: Date
}

type UpsertTimingProfileInput = UpsertTimingProfileBody & { readonly name: string }

function toView(row: TimingProfileRow): TimingProfileView {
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

  async function findById(id: string): Promise<TimingProfileView | null> {
    const row = await db.timingProfile.findUnique({ where: { id } })
    return row === null ? null : toView(row)
  }

  async function requireByName(name: string): Promise<TimingProfileView> {
    const row = await find(name)
    if (row === null) throw new UserError('TIMING_PROFILE_NOT_FOUND', { name }, `时延预设「${name}」不存在`)
    return row
  }

  async function requireById(id: string): Promise<TimingProfileView> {
    const row = await findById(id)
    if (row === null) throw new UserError('TIMING_PROFILE_NOT_FOUND', { id }, '时延预设不存在')
    return row
  }

  async function upsert(body: UpsertTimingProfileInput): Promise<TimingProfileView> {
    const row = await db.timingProfile.upsert({
      where: { name: body.name },
      update: {
        description: body.description ?? null,
        latencyMs: body.latencyMs,
        generationSpeed: body.generationSpeed,
        latencyJitter: body.latencyJitter ?? 0,
        generationSpeedJitter: body.generationSpeedJitter ?? 0,
      },
      create: {
        name: body.name,
        description: body.description ?? null,
        latencyMs: body.latencyMs,
        generationSpeed: body.generationSpeed,
        latencyJitter: body.latencyJitter ?? 0,
        generationSpeedJitter: body.generationSpeedJitter ?? 0,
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
    findById,
    requireByName,
    requireById,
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
