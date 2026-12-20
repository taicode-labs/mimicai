import { RECOMMENDED_STARTUP_COMPARISON_GROUPS } from '@modules/measurement'
import { z } from 'zod'

export const DEFAULT_STARTUP_COMPARISON_GROUP_COUNT = RECOMMENDED_STARTUP_COMPARISON_GROUPS

export const ResponseSourceSchema = z.enum(['generated', 'sample'])
export type ResponseSource = z.infer<typeof ResponseSourceSchema>

/**
 * 协议相关的请求配置。新增协议可以在这里扩展字段，而无需调整数据库表结构。
 */
export const ExperimentRequestConfigurationSchema = z.object({
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).nullable(),
}).strict()

export type ExperimentRequestConfiguration = z.infer<typeof ExperimentRequestConfigurationSchema>

/**
 * 协议无关的执行策略，包含负载、连接方式和超时。
 */
export const ExperimentExecutionConfigurationSchema = z.object({
  concurrency: z.number().int().min(1).max(200),
  turbo: z.boolean(),
  requestsPerStage: z.number().int().min(1).max(20_000),
  timeoutMilliseconds: z.number().int().min(1000).max(600_000),
  connectionMode: z.literal('fresh-connection'),
}).strict()

export type ExperimentExecutionConfiguration = z.infer<typeof ExperimentExecutionConfigurationSchema>

/**
 * 协议无关的测量配置，包含模拟节奏与启动链路预检组数。
 * 每批正式请求发送前都会固定并发执行一组经目标网关空任务探测与 MimicAI 自测探测。
 */
export const ExperimentMeasurementConfigurationSchema = z.object({
  timingPresetId: z.string().nullable(),
  timingPresetName: z.string().nullable(),
  expectedLatencyMilliseconds: z.number().min(0).max(600_000),
  expectedLatencyJitter: z.number().min(0).max(1),
  expectedGenerationSpeed: z.number().positive().max(100_000),
  expectedGenerationSpeedJitter: z.number().min(0).max(1),
  startupComparisonGroupCount: z.number().int().min(0).max(200),
}).strict()

export type ExperimentMeasurementConfiguration = z.infer<typeof ExperimentMeasurementConfigurationSchema>

const ExperimentSpecificationDefinitionObjectSchema = z.object({
  gatewayEndpointId: z.string().min(1),
  requestDatasetRevisionId: z.string().min(1).nullable(),
  responseSource: ResponseSourceSchema,
  responseSampleId: z.string().min(1).nullable(),
  requestConfiguration: ExperimentRequestConfigurationSchema,
  executionConfiguration: ExperimentExecutionConfigurationSchema,
  measurementConfiguration: ExperimentMeasurementConfigurationSchema,
}).strict()

export const ExperimentSpecificationDefinitionSchema = ExperimentSpecificationDefinitionObjectSchema.superRefine((value, context) => {
  if (value.responseSource === 'generated' && value.responseSampleId !== null) {
    context.addIssue({
      code: 'custom',
      path: ['responseSampleId'],
      message: '自动生成响应时不能指定响应样本',
    })
  }
  if (value.responseSource === 'sample' && value.responseSampleId === null) {
    context.addIssue({
      code: 'custom',
      path: ['responseSampleId'],
      message: '指定响应样本时必须提供样本 ID',
    })
  }
})

export type ExperimentSpecificationDefinition = z.infer<typeof ExperimentSpecificationDefinitionSchema>

export const ExperimentRequestConfigurationInputSchema = z.object({
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).nullable().optional(),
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
  startupComparisonGroupCount: z.number().int().min(0).max(200).optional(),
}).strict()

export const ExperimentSpecificationInputSchema = z.object({
  gatewayEndpointId: z.string().min(1),
  requestDatasetRevisionId: z.string().min(1).nullable().optional(),
  responseSource: ResponseSourceSchema.optional(),
  responseSampleId: z.string().min(1).nullable().optional(),
  requestConfiguration: ExperimentRequestConfigurationInputSchema,
  executionConfiguration: ExperimentExecutionConfigurationInputSchema.optional(),
  measurementConfiguration: ExperimentMeasurementConfigurationInputSchema.optional(),
}).strict()

export type ExperimentSpecificationInput = z.infer<typeof ExperimentSpecificationInputSchema>

export const ExperimentRequestConfigurationPatchSchema = z.object({
  model: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().max(20_000).nullable().optional(),
}).strict()

export const ExperimentSpecificationPatchSchema = z.object({
  gatewayEndpointId: z.string().min(1).optional(),
  requestDatasetRevisionId: z.string().min(1).nullable().optional(),
  responseSource: ResponseSourceSchema.optional(),
  responseSampleId: z.string().min(1).nullable().optional(),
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

export const ExperimentResponseSampleViewSchema = z.object({
  id: z.string(),
  datasetRevisionId: z.string(),
  datasetName: z.string(),
  datasetVersion: z.string(),
  protocol: z.string(),
  sequence: z.number().int(),
  requestPath: z.string(),
  responseStatus: z.number().int(),
  streaming: z.boolean(),
  responseBytes: z.number().int(),
  outputUnits: z.number().int().nullable(),
})

export type ExperimentResponseSampleView = z.infer<typeof ExperimentResponseSampleViewSchema>

export const ExperimentSpecificationViewSchema = z.object({
  id: z.string(),
  lineageId: z.string(),
  digest: z.string(),
  version: z.number().int(),
  requestConfiguration: ExperimentRequestConfigurationSchema,
  executionConfiguration: ExperimentExecutionConfigurationSchema,
  measurementConfiguration: ExperimentMeasurementConfigurationSchema,
  gatewayEndpoint: ExperimentGatewayEndpointViewSchema,
  requestDatasetRevision: ExperimentDatasetRevisionViewSchema.nullable(),
  responseSource: ResponseSourceSchema,
  responseSample: ExperimentResponseSampleViewSchema.nullable(),
  resolvedPath: z.string(),
  createdTime: z.iso.datetime(),
})

export type ExperimentSpecificationView = z.infer<typeof ExperimentSpecificationViewSchema>
