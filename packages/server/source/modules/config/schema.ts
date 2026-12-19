import { z } from 'zod'

export const PublicConfigViewSchema = z.object({
  mimicaiBaseUrl: z.string(),
})

export type PublicConfigView = z.infer<typeof PublicConfigViewSchema>
