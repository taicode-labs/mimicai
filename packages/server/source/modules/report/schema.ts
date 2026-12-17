import { RUN_REQUEST_PHASES } from '@helpers/benchmark'
import { ExecutionTriggerSchema } from '@modules/execution'
import { ExperimentSpecificationViewSchema } from '@modules/experiment'
import {
  AttributedObservationSchema,
  AttributionConclusionSchema,
  AttributionSummarySchema,
} from '@modules/measurement'
import {
  RunEnvironmentSchema,
  RunStatusSchema,
  RunTurboOutcomeSchema,
} from '@modules/runner/schema'
import { ProtocolIdSchema } from '@root/protocols'
import { queryParamsSchema } from '@taicode/common-server'
import { z } from 'zod'

export const RunRequestPhaseSchema = z.enum(RUN_REQUEST_PHASES)

export const TestRunRequestViewSchema = z.object({
  id: z.string(),
  runId: z.string(),
  phase: RunRequestPhaseSchema,
  sequence: z.number().int(),
  offsetMilliseconds: z.number(),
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
  succeeded: z.boolean(),
  latencyMilliseconds: z.number().nullable(),
  totalDurationMilliseconds: z.number(),
  inputUnits: z.number().int().nullable(),
  outputUnits: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  concurrency: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  attribution: AttributedObservationSchema.nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
})

export type TestRunRequestView = z.infer<typeof TestRunRequestViewSchema>

export const TurboStageSchema = z.object({
  concurrency: z.number().int(),
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  complete: z.boolean(),
  durationMilliseconds: z.number(),
  requestsPerSecond: z.number(),
  throughputSpeedAverage: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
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
  durationMilliseconds: z.number(),
  requestsPerSecond: z.number(),
  inputUnits: z.number().int(),
  outputUnits: z.number().int(),
  totalUnits: z.number().int(),
  baselineP50Milliseconds: z.number().nullable(),
  baselineP95Milliseconds: z.number().nullable(),
  baselineErrorRate: z.number().nullable(),
  latencyAverageMilliseconds: z.number().nullable(),
  latencyP50Milliseconds: z.number().nullable(),
  latencyP90Milliseconds: z.number().nullable(),
  latencyP95Milliseconds: z.number().nullable(),
  latencyP99Milliseconds: z.number().nullable(),
  latencyMaxMilliseconds: z.number().nullable(),
  totalDurationP50Milliseconds: z.number().nullable(),
  totalDurationP95Milliseconds: z.number().nullable(),
  totalDurationP99Milliseconds: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
  generationSpeedP50: z.number().nullable(),
  throughputSpeedAverage: z.number().nullable(),
  throughputSpeedP50: z.number().nullable(),
  attribution: AttributionSummarySchema,
  turbo: TurboSummarySchema.nullable(),
})

export type RunSummary = z.infer<typeof RunSummarySchema>

export const TestRunBaseSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  trigger: ExecutionTriggerSchema,
  status: RunStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  environment: RunEnvironmentSchema,
  experimentSpecification: ExperimentSpecificationViewSchema,
  summary: RunSummarySchema,
  errorMessage: z.string().nullable(),
  createdTime: z.iso.datetime(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  baselineRequestCount: z.number().int(),
  warmupRequestCount: z.number().int(),
})

export type TestRunBase = z.infer<typeof TestRunBaseSchema>

export const TestRunDetailSchema = TestRunBaseSchema.extend({
  requests: z.array(TestRunRequestViewSchema),
})

export type TestRunDetail = z.infer<typeof TestRunDetailSchema>

export const TestRunListItemSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  protocol: ProtocolIdSchema,
  trigger: ExecutionTriggerSchema,
  status: RunStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  createdTime: z.iso.datetime(),
  errorMessage: z.string().nullable(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  baselineRequestCount: z.number().int(),
  warmupRequestCount: z.number().int(),
  conclusion: AttributionConclusionSchema,
  turbo: RunTurboOutcomeSchema.nullable(),
})

export type TestRunListItem = z.infer<typeof TestRunListItemSchema>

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
