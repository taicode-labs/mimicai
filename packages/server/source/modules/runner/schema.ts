import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const RunTaskBodySchema = z.object({
  taskId: z.string().min(1),
})

export const RunIdBodySchema = z.object({
  runId: z.string().min(1),
})

export const RunTriggerSchema = z.enum(['manual', 'schedule'])
export type RunTrigger = z.infer<typeof RunTriggerSchema>

export const RunStatusSchema = z.enum(['Pending', 'Running', 'Success', 'Failed', 'Cancelled'])
export type RunStatus = z.infer<typeof RunStatusSchema>

/**
 * 一次运行不可变的配置快照。
 *
 * 新任务配置只能通过此 schema 写入报告；报告读取时不再对缺失字段做静默默认。
 */
export const RunConfigSchema = z.object({
  version: z.literal(1),
  gatewayId: z.string().min(1),
  gatewayName: z.string().min(1),
  gatewayEndpointId: z.string().min(1),
  gatewayBaseUrl: z.string().url(),
  protocol: ProtocolIdSchema,
  model: z.string().min(1),
  path: z.string().min(1),
  prompt: z.string().nullable(),
  cassetteId: z.string().nullable(),
  cassetteName: z.string().nullable(),
  timingProfileId: z.string().nullable(),
  timingProfileName: z.string().nullable(),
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
}).strict()

export type RunConfig = z.infer<typeof RunConfigSchema>
