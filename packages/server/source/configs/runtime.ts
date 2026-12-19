import { defineConfig } from '@taicode/common-server'
import { z } from 'zod'

export const DEFAULT_OFFICIAL_DATASET_URL = 'https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json'

const RuntimeConfigSchema = z.object({
  monitorRetentionDays: z.number().int().positive().default(90),
  dataDir: z.string().min(1).default('data'),
  officialDatasetUrl: z.string().url().nullable().default(DEFAULT_OFFICIAL_DATASET_URL),
  stateDir: z.string().min(1).default('.mimicai'),
  encryptionKey: z.string().min(1).nullable().default(null),
  publicBaseUrl: z.string().trim().url().or(z.literal('')).default(''),
})

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>

export interface RuntimeEnv {
  MIMICAI_MONITOR_RETENTION_DAYS?: string
  MIMICAI_DATA_DIR?: string
  MIMICAI_OFFICIAL_DATASET_URL?: string
  MIMICAI_STATE_DIR?: string
  MIMICAI_ENCRYPTION_KEY?: string
  MIMICAI_PUBLIC_BASE_URL?: string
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
      monitorRetentionDays: numberOrUndefined(ctx.env.MIMICAI_MONITOR_RETENTION_DAYS),
      dataDir: ctx.env.MIMICAI_DATA_DIR?.trim() || undefined,
      officialDatasetUrl: officialDatasetUrl === undefined ? undefined : officialDatasetUrl || null,
      stateDir: ctx.env.MIMICAI_STATE_DIR?.trim() || undefined,
      encryptionKey: ctx.env.MIMICAI_ENCRYPTION_KEY?.trim() || null,
      publicBaseUrl: ctx.env.MIMICAI_PUBLIC_BASE_URL?.trim() || '',
    })
  },
})
