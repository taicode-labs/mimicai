import { z } from 'zod'

export const GatewayAvailabilityOutcomeSchema = z.enum([
  'available',
  'gateway_failed',
  'simulator_unavailable',
  'measurement_invalid',
  'not_sent',
  'interrupted',
  'inconclusive',
  'not_applicable',
])

export const GatewayAvailabilityExcludedByOutcomeSchema = z.object({
  simulatorUnavailable: z.number().int(),
  measurementInvalid: z.number().int(),
  notSent: z.number().int(),
  interrupted: z.number().int(),
  inconclusive: z.number().int(),
})

export const GatewayAvailabilityCountsSchema = z.object({
  total: z.number().int(),
  evaluated: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  excluded: z.number().int(),
  successRate: z.number().nullable(),
  excludedByOutcome: GatewayAvailabilityExcludedByOutcomeSchema,
})

export const MeasurementIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['warning', 'error']),
  message: z.string().optional(),
})

export const ValidityReasonSchema = MeasurementIssueSchema.extend({
  message: z.string(),
})

export const DurationEstimateSchema = z.object({
  estimateMilliseconds: z.number(),
  lowerMilliseconds: z.number().nullable(),
  upperMilliseconds: z.number().nullable(),
  standardErrorMilliseconds: z.number().nullable(),
  confidenceLevel: z.literal(0.95),
  sampleSize: z.number().int(),
  degreesOfFreedom: z.number().nullable(),
})

export const RatioEstimateSchema = z.object({
  estimate: z.number(),
  lower: z.number().nullable(),
  upper: z.number().nullable(),
  standardError: z.number().nullable(),
  confidenceLevel: z.literal(0.95),
  sampleSize: z.number().int(),
  degreesOfFreedom: z.number().nullable(),
})

export const AttributionCountsSchema = z.object({
  formalTotal: z.number().int(),
  formalSuccessful: z.number().int(),
  formalFailed: z.number().int(),
  formalUsable: z.number().int(),
  comparisonTotal: z.number().int(),
  comparisonComplete: z.number().int(),
  gatewayProbeTotal: z.number().int(),
  gatewayProbeSuccessful: z.number().int(),
  gatewayProbeFailed: z.number().int(),
  mimicaiProbeTotal: z.number().int(),
  mimicaiProbeSuccessful: z.number().int(),
  mimicaiProbeFailed: z.number().int(),
})

export const AttributionComparisonCountsSchema = z.object({
  total: z.number().int(),
  complete: z.number().int(),
})

export const AttributionProbeCountsSchema = z.object({
  gatewayTotal: z.number().int(),
  gatewaySuccessful: z.number().int(),
  gatewayFailed: z.number().int(),
  mimicaiTotal: z.number().int(),
  mimicaiSuccessful: z.number().int(),
  mimicaiFailed: z.number().int(),
})

export const AttributionResultSchema = z.object({
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string(),
  computedTime: z.iso.datetime(),
  counts: AttributionCountsSchema,
  mimicaiServiceLatency: DurationEstimateSchema.nullable(),
  gatewayEmptyLatency: DurationEstimateSchema.nullable(),
  gatewayPayloadLatency: DurationEstimateSchema.nullable(),
  gatewayLatency: DurationEstimateSchema.nullable(),
  gatewayDuration: DurationEstimateSchema.nullable(),
  speedLoss: z.object({
    generation: RatioEstimateSchema.nullable(),
    throughput: RatioEstimateSchema.nullable(),
  }),
})

export const MeasurementUnitContextSchema = z.object({
  phase: z.enum(['formal', 'monitor']),
  stage: z.string(),
  concurrency: z.number().int().nullable(),
  connectionMode: z.string(),
  protocol: z.string(),
  method: z.string(),
  path: z.string(),
  streaming: z.boolean(),
  requestDigest: z.string(),
})

export const InstrumentHealthMetricsSchema = z.object({
  eventLoopDelayMilliseconds: z.number().nullable(),
  timerDriftMilliseconds: z.number().nullable(),
  writeLatencyMilliseconds: z.number().nullable(),
  queueDepth: z.number().nullable(),
  queueCapacity: z.number().nullable(),
  queueOverflowCount: z.number().int(),
  queueDroppedCount: z.number().int(),
  writeFailureCount: z.number().int(),
  instrumentBufferOverflowCount: z.number().int(),
  instrumentBufferDroppedCount: z.number().int(),
  memoryUsedRatio: z.number().nullable(),
  cpuPercent: z.number().nullable(),
})

