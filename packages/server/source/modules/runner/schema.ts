import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const ExecutionStatusSchema = z.enum(['Pending', 'Running', 'Success', 'Failed', 'Cancelled'])
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>

export const TestExecutionTurboOutcomeSchema = z.object({
  enabled: z.literal(true),
  maxStableConcurrency: z.number().int().nullable(),
  peakThroughputSpeed: z.number().nullable(),
  stopReason: z.enum(['request_failure', 'throughput_drop', 'concurrency_limit']).nullable(),
})
export type TestExecutionTurboOutcome = z.infer<typeof TestExecutionTurboOutcomeSchema>

/**
 * 一次运行的实际执行环境快照。
 *
 * 测试请求、执行和测量配置固定在 TestSpecification 中，环境快照只记录
 * 本次运行实际连接的网关入口与数据集版本，避免复制第二份测试配置。
 */
export const TestExecutionEnvironmentSchema = z.object({
  gatewayId: z.string().min(1),
  gatewayName: z.string().min(1),
  gatewayEndpointId: z.string().min(1),
  gatewayBaseUrl: z.string().url(),
  mimicaiBaseUrl: z.string().url(),
  requestProtocol: ProtocolIdSchema,
  requestDatasetRevisionId: z.string().nullable(),
  requestDatasetName: z.string().nullable(),
  responseSource: z.enum(['generated', 'sample']),
  responseSampleId: z.string().nullable(),
}).strict()

export type TestExecutionEnvironment = z.infer<typeof TestExecutionEnvironmentSchema>
