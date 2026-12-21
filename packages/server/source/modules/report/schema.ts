import { ExecutionTriggerSchema } from '@modules/execution'
import { ExperimentSpecificationViewSchema } from '@modules/experiment'
import {
  AttributedObservationSchema,
  AttributionConclusionSchema,
  AttributionSummarySchema,
  GatewayAvailabilityCountsSchema,
  GatewayAvailabilityOutcomeSchema,
} from '@modules/measurement'
import { ProbePurposeSchema } from '@modules/observation'
import { RUN_REQUEST_PHASES } from '@modules/report/summary'
import {
  RunEnvironmentSchema,
  RunStatusSchema,
  RunTurboOutcomeSchema,
} from '@modules/runner/schema'
import { ProtocolIdSchema } from '@root/protocols'
import { queryParamsSchema } from '@taicode/common-server'
import { z } from 'zod'

export const RunRequestPhaseSchema = z.enum(RUN_REQUEST_PHASES)

export const RunRequestAttributionStatusSchema = z.enum([
  'valid',
  'degraded',
  'invalid',
  'unavailable',
  'not_applicable',
])

export type RunRequestAttributionStatus = z.infer<typeof RunRequestAttributionStatusSchema>

export const RunRequestAttributionFilterSchema = z.enum([
  'valid',
  'degraded',
  'invalid',
  'unavailable',
])

export const TestRunRequestSummarySchema = z.object({
  id: z.string(),
  phase: RunRequestPhaseSchema,
  stage: z.string(),
  sequence: z.number().int(),
  concurrency: z.number().int().nullable(),
  succeeded: z.boolean(),
  gatewayAvailability: GatewayAvailabilityOutcomeSchema,
  statusCode: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  attributionStatus: RunRequestAttributionStatusSchema,
  comparisonGroupId: z.string().nullable(),
  probeEndpoint: z.enum(['gateway', 'mimicai']).nullable(),
  probePurpose: ProbePurposeSchema.nullable(),
  latencyMilliseconds: z.number().nullable(),
  totalDurationMilliseconds: z.number().nullable(),
  mimicaiServiceLatencyMilliseconds: z.number().nullable(),
  gatewayEmptyLatencyMilliseconds: z.number().nullable(),
  gatewayPayloadLatencyMilliseconds: z.number().nullable(),
  gatewayLatencyMilliseconds: z.number().nullable(),
  gatewayDurationMilliseconds: z.number().nullable(),
  generationSpeedLoss: z.number().nullable(),
  throughputSpeedLoss: z.number().nullable(),
})

export type TestRunRequestSummary = z.infer<typeof TestRunRequestSummarySchema>

export const TestRunRequestViewSchema = TestRunRequestSummarySchema.extend({
  runId: z.string(),
  offsetMilliseconds: z.number(),
  startedTime: z.iso.datetime(),
  finishedTime: z.iso.datetime(),
  method: z.string(),
  path: z.string(),
  requestProtocol: ProtocolIdSchema.nullable(),
  responseSource: z.enum(['generated', 'sample', 'emptyTask']).nullable(),
  expectedResponseProtocol: ProtocolIdSchema.nullable(),
  responseProtocol: ProtocolIdSchema.nullable(),
  model: z.string().nullable(),
  streaming: z.boolean(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  totalDurationMilliseconds: z.number(),
  inputUnits: z.number().int().nullable(),
  outputUnits: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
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
  throughputSpeedP50: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
})

export const TurboSummarySchema = z.object({
  enabled: z.boolean(),
  maxStableConcurrency: z.number().int().nullable(),
  peakThroughputSpeed: z.number().nullable(),
  stopReason: z.enum(['request_failure', 'throughput_drop', 'concurrency_limit']).nullable(),
  stages: z.array(TurboStageSchema),
})

export const RunAvailabilitySchema = GatewayAvailabilityCountsSchema

export const RunAvailabilityBucketSchema = RunAvailabilitySchema.extend({
  startTime: z.iso.datetime(),
  label: z.string(),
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
  availability: RunAvailabilitySchema,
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
  probeRequestCount: z.number().int(),
})

export type TestRunBase = z.infer<typeof TestRunBaseSchema>

export const TestRunDetailSchema = TestRunBaseSchema.extend({
  requests: z.array(TestRunRequestViewSchema),
  availabilityBuckets: z.array(RunAvailabilityBucketSchema),
})

export type TestRunDetail = z.infer<typeof TestRunDetailSchema>

export const TestRunListItemSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  requestProtocol: ProtocolIdSchema,
  trigger: ExecutionTriggerSchema,
  status: RunStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  createdTime: z.iso.datetime(),
  errorMessage: z.string().nullable(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  probeRequestCount: z.number().int(),
  conclusion: AttributionConclusionSchema,
  turbo: RunTurboOutcomeSchema.nullable(),
})

export type TestRunListItem = z.infer<typeof TestRunListItemSchema>

export const TestRunFilterSchema = z.object({
  taskId: z.string().trim().min(1).optional(),
  gatewayId: z.string().trim().min(1).optional(),
  status: RunStatusSchema.optional(),
  keyword: z.string().trim().min(1).optional(),
}).strict()

export const TestRunSortKeySchema = z.enum([
  'id',
  'createdTime',
  'startedTime',
  'finishedTime',
  'status',
  'taskName',
  'trigger',
  'requestCount',
])
export type TestRunSortKey = z.infer<typeof TestRunSortKeySchema>

export const QueryTestRunBodySchema = queryParamsSchema(
  TestRunFilterSchema,
  TestRunSortKeySchema,
  { sort: 'optional' },
).strict()

export type QueryTestRunBody = z.infer<typeof QueryTestRunBodySchema>

export const TestRunRequestFilterSchema = z.object({
  keyword: z.string().trim().min(1).optional(),
  phases: z.array(RunRequestPhaseSchema).min(1).max(2).optional(),
  probeEndpoint: z.enum(['gateway', 'mimicai']).optional(),
  probePurpose: ProbePurposeSchema.optional(),
  result: z.enum(['succeeded', 'failed']).optional(),
  attribution: RunRequestAttributionFilterSchema.optional(),
  concurrency: z.number().int().min(1).optional(),
}).strict()

export const TestRunRequestSortKeySchema = z.enum([
  'startedTime',
  'sequence',
  'succeeded',
  'concurrency',
  'latencyMilliseconds',
  'latencyOrProbeDurationMilliseconds',
  'mimicaiServiceLatencyMilliseconds',
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'gatewayLatencyMilliseconds',
  'gatewayDurationMilliseconds',
  'speedLoss',
  'generationSpeedLoss',
  'throughputSpeedLoss',
])

export type TestRunRequestSortKey = z.infer<typeof TestRunRequestSortKeySchema>

export const QueryTestRunRequestBodySchema = queryParamsSchema(
  TestRunRequestFilterSchema,
  TestRunRequestSortKeySchema,
  { sort: 'optional' },
).strict()

export type QueryTestRunRequestBody = z.infer<typeof QueryTestRunRequestBodySchema>

export const RunExportBodySchema = z.object({
  format: z.enum(['markdown', 'csv']),
}).strict()

export type RunExportBody = z.infer<typeof RunExportBodySchema>

export const RunExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
})