export const InstrumentHealthResultSchema = z.object({
  policyVersion: z.string(),
  validity: z.enum(['valid', 'degraded', 'invalid']),
  issues: z.array(MeasurementIssueSchema).readonly(),
  sampleCount: z.number().int(),
  metrics: InstrumentHealthMetricsSchema,
})

export const ObservationAttributionUnitSchema = z.object({
  key: z.string(),
  context: MeasurementUnitContextSchema.nullable(),
  result: AttributionResultSchema,
  instrumentHealth: InstrumentHealthResultSchema,
})

export const AttributedObservationSchema = z.object({
  unitKey: z.string(),
  comparisonGroupId: z.string().nullable(),
  plannedLatencyMilliseconds: z.number().nullable(),
  plannedGenerationSpeed: z.number().nullable(),
  plannedThroughputSpeed: z.number().nullable(),
  mimicaiServiceLatencyMilliseconds: z.number().nullable(),
  gatewayEmptyLatencyMilliseconds: z.number().nullable(),
  gatewayPayloadLatencyMilliseconds: z.number().nullable(),
  gatewayLatencyMilliseconds: z.number().nullable(),
  gatewayDurationMilliseconds: z.number().nullable(),
  generationSpeedLoss: z.number().nullable(),
  throughputSpeedLoss: z.number().nullable(),
  planAssociationValid: z.boolean(),
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string(),
})

export const DurationDistributionSchema = z.object({
  sampleSize: z.number().int(),
  averageMilliseconds: z.number().nullable(),
  p50Milliseconds: z.number().nullable(),
  p90Milliseconds: z.number().nullable(),
  p95Milliseconds: z.number().nullable(),
  p99Milliseconds: z.number().nullable(),
})

export const RatioDistributionSchema = z.object({
  sampleSize: z.number().int(),
  average: z.number().nullable(),
  p50: z.number().nullable(),
  p90: z.number().nullable(),
  p95: z.number().nullable(),
  p99: z.number().nullable(),
})

export const AttributionPlanSummarySchema = z.object({
  sampleSize: z.number().int(),
  latencyAverageMilliseconds: z.number().nullable(),
  generationSpeedAverage: z.number().nullable(),
  throughputSpeedAverage: z.number().nullable(),
})

export const AttributionUnitSelectionSchema = z.enum([
  'single_unit',
  'highest_valid_concurrency',
  'highest_degraded_concurrency',
  'highest_invalid_concurrency',
  'no_units',
])

export const AttributionPrimaryUnitSchema = z.object({
  key: z.string(),
  stage: z.string().nullable(),
  concurrency: z.number().int().nullable(),
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  counts: AttributionCountsSchema,
  mimicaiServiceLatency: DurationEstimateSchema.nullable(),
  gatewayEmptyLatency: DurationEstimateSchema.nullable(),
  gatewayPayloadLatency: DurationEstimateSchema.nullable(),
  gatewayLatency: DurationEstimateSchema.nullable(),
  gatewayDuration: DurationEstimateSchema.nullable(),
  generationSpeedLoss: RatioEstimateSchema.nullable(),
  throughputSpeedLoss: RatioEstimateSchema.nullable(),
})

export const AttributionConclusionSchema = z.object({
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  overallValidity: z.enum(['valid', 'degraded', 'invalid']),
  overallValidityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string().nullable(),
  selection: AttributionUnitSelectionSchema,
  primaryUnit: AttributionPrimaryUnitSchema.nullable(),
  formal: z.object({
    total: z.number().int(),
    successful: z.number().int(),
    failed: z.number().int(),
    usable: z.number().int(),
    failureRate: z.number().nullable(),
  }),
  units: z.object({
    total: z.number().int(),
    valid: z.number().int(),
    degraded: z.number().int(),
    invalid: z.number().int(),
  }),
})

export const AttributionSummarySchema = z.object({
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string().nullable(),
  units: z.array(ObservationAttributionUnitSchema).readonly(),
  conclusion: AttributionConclusionSchema,
  comparisons: AttributionComparisonCountsSchema,
  probes: AttributionProbeCountsSchema,
  mimicaiServiceLatency: DurationDistributionSchema,
  gatewayEmptyLatency: DurationDistributionSchema,
  gatewayPayloadLatency: DurationDistributionSchema,
  gatewayLatency: DurationDistributionSchema,
  gatewayDuration: DurationDistributionSchema,
  generationSpeedLoss: RatioDistributionSchema,
  throughputSpeedLoss: RatioDistributionSchema,
  plan: AttributionPlanSummarySchema,
})
