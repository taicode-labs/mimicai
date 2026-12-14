import { z } from 'zod'

export const TaskModeSchema = z.enum(['manual', 'once', 'cron'])

export const CreateTestTaskBodySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  targetBaseUrl: z.string().url(),
  apiKey: z.string().max(500).optional(),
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
  expectedTtftMs: z.number().int().min(0).max(600_000).optional(),
  expectedTps: z.number().positive().max(100_000).optional(),
  nopPath: z.string().min(1).max(300).optional(),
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
  expectedTtftMs: z.number().int(),
  expectedTps: z.number(),
  nopPath: z.string(),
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

export const RunSampleSchema = z.object({
  index: z.number().int(),
  offsetMs: z.number().int(),
  statusCode: z.number().int().nullable(),
  ok: z.boolean(),
  ttftMs: z.number().int().nullable(),
  totalMs: z.number().int(),
  outputTokens: z.number().int(),
  tps: z.number().nullable(),
  errorCode: z.string().nullable(),
})

export type RunSample = z.infer<typeof RunSampleSchema>

export const RunSummarySchema = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  errorRate: z.number(),
  durationMs: z.number().int(),
  throughput: z.number(),
  expectedTtftMs: z.number().int(),
  expectedTps: z.number(),
  baselineP50Ms: z.number().nullable(),
  baselineP95Ms: z.number().nullable(),
  baselineErrorRate: z.number().nullable(),
  ttftAvg: z.number().nullable(),
  ttftP50: z.number().nullable(),
  ttftP90: z.number().nullable(),
  ttftP95: z.number().nullable(),
  ttftP99: z.number().nullable(),
  ttftMax: z.number().nullable(),
  totalP50: z.number().nullable(),
  totalP95: z.number().nullable(),
  totalP99: z.number().nullable(),
  outputTokens: z.number().int(),
  tpsAvg: z.number().nullable(),
  tpsP50: z.number().nullable(),
  overheadP50Ms: z.number().nullable(),
  overheadP95Ms: z.number().nullable(),
  gatewayOverheadP50Ms: z.number().nullable(),
  gatewayOverheadP95Ms: z.number().nullable(),
  ttftRatioP50: z.number().nullable(),
})

export type RunSummary = z.infer<typeof RunSummarySchema>

export const TestRunViewSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  trigger: z.string(),
  status: z.string(),
  startedTime: z.string().nullable(),
  finishedTime: z.string().nullable(),
  config: z.record(z.string(), z.unknown()),
  summary: RunSummarySchema.nullable(),
  errorMessage: z.string().nullable(),
  createdTime: z.string(),
  sampleCount: z.number().int(),
})

export type TestRunView = z.infer<typeof TestRunViewSchema>
