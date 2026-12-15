import { z } from 'zod'

const MonitorEditableShape = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  gatewayEndpointId: z.string().min(1),
  model: z.string().trim().min(1).max(200),
  prompt: z.string().max(20_000).optional(),
  cassetteId: z.string().min(1).nullable().optional(),
  timingProfileId: z.string().min(1).nullable().optional(),
  streaming: z.boolean().optional(),
  intervalMs: z.number().int().min(1000).max(86_400_000).optional(),
  windowDays: z.number().int().min(1).max(365).optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  expectedLatencyMs: z.number().int().min(0).max(600_000).optional(),
  expectedLatencyJitter: z.number().min(0).max(1).optional(),
  expectedGenerationSpeed: z.number().positive().max(100_000).optional(),
  expectedGenerationSpeedJitter: z.number().min(0).max(1).optional(),
  baselineRequests: z.number().int().min(0).max(100).optional(),
  baselineRefreshSamples: z.number().int().min(1).max(10_000).optional(),
  enabled: z.boolean().optional(),
}

export const CreateMonitorBodySchema = z.object(MonitorEditableShape).strict()
export type CreateMonitorBody = z.infer<typeof CreateMonitorBodySchema>

export const UpdateMonitorBodySchema = z.object(MonitorEditableShape)
  .partial()
  .extend({ monitorId: z.string().min(1) })
  .strict()
export type UpdateMonitorBody = z.infer<typeof UpdateMonitorBodySchema>

export const MonitorViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  gatewayEndpointId: z.string(),
  gatewayId: z.string(),
  gatewayName: z.string(),
  protocol: z.string(),
  model: z.string(),
  /// 由当前代码适配器解析出的展示值，不落监控定义表。
  path: z.string(),
  prompt: z.string().nullable(),
  cassetteId: z.string().nullable(),
  cassetteName: z.string().nullable(),
  timingProfileId: z.string().nullable(),
  timingProfileName: z.string().nullable(),
  streaming: z.boolean(),
  intervalMs: z.number().int(),
  windowDays: z.number().int(),
  timeoutMs: z.number().int(),
  expectedLatencyMs: z.number().int(),
  expectedLatencyJitter: z.number(),
  expectedGenerationSpeed: z.number(),
  expectedGenerationSpeedJitter: z.number(),
  baselineRequests: z.number().int(),
  baselineRefreshSamples: z.number().int(),
  baselineLatencyMs: z.number().int().nullable(),
  samplesSinceBaseline: z.number().int(),
  enabled: z.boolean(),
  nextSampleTime: z.string().nullable(),
  lastSampleTime: z.string().nullable(),
  lastStatus: z.enum(['Success', 'Failed', 'Error']).nullable(),
  lastErrorCode: z.string().nullable(),
  createdTime: z.string(),
  updatedTime: z.string(),
})
export type MonitorView = z.infer<typeof MonitorViewSchema>

export const MonitorWindowSummarySchema = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  successRate: z.number(),
  baselineCount: z.number().int(),
  baselineSuccess: z.number().int(),
  baselineP50Ms: z.number().nullable(),
  baselineP95Ms: z.number().nullable(),
  latencyAvgMs: z.number().nullable(),
  latencyP50Ms: z.number().nullable(),
  latencyP95Ms: z.number().nullable(),
  gatewayLatencyAvgMs: z.number().nullable(),
  gatewayLatencyP50Ms: z.number().nullable(),
  gatewayLatencyP95Ms: z.number().nullable(),
  totalAvgMs: z.number().nullable(),
  totalP50Ms: z.number().nullable(),
  totalP95Ms: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
  generationSpeedP50: z.number().nullable(),
  throughputSpeedAvg: z.number().nullable(),
  throughputSpeedP50: z.number().nullable(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  totalTokens: z.number().int(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
})

export const MonitorListItemSchema = MonitorViewSchema.extend({
  summary: MonitorWindowSummarySchema,
})
export type MonitorListItem = z.infer<typeof MonitorListItemSchema>

export const MonitorBucketSchema = z.object({
  startTime: z.string(),
  endTime: z.string(),
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  successRate: z.number(),
  baselineCount: z.number().int(),
  baselineP50Ms: z.number().nullable(),
  latencyAvgMs: z.number().nullable(),
  gatewayLatencyAvgMs: z.number().nullable(),
  generationSpeedAvg: z.number().nullable(),
  throughputSpeedAvg: z.number().nullable(),
})

export const MonitorErrorCountSchema = z.object({
  code: z.string(),
  count: z.number().int(),
})

export const MonitorSampleViewSchema = z.object({
  id: z.string(),
  monitorId: z.string(),
  kind: z.enum(['baseline', 'test']),
  sequence: z.number().int(),
  scheduledTime: z.string(),
  startedTime: z.string(),
  finishedTime: z.string(),
  method: z.string(),
  path: z.string(),
  protocol: z.string(),
  model: z.string(),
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
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  generationSpeed: z.number().nullable(),
  throughputSpeed: z.number().nullable(),
  errorCode: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
})
export type MonitorSampleView = z.infer<typeof MonitorSampleViewSchema>

export const MonitorDetailSchema = MonitorViewSchema.extend({
  analysisWindowDays: z.number().int(),
  retentionDays: z.number().int(),
  summary: MonitorWindowSummarySchema,
  buckets: z.array(MonitorBucketSchema),
  errors: z.array(MonitorErrorCountSchema),
  samples: z.array(MonitorSampleViewSchema),
  baselineSamples: z.array(MonitorSampleViewSchema),
})
export type MonitorDetail = z.infer<typeof MonitorDetailSchema>
