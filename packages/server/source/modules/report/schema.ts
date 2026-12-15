import {
  RunConfigSchema,
  RunStatusSchema,
  RunTriggerSchema,
} from '@modules/runner/schema'
import { ProtocolIdSchema } from '@root/protocols'
import { queryParamsSchema } from '@taicode/common-server'
import { z } from 'zod'

export const RunPhaseSchema = z.enum(['baseline', 'warmup', 'test'])

export const TestRunRequestViewSchema = z.object({
  id: z.string(),
  runId: z.string(),
  phase: RunPhaseSchema,
  sequence: z.number().int(),
  offsetMs: z.number().int(),
  startedTime: z.iso.datetime(),
  finishedTime: z.iso.datetime(),
  method: z.string(),
  path: z.string(),
  protocol: ProtocolIdSchema.nullable(),
  model: z.string().nullable(),
  streaming: z.boolean(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  statusCode: z.number().int().nullable(),
  ok: z.boolean(),
  latencyMs: z.number().int().nullable(),
  expectedLatencyMs: z.number().int().nullable(),
  expectedLatencyJitter: z.number().nullable(),
  expectedGenerationSpeed: z.number().nullable(),
  expectedGenerationSpeedJitter: z.number().nullable(),
  baselineLatencyMs: z.number().int().nullable(),
  gatewayLatencyMs: z.number().int().nullable(),
  totalMs: z.number().int(),
  inputUnits: z.number().int().nullable(),
  outputUnits: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  concurrency: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
})

export type TestRunRequestView = z.infer<typeof TestRunRequestViewSchema>

export const TurboStageSchema = z.object({
  concurrency: z.number().int(),
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  complete: z.boolean(),
  durationMs: z.number().int(),
  requestsPerSecond: z.number(),
  throughputSpeedAvg: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
})

export const TurboSummarySchema = z.object({
  enabled: z.boolean(),
  maxStableConcurrency: z.number().int().nullable(),
  peakThroughputSpeed: z.number().nullable(),
  stopReason: z.enum(['request_failure', 'throughput_drop', 'concurrency_limit']).nullable(),
  stages: z.array(TurboStageSchema),
})

export const RunSummarySchema = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  errorRate: z.number(),
  durationMs: z.number().int(),
  requestsPerSecond: z.number(),
  inputUnits: z.number().int(),
  outputUnits: z.number().int(),
  totalUnits: z.number().int(),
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
  turbo: TurboSummarySchema.nullable(),
})

export type RunSummary = z.infer<typeof RunSummarySchema>

export const TestRunViewSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  gatewayId: z.string().nullable(),
  gatewayName: z.string(),
  trigger: RunTriggerSchema,
  status: RunStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  config: RunConfigSchema,
  summary: RunSummarySchema,
  errorMessage: z.string().nullable(),
  createdTime: z.iso.datetime(),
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

export const TestRunFilterSchema = z.object({
  taskId: z.string().trim().min(1).optional(),
  gatewayId: z.string().trim().min(1).optional(),
  status: RunStatusSchema.optional(),
}).strict()

export const TestRunSortKeySchema = z.enum([
  'createdTime',
  'startedTime',
  'finishedTime',
  'status',
])

export const QueryTestRunBodySchema = queryParamsSchema(
  TestRunFilterSchema,
  TestRunSortKeySchema,
  { sort: 'optional' },
).strict()

export type QueryTestRunBody = z.infer<typeof QueryTestRunBodySchema>

export const RunExportBodySchema = z.object({
  format: z.enum(['markdown', 'csv']),
}).strict()

export type RunExportBody = z.infer<typeof RunExportBodySchema>

export const RunExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
})
