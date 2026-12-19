import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const GatewayEndpointInputSchema = z.object({
  protocol: ProtocolIdSchema,
  baseUrl: z.string().trim().url(),
})

export type GatewayEndpointInput = z.infer<typeof GatewayEndpointInputSchema>

export const GatewayEndpointViewSchema = z.object({
  id: z.string(),
  protocol: ProtocolIdSchema,
  baseUrl: z.string(),
})

export type GatewayEndpointView = z.infer<typeof GatewayEndpointViewSchema>

export const CreateGatewayBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  apiKey: z.string().max(500).nullable().optional(),
  mimicaiBaseUrl: z.string().trim().url().max(500).optional(),
  defaultModel: z.string().trim().min(1).max(200).optional(),
  endpoints: z.array(GatewayEndpointInputSchema).min(1).max(32),
})

export type CreateGatewayBody = z.infer<typeof CreateGatewayBodySchema>

export const UpdateGatewayBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  apiKey: z.string().max(500).nullable().optional(),
  mimicaiBaseUrl: z.string().trim().url().max(500).nullable().optional(),
  defaultModel: z.string().trim().min(1).max(200).nullable().optional(),
  endpoints: z.array(GatewayEndpointInputSchema).min(1).max(32).optional(),
}).strict()

export type UpdateGatewayBody = z.infer<typeof UpdateGatewayBodySchema>

export const GatewayViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  builtIn: z.boolean(),
  apiKeySet: z.boolean(),
  mimicaiBaseUrl: z.string().nullable(),
  defaultModel: z.string().nullable(),
  endpoints: z.array(GatewayEndpointViewSchema),
  taskCount: z.number().int(),
  monitorCount: z.number().int(),
  lastUsedTime: z.iso.datetime().nullable(),
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})

export type GatewayView = z.infer<typeof GatewayViewSchema>

export const GatewayConnectionTestBodySchema = z.object({
  gatewayId: z.string().min(1).optional(),
  mimicaiBaseUrl: z.string().trim().url().max(500),
  model: z.string().trim().min(1).max(200),
  protocol: ProtocolIdSchema,
  baseUrl: z.string().trim().url().max(500),
  apiKey: z.string().max(500).nullable().optional(),
})

export type GatewayConnectionTestBody = z.infer<typeof GatewayConnectionTestBodySchema>

export const GatewayMimicaiTestBodySchema = z.object({
  mimicaiBaseUrl: z.string().trim().url().max(500),
  protocol: ProtocolIdSchema,
})

export type GatewayMimicaiTestBody = z.infer<typeof GatewayMimicaiTestBodySchema>

export const GatewayProbeResultSchema = z.object({
  succeeded: z.boolean(),
  statusCode: z.number().int().nullable(),
  durationMilliseconds: z.number().nonnegative(),
  message: z.string(),
})

export type GatewayProbeResult = z.infer<typeof GatewayProbeResultSchema>

export const GatewayConnectionTestViewSchema = z.object({
  succeeded: z.boolean(),
  mimicai: GatewayProbeResultSchema,
  gateway: GatewayProbeResultSchema.extend({
    mimicaiDetected: z.boolean(),
  }),
})

export type GatewayConnectionTestView = z.infer<typeof GatewayConnectionTestViewSchema>
