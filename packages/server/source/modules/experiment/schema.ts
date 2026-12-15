import { z } from 'zod'

export const ExperimentSpecInputSchema = z.object({
  gatewayEndpointId: z.string().min(1),
  model: z.string().min(1),
  prompt: z.string().nullable(),
  datasetRevisionId: z.string().nullable(),
  timingPresetId: z.string().nullable(),
  timingPresetName: z.string().nullable(),
  streaming: z.boolean(),
  concurrency: z.number().int().min(1).max(200),
  turbo: z.boolean(),
  requestsPerStage: z.number().int().min(1).max(20_000),
  warmupRequests: z.number().int().min(0).max(2000),
  timeoutMs: z.number().int().min(1000).max(600_000),
  expectedLatencyMs: z.number().int().min(0).max(600_000),
  expectedLatencyJitter: z.number().min(0).max(1),
  expectedGenerationSpeed: z.number().positive().max(100_000),
  expectedGenerationSpeedJitter: z.number().min(0).max(1),
  baselineRequests: z.number().int().min(0).max(200),
  connectionMode: z.literal('shared-agent'),
}).strict()

export type ExperimentSpecInput = z.infer<typeof ExperimentSpecInputSchema>
