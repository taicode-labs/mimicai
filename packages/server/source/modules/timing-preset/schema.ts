import { z } from 'zod'

export const TimingPresetViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  latencyMilliseconds: z.number(),
  generationSpeed: z.number(),
  latencyJitter: z.number(),
  generationSpeedJitter: z.number(),
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})

export type TimingPresetView = z.infer<typeof TimingPresetViewSchema>

export const UpsertTimingPresetBodySchema = z.object({
  description: z.string().trim().max(500).optional(),
  latencyMilliseconds: z.number().min(0).max(600_000),
  generationSpeed: z.number().positive().max(100_000),
  latencyJitter: z.number().min(0).max(1).optional(),
  generationSpeedJitter: z.number().min(0).max(1).optional(),
}).strict()

export type UpsertTimingPresetBody = z.infer<typeof UpsertTimingPresetBodySchema>
