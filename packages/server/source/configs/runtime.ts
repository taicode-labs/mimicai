import { defineConfig } from '@taicode/common-server'
import { z } from 'zod'

export const DEFAULT_OFFICIAL_DATASET_URL = 'https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json'

const RuntimeConfigSchema = z.object({
  adminToken: z.string().min(1).nullable(),
  defaultLatencyMilliseconds: z.number().int().min(0).default(150),
  defaultGenerationSpeed: z.number().positive().default(40),
  onMiss: z.enum(['error', 'nearest']).default('error'),
  matchThreshold: z.number().min(0).max(1).default(0.35),
  monitorRetentionDays: z.number().int().positive().default(90),
  dataDir: z.string().min(1).default('data'),
  officialDatasetUrl: z.string().url().nullable().default(DEFAULT_OFFICIAL_DATASET_URL),
  stateDir: z.string().min(1).default('.mimicai'),
  encryptionKey: z.string().min(1).nullable().default(null),
  observationQueueCapacity: z.number().int().positive().default(10_000),
  observationBatchSize: z.number().int().positive().max(1_000).default(100),
  observationFlushIntervalMilliseconds: z.number().int().min(10).default(50),
  instrumentSampleIntervalMilliseconds: z.number().int().min(20).default(1_000),
  instrumentRole: z.string().min(1).default('combined'),
})

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>

export interface RuntimeEnv {
  MIMICAI_ADMIN_TOKEN?: string
  MIMICAI_DEFAULT_LATENCY_MILLISECONDS?: string
  MIMICAI_DEFAULT_GENERATION_SPEED?: string
  MIMICAI_ON_MISS?: string
  MIMICAI_MATCH_THRESHOLD?: string
  MIMICAI_MONITOR_RETENTION_DAYS?: string
  MIMICAI_DATA_DIR?: string
  MIMICAI_OFFICIAL_DATASET_URL?: string
  MIMICAI_STATE_DIR?: string
  MIMICAI_ENCRYPTION_KEY?: string
  MIMICAI_OBSERVATION_QUEUE_CAPACITY?: string
  MIMICAI_OBSERVATION_BATCH_SIZE?: string
  MIMICAI_OBSERVATION_FLUSH_INTERVAL_MILLISECONDS?: string
  MIMICAI_INSTRUMENT_SAMPLE_INTERVAL_MILLISECONDS?: string
  MIMICAI_INSTRUMENT_ROLE?: string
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
      defaultLatencyMilliseconds: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_LATENCY_MILLISECONDS),
      defaultGenerationSpeed: numberOrUndefined(ctx.env.MIMICAI_DEFAULT_GENERATION_SPEED),
      onMiss: ctx.env.MIMICAI_ON_MISS?.trim() || undefined,
      matchThreshold: numberOrUndefined(ctx.env.MIMICAI_MATCH_THRESHOLD),
      monitorRetentionDays: numberOrUndefined(ctx.env.MIMICAI_MONITOR_RETENTION_DAYS),
      dataDir: ctx.env.MIMICAI_DATA_DIR?.trim() || undefined,
      officialDatasetUrl: officialDatasetUrl === undefined ? undefined : officialDatasetUrl || null,
      stateDir: ctx.env.MIMICAI_STATE_DIR?.trim() || undefined,
      encryptionKey: ctx.env.MIMICAI_ENCRYPTION_KEY?.trim() || null,
      observationQueueCapacity: numberOrUndefined(
        ctx.env.MIMICAI_OBSERVATION_QUEUE_CAPACITY,
      ),
      observationBatchSize: numberOrUndefined(ctx.env.MIMICAI_OBSERVATION_BATCH_SIZE),
      observationFlushIntervalMilliseconds: numberOrUndefined(
        ctx.env.MIMICAI_OBSERVATION_FLUSH_INTERVAL_MILLISECONDS,
      ),
      instrumentSampleIntervalMilliseconds: numberOrUndefined(
        ctx.env.MIMICAI_INSTRUMENT_SAMPLE_INTERVAL_MILLISECONDS,
      ),
      instrumentRole: ctx.env.MIMICAI_INSTRUMENT_ROLE?.trim() || undefined,
    })
  },
})
