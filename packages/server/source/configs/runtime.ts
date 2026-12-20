import { defineConfig } from '@taicode/common-server'
import { z } from 'zod'

export const DEFAULT_OFFICIAL_DATASET_URL = 'https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json'

const RuntimeConfigSchema = z.object({
  officialDatasetUrl: z.string().url().nullable().default(DEFAULT_OFFICIAL_DATASET_URL),
  publicBaseUrl: z.string().trim().url().or(z.literal('')).default(''),
})

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>

export interface RuntimeEnv {
  MIMICAI_OFFICIAL_DATASET_URL?: string
  MIMICAI_PUBLIC_BASE_URL?: string
}

export function createRuntimeConfig(env: RuntimeEnv): RuntimeConfig {
  const officialDatasetUrl = env.MIMICAI_OFFICIAL_DATASET_URL?.trim()
  return RuntimeConfigSchema.parse({
    officialDatasetUrl: officialDatasetUrl === undefined ? undefined : officialDatasetUrl || null,
    publicBaseUrl: env.MIMICAI_PUBLIC_BASE_URL?.trim() || '',
  })
}

export const runtimeConfig = defineConfig<'runtime', RuntimeConfig, [], RuntimeEnv>({
  name: 'runtime',
  create: (ctx) => createRuntimeConfig(ctx.env),
})
