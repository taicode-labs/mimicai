import { RECOMMENDED_BASELINE_SAMPLES } from '@modules/measurement'
import { z } from 'zod'

export const DEFAULT_BASELINE_REQUESTS = RECOMMENDED_BASELINE_SAMPLES
export const DEFAULT_PROBE_REQUESTS_PER_BATCH = 1

/**
 * 协议相关的请求配置。新增协议可以在这里扩展字段，而无需调整数据库表结构。
 */
export const ExperimentRequestConfigurationSchema = z.object({
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).nullable(),
  streaming: z.boolean(),
}).strict()

export type ExperimentRequestConfiguration = z.infer<typeof ExperimentRequestConfigurationSchema>

/**
 * 协议无关的执行策略，包含负载、预热、连接方式和超时。
 */
export const ExperimentExecutionConfigurationSchema = z.object({
  concurrency: z.number().int().min(1).max(200),
  turbo: z.boolean(),
  requestsPerStage: z.number().int().min(1).max(20_000),
  warmupRequests: z.number().int().min(0).max(2000),
  timeoutMilliseconds: z.number().int().min(1000).max(600_000),
  connectionMode: z.literal('shared-agent'),
}).strict()

export type ExperimentExecutionConfiguration = z.infer<typeof ExperimentExecutionConfigurationSchema>

/**
 * 协议无关的测量配置，包含模拟节奏、基础探测与归因输入约束。
 */
export const ExperimentMeasurementConfigurationSchema = z.object({
  timingPresetId: z.string().nullable(),
  timingPresetName: z.string().nullable(),
  expectedLatencyMilliseconds: z.number().min(0).max(600_000),
  expectedLatencyJitter: z.number().min(0).max(1),
  expectedGenerationSpeed: z.number().positive().max(100_000),
  expectedGenerationSpeedJitter: z.number().min(0).max(1),
  baselineRequests: z.number().int().min(0).max(200),
  probeRequestsPerBatch: z.number().int().min(0).max(20),
}).strict()

export type ExperimentMeasurementConfiguration = z.infer<typeof ExperimentMeasurementConfigurationSchema>

export const ExperimentSpecificationDefinitionSchema = z.object({
  gatewayEndpointId: z.string().min(1),
  datasetRevisionId: z.string().min(1).nullable(),
  requestConfiguration: ExperimentRequestConfigurationSchema,
  executionConfiguration: ExperimentExecutionConfigurationSchema,
  measurementConfiguration: ExperimentMeasurementConfigurationSchema,
}).strict()

export type ExperimentSpecificationDefinition = z.infer<typeof ExperimentSpecificationDefinitionSchema>

export const ExperimentRequestConfigurationInputSchema = z.object({
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).nullable().optional(),
  streaming: z.boolean().optional(),
}).strict()

export const ExperimentExecutionConfigurationInputSchema = ExperimentExecutionConfigurationSchema
  .partial()
  .strict()

export const ExperimentMeasurementConfigurationInputSchema = z.object({
  timingPresetId: z.string().min(1).nullable().optional(),
  expectedLatencyMilliseconds: z.number().min(0).max(600_000).optional(),
  expectedLatencyJitter: z.number().min(0).max(1).optional(),
  expectedGenerationSpeed: z.number().positive().max(100_000).optional(),
  expectedGenerationSpeedJitter: z.number().min(0).max(1).optional(),
  baselineRequests: z.number().int().min(0).max(200).optional(),
  probeRequestsPerBatch: z.number().int().min(0).max(20).optional(),
}).strict()

export const ExperimentSpecificationInputSchema = z.object({
  gatewayEndpointId: z.string().min(1),
  datasetRevisionId: z.string().min(1).nullable().optional(),
  requestConfiguration: ExperimentRequestConfigurationInputSchema,
  executionConfiguration: ExperimentExecutionConfigurationInputSchema.optional(),
  measurementConfiguration: ExperimentMeasurementConfigurationInputSchema.optional(),
}).strict()

export type ExperimentSpecificationInput = z.infer<typeof ExperimentSpecificationInputSchema>

export const ExperimentRequestConfigurationPatchSchema = z.object({
  model: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().max(20_000).nullable().optional(),
  streaming: z.boolean().optional(),
}).strict()

export const ExperimentSpecificationPatchSchema = z.object({
  gatewayEndpointId: z.string().min(1).optional(),
  datasetRevisionId: z.string().min(1).nullable().optional(),
  requestConfiguration: ExperimentRequestConfigurationPatchSchema.optional(),
  executionConfiguration: ExperimentExecutionConfigurationInputSchema.optional(),
  measurementConfiguration: ExperimentMeasurementConfigurationInputSchema.optional(),
}).strict()

export type ExperimentSpecificationPatch = z.infer<typeof ExperimentSpecificationPatchSchema>

export const ExperimentSpecificationSnapshotSchema = ExperimentSpecificationDefinitionSchema.extend({
  id: z.string(),
  lineageId: z.string(),
  digest: z.string(),
  version: z.number().int(),
  createdTime: z.iso.datetime(),
})

export type ExperimentSpecificationSnapshot = z.infer<typeof ExperimentSpecificationSnapshotSchema>

export const ExperimentGatewayEndpointViewSchema = z.object({
  id: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  protocol: z.string(),
})
export type ExperimentGatewayEndpointView = z.infer<typeof ExperimentGatewayEndpointViewSchema>

export const ExperimentDatasetRevisionViewSchema = z.object({
  id: z.string(),
  datasetId: z.string(),
  datasetName: z.string(),
  revisionNumber: z.number().int(),
  version: z.string(),
  protocol: z.string(),
  requestPath: z.string().nullable(),
})
export type ExperimentDatasetRevisionView = z.infer<typeof ExperimentDatasetRevisionViewSchema>

export const ExperimentSpecificationViewSchema = z.object({
  id: z.string(),
  lineageId: z.string(),
  digest: z.string(),
  version: z.number().int(),
  requestConfiguration: ExperimentRequestConfigurationSchema,
  executionConfiguration: ExperimentExecutionConfigurationSchema,
  measurementConfiguration: ExperimentMeasurementConfigurationSchema,
  gatewayEndpoint: ExperimentGatewayEndpointViewSchema,
  datasetRevision: ExperimentDatasetRevisionViewSchema.nullable(),
  resolvedPath: z.string(),
  createdTime: z.iso.datetime(),
})

export type ExperimentSpecificationView = z.infer<typeof ExperimentSpecificationViewSchema>
