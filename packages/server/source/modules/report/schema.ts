import { ExecutionTriggerSchema } from '@modules/execution'
import {
  AttributedObservationSchema,
  AttributionConclusionSchema,
  AttributionSummarySchema,
  GatewayAvailabilityCountsSchema,
  GatewayAvailabilityOutcomeSchema,
} from '@modules/measurement'
import { ProbePurposeSchema } from '@modules/observation'
import { TEST_EXECUTION_REQUEST_PHASES } from '@modules/report/summary'
import {
  ExecutionStatusSchema,
  TestExecutionEnvironmentSchema,
  TestExecutionTurboOutcomeSchema,
} from '@modules/runner/schema'
import { TestSpecificationViewSchema } from '@modules/specification'
import { ProtocolIdSchema } from '@root/protocols'
import { createQueryParamsSchema } from '@taicode/common-server'
import { z } from 'zod'

export const TestExecutionRequestPhaseSchema = z.enum(TEST_EXECUTION_REQUEST_PHASES)

export const TestExecutionRequestAttributionStatusSchema = z.enum([
  'valid',
  'degraded',
  'invalid',
  'unavailable',
  'not_applicable',
])

export type TestExecutionRequestAttributionStatus = z.infer<typeof TestExecutionRequestAttributionStatusSchema>

export const TestExecutionRequestAttributionFilterSchema = z.enum([
  'valid',
  'degraded',
  'invalid',
  'unavailable',
])

export const TestExecutionRequestSummarySchema = z.object({
  id: z.string(),
  phase: TestExecutionRequestPhaseSchema,
  stage: z.string(),
  sequence: z.number().int(),
  concurrency: z.number().int().nullable(),
  succeeded: z.boolean(),
  gatewayAvailability: GatewayAvailabilityOutcomeSchema,
  statusCode: z.number().int().nullable(),
  errorCode: z.string().nullable(),
  attributionStatus: TestExecutionRequestAttributionStatusSchema,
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

export type TestExecutionRequestSummary = z.infer<typeof TestExecutionRequestSummarySchema>

export const TestExecutionRequestViewSchema = TestExecutionRequestSummarySchema.extend({
  executionId: z.string(),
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

export type TestExecutionRequestView = z.infer<typeof TestExecutionRequestViewSchema>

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

export const TestExecutionAvailabilitySchema = GatewayAvailabilityCountsSchema

export const TestExecutionAvailabilityBucketSchema = TestExecutionAvailabilitySchema.extend({
  startTime: z.iso.datetime(),
  label: z.string(),
})

export const TestExecutionSummarySchema = z.object({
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
  availability: TestExecutionAvailabilitySchema,
  attribution: AttributionSummarySchema,
  turbo: TurboSummarySchema.nullable(),
})

export type TestExecutionSummary = z.infer<typeof TestExecutionSummarySchema>

export const TestExecutionBaseSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  trigger: ExecutionTriggerSchema,
  status: ExecutionStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  environment: TestExecutionEnvironmentSchema,
  testSpecification: TestSpecificationViewSchema,
  summary: TestExecutionSummarySchema,
  errorMessage: z.string().nullable(),
  createdTime: z.iso.datetime(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  probeRequestCount: z.number().int(),
})

export type TestExecutionBase = z.infer<typeof TestExecutionBaseSchema>

export const TestExecutionDetailSchema = TestExecutionBaseSchema.extend({
  requests: z.array(TestExecutionRequestViewSchema),
  availabilityBuckets: z.array(TestExecutionAvailabilityBucketSchema),
})

export type TestExecutionDetail = z.infer<typeof TestExecutionDetailSchema>

export const TestExecutionListItemSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  taskName: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  requestProtocol: ProtocolIdSchema,
  trigger: ExecutionTriggerSchema,
  status: ExecutionStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  createdTime: z.iso.datetime(),
  errorMessage: z.string().nullable(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  probeRequestCount: z.number().int(),
  conclusion: AttributionConclusionSchema,
  turbo: TestExecutionTurboOutcomeSchema.nullable(),
})

export type TestExecutionListItem = z.infer<typeof TestExecutionListItemSchema>

export const TestExecutionFilterSchema = z.object({
  taskId: z.string().trim().min(1).optional(),
  gatewayId: z.string().trim().min(1).optional(),
  status: ExecutionStatusSchema.optional(),
  keyword: z.string().trim().min(1).optional(),
}).strict()

export const TestExecutionSortKeySchema = z.enum([
  'id',
  'createdTime',
  'startedTime',
  'finishedTime',
  'status',
  'taskName',
  'trigger',
  'requestCount',
])
export type TestExecutionSortKey = z.infer<typeof TestExecutionSortKeySchema>

export const QueryTestExecutionBodySchema = createQueryParamsSchema(
  TestExecutionFilterSchema,
  TestExecutionSortKeySchema,
  { sort: 'optional' },
).strict()

export type QueryTestExecutionBody = z.infer<typeof QueryTestExecutionBodySchema>

export const TestExecutionRequestFilterSchema = z.object({
  keyword: z.string().trim().min(1).optional(),
  phases: z.array(TestExecutionRequestPhaseSchema).min(1).max(2).optional(),
  probeEndpoint: z.enum(['gateway', 'mimicai']).optional(),
  probePurpose: ProbePurposeSchema.optional(),
  result: z.enum(['succeeded', 'failed']).optional(),
  attribution: TestExecutionRequestAttributionFilterSchema.optional(),
  concurrency: z.number().int().min(1).optional(),
}).strict()

export const TestExecutionRequestSortKeySchema = z.enum([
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

export type TestExecutionRequestSortKey = z.infer<typeof TestExecutionRequestSortKeySchema>

export const QueryTestExecutionRequestBodySchema = createQueryParamsSchema(
  TestExecutionRequestFilterSchema,
  TestExecutionRequestSortKeySchema,
  { sort: 'optional' },
).strict()

export type QueryTestExecutionRequestBody = z.infer<typeof QueryTestExecutionRequestBodySchema>

export const TestExecutionExportBodySchema = z.object({
  format: z.enum(['markdown', 'csv']),
}).strict()

export type TestExecutionExportBody = z.infer<typeof TestExecutionExportBodySchema>

export const TestExecutionExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
})
