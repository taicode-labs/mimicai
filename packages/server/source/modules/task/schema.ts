import { RunStatusSchema } from '@modules/runner/schema'
import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const TaskModeSchema = z.enum(['manual', 'once', 'cron'])

export const CreateTestTaskBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  gatewayEndpointId: z.string().min(1),
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).optional(),
  cassetteId: z.string().min(1).nullable().optional(),
  timingProfileId: z.string().min(1).nullable().optional(),
  streaming: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(200).optional(),
  turbo: z.boolean().optional(),
  requestsPerStage: z.number().int().min(1).max(20_000).optional(),
  warmupRequests: z.number().int().min(0).max(2000).optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  expectedLatencyMs: z.number().int().min(0).max(600_000).optional(),
  expectedLatencyJitter: z.number().min(0).max(1).optional(),
  expectedGenerationSpeed: z.number().positive().max(100_000).optional(),
  expectedGenerationSpeedJitter: z.number().min(0).max(1).optional(),
  /// 0 关闭；每个请求批次前按配置次数执行真实协议探测
  baselineRequests: z.number().int().min(0).max(200).optional(),
  mode: TaskModeSchema.optional(),
  cron: z.string().max(120).optional(),
  runAt: z.string().datetime().optional(),
  enabled: z.boolean().optional(),
}).strict()

export type CreateTestTaskBody = z.infer<typeof CreateTestTaskBodySchema>

export const UpdateTestTaskBodySchema = CreateTestTaskBodySchema.partial().strict()

export type UpdateTestTaskBody = z.infer<typeof UpdateTestTaskBodySchema>

export const TestTaskViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  gatewayEndpointId: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  builtIn: z.boolean(),
  protocol: ProtocolIdSchema,
  model: z.string(),
  /// 由当前代码适配器解析出的展示值，不落任务定义表。
  path: z.string(),
  prompt: z.string().nullable(),
  cassetteId: z.string().nullable(),
  cassetteName: z.string().nullable(),
  timingProfileId: z.string().nullable(),
  timingProfileName: z.string().nullable(),
  streaming: z.boolean(),
  concurrency: z.number().int(),
  turbo: z.boolean(),
  requestsPerStage: z.number().int(),
  warmupRequests: z.number().int(),
  timeoutMs: z.number().int(),
  expectedLatencyMs: z.number().int(),
  expectedLatencyJitter: z.number(),
  expectedGenerationSpeed: z.number(),
  expectedGenerationSpeedJitter: z.number(),
  baselineRequests: z.number().int(),
  mode: TaskModeSchema,
  cron: z.string().nullable(),
  enabled: z.boolean(),
  nextRunTime: z.iso.datetime().nullable(),
  lastRunTime: z.iso.datetime().nullable(),
  lastRunStatus: RunStatusSchema.nullable(),
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})

export type TestTaskView = z.infer<typeof TestTaskViewSchema>
