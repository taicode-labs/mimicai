import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const TaskModeSchema = z.enum(['manual', 'once', 'cron'])
export const ProtocolConfigSchema = z.record(z.string(), z.unknown())

export const CreateTestTaskBodySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  targetBaseUrl: z.string().url(),
  apiKey: z.string().max(500).optional(),
  protocol: ProtocolIdSchema.optional(),
  protocolConfig: ProtocolConfigSchema.optional(),
  model: z.string().min(1).max(200),
  path: z.string().min(1).max(300).optional(),
  prompt: z.string().max(20_000).optional(),
  cassetteName: z.string().max(120).optional(),
  profileName: z.string().max(80).optional(),
  streaming: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(200).optional(),
  totalRequests: z.number().int().min(1).max(20_000).optional(),
  warmupRequests: z.number().int().min(0).max(2000).optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  expectedLatencyMs: z.number().int().min(0).max(600_000).optional(),
  expectedGenerationSpeed: z.number().positive().max(100_000).optional(),
  baselineRequests: z.number().int().min(0).max(200).optional(),
  mode: TaskModeSchema.optional(),
  cron: z.string().max(120).optional(),
  runAt: z.string().datetime().optional(),
  enabled: z.boolean().optional(),
})

export type CreateTestTaskBody = z.infer<typeof CreateTestTaskBodySchema>

export const UpdateTestTaskBodySchema = CreateTestTaskBodySchema.partial().extend({
  taskId: z.string().min(1),
})

export type UpdateTestTaskBody = z.infer<typeof UpdateTestTaskBodySchema>

export const TestTaskViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  targetBaseUrl: z.string(),
  apiKeySet: z.boolean(),
  protocol: z.string(),
  protocolConfig: ProtocolConfigSchema,
  model: z.string(),
  path: z.string(),
  prompt: z.string().nullable(),
  cassetteName: z.string().nullable(),
  profileName: z.string().nullable(),
  streaming: z.boolean(),
  concurrency: z.number().int(),
  totalRequests: z.number().int(),
  warmupRequests: z.number().int(),
  timeoutMs: z.number().int(),
  expectedLatencyMs: z.number().int(),
  expectedGenerationSpeed: z.number(),
  baselineRequests: z.number().int(),
  mode: z.string(),
  cron: z.string().nullable(),
  enabled: z.boolean(),
  nextRunTime: z.string().nullable(),
  lastRunTime: z.string().nullable(),
  lastRunStatus: z.string().nullable(),
  createdTime: z.string(),
  updatedTime: z.string(),
})

export type TestTaskView = z.infer<typeof TestTaskViewSchema>
