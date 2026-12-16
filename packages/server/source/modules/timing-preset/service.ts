import { UserError } from '@errors'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type {
  TimingPresetView,
  UpsertTimingPresetBody,
} from './schema'

export type TimingPresetService = ReturnType<typeof createTimingPresetService>

interface TimingPresetRow {
  id: string
  name: string
  description: string | null
  latencyMilliseconds: number
  generationSpeed: number
  latencyJitter: number
  generationSpeedJitter: number
  createdTime: Date
  updatedTime: Date
}

type UpsertTimingPresetInput = UpsertTimingPresetBody & { readonly name: string }

function toView(row: TimingPresetRow): TimingPresetView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    latencyMilliseconds: row.latencyMilliseconds,
    generationSpeed: row.generationSpeed,
    latencyJitter: row.latencyJitter,
    generationSpeedJitter: row.generationSpeedJitter,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function createTimingPresetService(db: Database) {
  async function list(): Promise<TimingPresetView[]> {
    const rows = await db.timingPreset.findMany({ orderBy: { name: 'asc' } })
    return rows.map(toView)
  }

  async function find(name: string): Promise<TimingPresetView | null> {
    const row = await db.timingPreset.findUnique({ where: { name } })
    return row === null ? null : toView(row)
  }

  async function findById(id: string): Promise<TimingPresetView | null> {
    const row = await db.timingPreset.findUnique({ where: { id } })
    return row === null ? null : toView(row)
  }

  async function requireByName(name: string): Promise<TimingPresetView> {
    const row = await find(name)
    if (row === null) {
      throw new UserError('TIMING_PRESET_NOT_FOUND', { name }, `时延预设「${name}」不存在`)
    }
    return row
  }

  async function requireById(id: string): Promise<TimingPresetView> {
    const row = await findById(id)
    if (row === null) {
      throw new UserError('TIMING_PRESET_NOT_FOUND', { id }, '时延预设不存在')
    }
    return row
  }

  async function upsert(body: UpsertTimingPresetInput): Promise<TimingPresetView> {
    const row = await db.timingPreset.upsert({
      where: { name: body.name },
      update: {
        description: body.description ?? null,
        latencyMilliseconds: body.latencyMilliseconds,
        generationSpeed: body.generationSpeed,
        latencyJitter: body.latencyJitter ?? 0,
        generationSpeedJitter: body.generationSpeedJitter ?? 0,
      },
      create: {
        name: body.name,
        description: body.description ?? null,
        latencyMilliseconds: body.latencyMilliseconds,
        generationSpeed: body.generationSpeed,
        latencyJitter: body.latencyJitter ?? 0,
        generationSpeedJitter: body.generationSpeedJitter ?? 0,
      },
    })
    return toView(row)
  }

  async function remove(name: string): Promise<boolean> {
    await requireByName(name)
    await db.timingPreset.delete({ where: { name } })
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

export const timingPresetService = defineService({
  name: 'timingPreset',
  uses: [databaseStore] as const,
  create: (ctx) => createTimingPresetService(ctx.stores.database),
})
