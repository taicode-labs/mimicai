import { ExecutionTriggerSchema } from '@modules/execution'
import {
  AttributedObservationSchema,
  AttributionConclusionSchema,
  AttributionSummarySchema,
  GatewayAvailabilityCountsSchema,
  GatewayAvailabilityOutcomeSchema,
} from '@modules/measurement'
import {
  MONITOR_SAMPLE_PHASES,
} from '@modules/monitor/stats'
import { ProbePurposeSchema } from '@modules/observation'
import {
  TestSpecificationInputSchema,
  TestSpecificationPatchSchema,
  TestSpecificationViewSchema,
} from '@modules/specification'
import { ProtocolIdSchema } from '@root/protocols'
import { createQueryParamsSchema } from '@taicode/common-server'
import { z } from 'zod'

const MonitorEditableShape = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  testSpecification: TestSpecificationInputSchema,
  intervalMilliseconds: z.number().int().min(1000).max(86_400_000).optional(),
  windowDays: z.number().int().min(1).max(365).optional(),
  enabled: z.boolean().optional(),
}

export const CreateMonitorBodySchema = z.object(MonitorEditableShape).strict()
export type CreateMonitorBody = z.infer<typeof CreateMonitorBodySchema>

export const UpdateMonitorBodySchema = z.object({
  name: MonitorEditableShape.name.optional(),
  description: MonitorEditableShape.description,
  testSpecification: TestSpecificationPatchSchema.optional(),
  intervalMilliseconds: MonitorEditableShape.intervalMilliseconds,
  windowDays: MonitorEditableShape.windowDays,
  enabled: MonitorEditableShape.enabled,
}).strict()
export type UpdateMonitorBody = z.infer<typeof UpdateMonitorBodySchema>

export const MonitorViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  builtIn: z.boolean(),
  description: z.string().nullable(),
  intervalMilliseconds: z.number().int(),
  windowDays: z.number().int(),
  enabled: z.boolean(),
  nextSampleTime: z.iso.datetime().nullable(),
  lastSampleTime: z.iso.datetime().nullable(),
  lastStatus: z.enum(['Success', 'Failed', 'Error']).nullable(),
  lastErrorCode: z.string().nullable(),
  testSpecification: TestSpecificationViewSchema,
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})
export type MonitorView = z.infer<typeof MonitorViewSchema>

export const MonitorAvailabilitySchema = GatewayAvailabilityCountsSchema

export const MonitorWindowSummarySchema = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  successRate: z.number(),
  availability: MonitorAvailabilitySchema,
  gatewayProbeCount: z.number().int(),
  gatewayProbeSuccess: z.number().int(),
  mimicaiProbeCount: z.number().int(),
  mimicaiProbeSuccess: z.number().int(),
  latencyAverageMilliseconds: z.number().nullable(),
  latencyP50Milliseconds: z.number().nullable(),
  latencyP95Milliseconds: z.number().nullable(),
  totalDurationAverageMilliseconds: z.number().nullable(),
  totalDurationP50Milliseconds: z.number().nullable(),
  totalDurationP95Milliseconds: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
  generationSpeedP50: z.number().nullable(),
  throughputSpeedAverage: z.number().nullable(),
  throughputSpeedP50: z.number().nullable(),
  inputUnits: z.number().int(),
  outputUnits: z.number().int(),
  totalUnits: z.number().int(),
  requestSize: z.number(),
  responseSize: z.number(),
  attribution: AttributionSummarySchema,
})

export const MonitorCoverageGapSchema = z.object({
  startTime: z.iso.datetime(),
  endTime: z.iso.datetime(),
  reason: z.string(),
  errorCode: z.string().nullable(),
})

export const MonitorCoverageSchema = z.object({
  expected: z.number().int(),
  observed: z.number().int(),
  manual: z.number().int(),
  missed: z.number().int(),
  rate: z.number().nullable(),
  gaps: z.array(MonitorCoverageGapSchema),
})
export type MonitorCoverage = z.infer<typeof MonitorCoverageSchema>

export const MonitorTrendBucketSchema = z.object({
  startTime: z.iso.datetime(),
  endTime: z.iso.datetime(),
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  availability: MonitorAvailabilitySchema,
  validity: z.enum(['valid', 'degraded', 'invalid']),
  mimicaiServiceLatencyMilliseconds: z.number().nullable(),
  gatewayEmptyLatencyMilliseconds: z.number().nullable(),
  gatewayLatencyMilliseconds: z.number().nullable(),
  gatewayDurationMilliseconds: z.number().nullable(),
  generationSpeedLoss: z.number().nullable(),
  throughputSpeedLoss: z.number().nullable(),
})
export type MonitorTrendBucket = z.infer<typeof MonitorTrendBucketSchema>

export const MonitorListItemSchema = MonitorViewSchema.extend({
  analysisWindowDays: z.number().int(),
  analysisComputedTime: z.iso.datetime(),
  summary: MonitorWindowSummarySchema,
  conclusion: AttributionConclusionSchema,
  coverage: MonitorCoverageSchema,
  trend: z.array(MonitorTrendBucketSchema),
})
export type MonitorListItem = z.infer<typeof MonitorListItemSchema>

