import { defineConfig } from '@taicode/common-server'
import { z } from 'zod'

export const DEFAULT_OFFICIAL_DATASET_URL = 'https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json'

const RuntimeConfigSchema = z.object({
  adminToken: z.string().min(1).nullable(),
  defaultLatencyMs: z.number().int().min(0).default(800),
  defaultGenerationSpeed: z.number().positive().default(40),
  onMiss: z.enum(['error', 'nearest']).default('error'),
  matchThreshold: z.number().min(0).max(1).default(0.35),
  requestRetentionHours: z.number().int().positive().default(72),
  monitorRetentionDays: z.number().int().positive().default(90),
  dataDir: z.string().min(1).default('data'),
  officialDatasetUrl: z.string().url().nullable().default(DEFAULT_OFFICIAL_DATASET_URL),
  stateDir: z.string().min(1).default('.mimicai'),
  encryptionKey: z.string().min(1).nullable().default(null),
})

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>

export interface RuntimeEnv {
  MIMICAI_ADMIN_TOKEN?: string
  MIMICAI_DEFAULT_LATENCY_MS?: string
  MIMICAI_DEFAULT_GENERATION_SPEED?: string
  MIMICAI_ON_MISS?: string
  MIMICAI_MATCH_THRESHOLD?: string
  MIMICAI_REQUEST_RETENTION_HOURS?: string
  MIMICAI_MONITOR_RETENTION_DAYS?: string
  MIMICAI_DATA_DIR?: string
  MIMICAI_OFFICIAL_DATASET_URL?: string
  MIMICAI_STATE_DIR?: string
  MIMICAI_ENCRYPTION_KEY?: string
}

function numberOrUndefined(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  return Number(value)
}

export const runtimeConfig = defineConfig<'runtime', RuntimeConfig, [], RuntimeEnv>({
  name: 'runtime',
  create(ctx) {
    const officialDatasetUrl = ctx.env.MIMICAI_OFFICIAL_DATASET_URL?.trim()
    return RuntimeConfigSchema.parse({
      adminToken: ctx.env.MIMICAI_ADMIN_TOKEN?.trim() || null,
      defaultLatencyMs: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_LATENCY_MS),
      defaultGenerationSpeed: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_GENERATION_SPEED),
      onMiss: ctx.env.MIMICAI_ON_MISS?.trim() || undefined,
      matchThreshold: numberOrUndefined(ctx.env.MIMICAI_MATCH_THRESHOLD),
      requestRetentionHours: numberOrUndefined(ctx.env.MIMICAI_REQUEST_RETENTION_HOURS),
      monitorRetentionDays: numberOrUndefined(ctx.env.MIMICAI_MONITOR_RETENTION_DAYS),
      dataDir: ctx.env.MIMICAI_DATA_DIR?.trim() || undefined,
      officialDatasetUrl: officialDatasetUrl === undefined ? undefined : officialDatasetUrl || null,
      stateDir: ctx.env.MIMICAI_STATE_DIR?.trim() || undefined,
      encryptionKey: ctx.env.MIMICAI_ENCRYPTION_KEY?.trim() || null,
    })
  },
})
