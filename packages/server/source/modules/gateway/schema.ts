import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const GatewayEndpointInputSchema = z.object({
  protocol: ProtocolIdSchema,
  baseUrl: z.string().trim().url(),
})

export type GatewayEndpointInput = z.infer<typeof GatewayEndpointInputSchema>

export const GatewayEndpointViewSchema = z.object({
  protocol: z.string(),
  baseUrl: z.string(),
})

export type GatewayEndpointView = z.infer<typeof GatewayEndpointViewSchema>

export const CreateGatewayBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  apiKey: z.string().max(500).nullable().optional(),
  endpoints: z.array(GatewayEndpointInputSchema).min(1).max(32),
})

export type CreateGatewayBody = z.infer<typeof CreateGatewayBodySchema>

export const UpdateGatewayBodySchema = z.object({
  gatewayId: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  apiKey: z.string().max(500).nullable().optional(),
  endpoints: z.array(GatewayEndpointInputSchema).min(1).max(32).optional(),
})

export type UpdateGatewayBody = z.infer<typeof UpdateGatewayBodySchema>

export const GatewayViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  builtIn: z.boolean(),
  apiKeySet: z.boolean(),
  endpoints: z.array(GatewayEndpointViewSchema),
  taskCount: z.number().int(),
  monitorCount: z.number().int(),
  createdTime: z.string(),
  updatedTime: z.string(),
})

export type GatewayView = z.infer<typeof GatewayViewSchema>
