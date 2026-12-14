import { defineConfig } from '@taicode/common-server'
import { z } from 'zod'

const RuntimeConfigSchema = z.object({
  adminToken: z.string().min(1).nullable(),
  defaultTtftMs: z.number().int().min(0).default(800),
  defaultTps: z.number().positive().default(40),
  onMiss: z.enum(['error', 'nearest']).default('error'),
  matchThreshold: z.number().min(0).max(1).default(0.35),
  requestRetentionHours: z.number().int().positive().default(72),
  dataDir: z.string().min(1).default('data'),
  officialDatasetUrl: z.string().url().nullable(),
})

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>

export interface RuntimeEnv {
  MIMICAI_ADMIN_TOKEN?: string
  MIMICAI_DEFAULT_TTFT_MS?: string
  MIMICAI_DEFAULT_TPS?: string
  MIMICAI_ON_MISS?: string
  MIMICAI_MATCH_THRESHOLD?: string
  MIMICAI_REQUEST_RETENTION_HOURS?: string
  MIMICAI_DATA_DIR?: string
  MIMICAI_OFFICIAL_DATASET_URL?: string
}

function numberOrUndefined(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  return Number(value)
}

export const runtimeConfig = defineConfig<'runtime', RuntimeConfig, [], RuntimeEnv>({
  name: 'runtime',
  create(ctx) {
    return RuntimeConfigSchema.parse({
      adminToken: ctx.env.MIMICAI_ADMIN_TOKEN?.trim() || null,
      defaultTtftMs: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_TTFT_MS),
      defaultTps: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_TPS),
      onMiss: ctx.env.MIMICAI_ON_MISS?.trim() || undefined,
      matchThreshold: numberOrUndefined(ctx.env.MIMICAI_MATCH_THRESHOLD),
      requestRetentionHours: numberOrUndefined(ctx.env.MIMICAI_REQUEST_RETENTION_HOURS),
      dataDir: ctx.env.MIMICAI_DATA_DIR?.trim() || undefined,
      officialDatasetUrl: ctx.env.MIMICAI_OFFICIAL_DATASET_URL?.trim() || null,
    })
  },
})
