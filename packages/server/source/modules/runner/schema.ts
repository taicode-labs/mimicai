import { z } from 'zod'

export const RunTaskBodySchema = z.object({
  taskId: z.string().min(1),
})

export const RunIdBodySchema = z.object({
  runId: z.string().min(1),
})