export const MonitorBucketSchema = z.object({
  startTime: z.iso.datetime(),
  endTime: z.iso.datetime(),
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  successRate: z.number(),
  availability: MonitorAvailabilitySchema,
  gatewayProbeCount: z.number().int(),
  gatewayProbeSuccess: z.number().int(),
  mimicaiProbeCount: z.number().int(),
  mimicaiProbeSuccess: z.number().int(),
  latencyAverageMilliseconds: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
  throughputSpeedAverage: z.number().nullable(),
  attribution: AttributionSummarySchema,
})
export type MonitorBucket = z.infer<typeof MonitorBucketSchema>

export const MonitorErrorCountSchema = z.object({
  code: z.string(),
  count: z.number().int(),
})
export type MonitorErrorCount = z.infer<typeof MonitorErrorCountSchema>

export const MonitorSampleAttributionStatusSchema = z.enum([
  'valid',
  'degraded',
  'invalid',
  'unavailable',
  'not_applicable',
])
export type MonitorSampleAttributionStatus = z.infer<typeof MonitorSampleAttributionStatusSchema>

export const MonitorSampleSummarySchema = z.object({
  id: z.string(),
  monitorId: z.string(),
  phase: z.enum(MONITOR_SAMPLE_PHASES),
  stage: z.string(),
  trigger: ExecutionTriggerSchema,
  sequence: z.number().int(),
  sampleSequence: z.number().int().nullable(),
  scheduledTime: z.iso.datetime(),
  startedTime: z.iso.datetime(),
  finishedTime: z.iso.datetime(),
  method: z.string(),
  path: z.string(),
  requestProtocol: ProtocolIdSchema,
  responseSource: z.enum(['generated', 'sample', 'emptyTask']).nullable(),
  expectedResponseProtocol: ProtocolIdSchema.nullable(),
  responseProtocol: ProtocolIdSchema.nullable(),
  model: z.string(),
  streaming: z.boolean(),
  comparisonGroupId: z.string().nullable(),
  probeEndpoint: z.enum(['gateway', 'mimicai']).nullable(),
  probePurpose: ProbePurposeSchema.nullable(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  statusCode: z.number().int().nullable(),
  succeeded: z.boolean(),
  gatewayAvailability: GatewayAvailabilityOutcomeSchema,
  latencyMilliseconds: z.number().nullable(),
  totalDurationMilliseconds: z.number(),
  inputUnits: z.number().int().nullable(),
  outputUnits: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  errorCode: z.string().nullable(),
  attributionStatus: MonitorSampleAttributionStatusSchema,
  mimicaiServiceLatencyMilliseconds: z.number().nullable(),
  gatewayEmptyLatencyMilliseconds: z.number().nullable(),
  gatewayPayloadLatencyMilliseconds: z.number().nullable(),
  gatewayLatencyMilliseconds: z.number().nullable(),
  gatewayDurationMilliseconds: z.number().nullable(),
  generationSpeedLoss: z.number().nullable(),
  throughputSpeedLoss: z.number().nullable(),
})
export type MonitorSampleSummary = z.infer<typeof MonitorSampleSummarySchema>

export const MonitorSampleViewSchema = MonitorSampleSummarySchema.extend({
  attribution: AttributedObservationSchema.nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
})
export type MonitorSampleView = z.infer<typeof MonitorSampleViewSchema>

export const MonitorSampleFilterSchema = z.object({
  keyword: z.string().trim().min(1).optional(),
  phases: z.array(z.enum(MONITOR_SAMPLE_PHASES)).min(1).max(2).optional(),
  probeEndpoint: z.enum(['gateway', 'mimicai']).optional(),
  probePurpose: ProbePurposeSchema.optional(),
  result: z.enum(['succeeded', 'failed']).optional(),
  attribution: z.enum(['valid', 'degraded', 'invalid', 'unavailable']).optional(),
}).strict()

export const MonitorSampleSortKeySchema = z.enum([
  'startedTime',
  'sequence',
  'succeeded',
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
export type MonitorSampleSortKey = z.infer<typeof MonitorSampleSortKeySchema>

export const QueryMonitorSampleBodySchema = createQueryParamsSchema(
  MonitorSampleFilterSchema,
  MonitorSampleSortKeySchema,
  { sort: 'optional' },
).strict()
export type QueryMonitorSampleBody = z.infer<typeof QueryMonitorSampleBodySchema>

export const MonitorExportBodySchema = z.object({
  format: z.enum(['markdown', 'csv']),
}).strict()
export type MonitorExportBody = z.infer<typeof MonitorExportBodySchema>

export const MonitorExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
})

export const MonitorDetailSchema = MonitorViewSchema.extend({
  analysisWindowDays: z.number().int(),
  analysisComputedTime: z.iso.datetime(),
  retentionDays: z.number().int(),
  summary: MonitorWindowSummarySchema,
  buckets: z.array(MonitorBucketSchema),
  errors: z.array(MonitorErrorCountSchema),
})
export type MonitorDetail = z.infer<typeof MonitorDetailSchema>
