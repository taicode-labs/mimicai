import { z } from 'zod'

export const ExecutionTriggerSchema = z.enum(['manual', 'schedule'])
export type ExecutionTrigger = z.infer<typeof ExecutionTriggerSchema>
