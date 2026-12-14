import { z } from 'zod'

export const RunPhaseSchema = z.enum(['baseline', 'warmup', 'test'])

export const TestRunRequestViewSchema = z.object({
  id: z.string(),
  runId: z.string(),
  phase: RunPhaseSchema,
  sequence: z.number().int(),
  offsetMs: z.number().int(),
  startedTime: z.string(),
  finishedTime: z.string(),
  method: z.string(),
  path: z.string(),
  protocol: z.string().nullable(),
  model: z.string().nullable(),
  streaming: z.boolean(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  statusCode: z.number().int().nullable(),
  ok: z.boolean(),
  latencyMs: z.number().int().nullable(),
  expectedLatencyMs: z.number().int().nullable(),
  expectedGenerationSpeed: z.number().nullable(),
  baselineLatencyMs: z.number().int().nullable(),
  gatewayLatencyMs: z.number().int().nullable(),
  totalMs: z.number().int(),
  outputTokens: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  errorCode: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
})

export type TestRunRequestView = z.infer<typeof TestRunRequestViewSchema>

export const RunSummarySchema = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  errorRate: z.number(),
  durationMs: z.number().int(),
  requestsPerSecond: z.number(),
  outputTokens: z.number().int(),
  expectedLatencyMs: z.number().int(),
  expectedGenerationSpeed: z.number(),
  baselineP50Ms: z.number().nullable(),
  baselineP95Ms: z.number().nullable(),
  baselineErrorRate: z.number().nullable(),
  latencyAvgMs: z.number().nullable(),
  latencyP50Ms: z.number().nullable(),
  latencyP90Ms: z.number().nullable(),
  latencyP95Ms: z.number().nullable(),
  latencyP99Ms: z.number().nullable(),
  latencyMaxMs: z.number().nullable(),
  gatewayLatencyAvgMs: z.number().nullable(),
  gatewayLatencyP50Ms: z.number().nullable(),
  gatewayLatencyP95Ms: z.number().nullable(),
  totalP50Ms: z.number().nullable(),
  totalP95Ms: z.number().nullable(),
  totalP99Ms: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
  generationSpeedP50: z.number().nullable(),
  throughputSpeedAvg: z.number().nullable(),
  throughputSpeedP50: z.number().nullable(),
})

export type RunSummary = z.infer<typeof RunSummarySchema>

export const TestRunViewSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  gatewayId: z.string().nullable(),
  gatewayName: z.string(),
  trigger: z.string(),
  status: z.string(),
  startedTime: z.string().nullable(),
  finishedTime: z.string().nullable(),
  config: z.record(z.string(), z.unknown()),
  summary: RunSummarySchema,
  errorMessage: z.string().nullable(),
  createdTime: z.string(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  baselineRequestCount: z.number().int(),
  warmupRequestCount: z.number().int(),
})

export type TestRunView = z.infer<typeof TestRunViewSchema>

export const TestRunDetailSchema = TestRunViewSchema.extend({
  requests: z.array(TestRunRequestViewSchema),
})

export type TestRunDetail = z.infer<typeof TestRunDetailSchema>

export const RunExportBodySchema = z.object({
  runId: z.string().min(1),
  format: z.enum(['markdown', 'csv']),
})

export type RunExportBody = z.infer<typeof RunExportBodySchema>

export const RunExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
})
