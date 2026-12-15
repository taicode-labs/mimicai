import { z } from 'zod'

export const MeasurementIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['warning', 'error']),
  message: z.string().optional(),
})

export const ValidityReasonSchema = MeasurementIssueSchema.extend({
  message: z.string(),
})

export const DurationEstimateSchema = z.object({
  estimateMs: z.number(),
  lowerMs: z.number().nullable(),
  upperMs: z.number().nullable(),
  standardErrorMs: z.number().nullable(),
  confidenceLevel: z.literal(0.95),
  sampleSize: z.number().int(),
  baselineSampleSize: z.number().int(),
  baselineMeanMs: z.number().nullable(),
  baselineDispersionMs: z.number().nullable(),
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

export const AttributionResultSchema = z.object({
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string(),
  computedAt: z.iso.datetime(),
  counts: z.object({
    formalTotal: z.number().int(),
    formalSuccessful: z.number().int(),
    formalFailed: z.number().int(),
    formalUsable: z.number().int(),
    baselineTotal: z.number().int(),
    baselineSuccessful: z.number().int(),
    baselineFailed: z.number().int(),
    baselineUsable: z.number().int(),
  }),
  gatewayLatency: DurationEstimateSchema.nullable(),
  speedLoss: z.object({
    generation: RatioEstimateSchema.nullable(),
    throughput: RatioEstimateSchema.nullable(),
  }),
})

export const ExperimentUnitContextSchema = z.object({
  phase: z.enum(['warmup', 'formal', 'monitor']),
  stage: z.string(),
  concurrency: z.number().int().nullable(),
  connectionMode: z.string(),
  protocol: z.string(),
  method: z.string(),
  path: z.string(),
  streaming: z.boolean(),
  requestShapeDigest: z.string(),
})

export const ObservationAttributionUnitSchema = z.object({
  key: z.string(),
  context: ExperimentUnitContextSchema.nullable(),
  result: AttributionResultSchema,
})

export const AttributedObservationSchema = z.object({
  unitKey: z.string(),
  plannedLatencyMs: z.number().nullable(),
  plannedGenerationSpeed: z.number().nullable(),
  plannedThroughputSpeed: z.number().nullable(),
  baselineMeanMs: z.number().nullable(),
  gatewayLatencyMs: z.number().nullable(),
  generationSpeedLoss: z.number().nullable(),
  throughputSpeedLoss: z.number().nullable(),
  planAssociationValid: z.boolean(),
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string(),
})

export const DurationDistributionSchema = z.object({
  sampleSize: z.number().int(),
  averageMs: z.number().nullable(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
})

export const RatioDistributionSchema = z.object({
  sampleSize: z.number().int(),
  average: z.number().nullable(),
  p50: z.number().nullable(),
  p95: z.number().nullable(),
})

export const AttributionPlanSummarySchema = z.object({
  sampleSize: z.number().int(),
  latencyAvgMs: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
  throughputSpeedAvg: z.number().nullable(),
})

export const AttributionSummarySchema = z.object({
  validity: z.enum(['valid', 'degraded', 'invalid']),
  validityReasons: z.array(ValidityReasonSchema).readonly(),
  methodologyVersion: z.string().nullable(),
  units: z.array(ObservationAttributionUnitSchema).readonly(),
  gatewayLatency: DurationDistributionSchema,
  generationSpeedLoss: RatioDistributionSchema,
  throughputSpeedLoss: RatioDistributionSchema,
  plan: AttributionPlanSummarySchema,
})
