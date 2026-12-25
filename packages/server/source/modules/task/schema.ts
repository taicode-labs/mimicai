import { AttributionConclusionSchema } from '@modules/measurement'
import { ExecutionStatusSchema, TestExecutionTurboOutcomeSchema } from '@modules/runner/schema'
import {
  TestSpecificationInputSchema,
  TestSpecificationPatchSchema,
  TestSpecificationViewSchema,
} from '@modules/specification'
import { z } from 'zod'

import { TASK_MODE_KEYS } from './schedule-modes'

export const TaskModeSchema = z.enum(TASK_MODE_KEYS)

const TaskEditableFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  testSpecification: TestSpecificationInputSchema,
  mode: TaskModeSchema.optional(),
  cronExpression: z.string().trim().max(120).optional(),
  runTime: z.iso.datetime().optional(),
  enabled: z.boolean().optional(),
}

export const CreateTestTaskBodySchema = z.object(TaskEditableFields).strict()
export type CreateTestTaskBody = z.infer<typeof CreateTestTaskBodySchema>

export const UpdateTestTaskBodySchema = z.object({
  name: TaskEditableFields.name.optional(),
  description: TaskEditableFields.description,
  testSpecification: TestSpecificationPatchSchema.optional(),
  mode: TaskEditableFields.mode,
  cronExpression: TaskEditableFields.cronExpression,
  runTime: TaskEditableFields.runTime,
  enabled: TaskEditableFields.enabled,
}).strict()
export type UpdateTestTaskBody = z.infer<typeof UpdateTestTaskBodySchema>

export const TaskLastExecutionSchema = z.object({
  executionId: z.string(),
  status: ExecutionStatusSchema,
  startedTime: z.iso.datetime().nullable(),
  finishedTime: z.iso.datetime().nullable(),
  errorMessage: z.string().nullable(),
  requestCount: z.number().int(),
  formalRequestCount: z.number().int(),
  probeRequestCount: z.number().int(),
  conclusion: AttributionConclusionSchema,
  turbo: TestExecutionTurboOutcomeSchema.nullable(),
})

export type TaskLastExecution = z.infer<typeof TaskLastExecutionSchema>

export const TestTaskViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  builtIn: z.boolean(),
  mode: TaskModeSchema,
  cronExpression: z.string().nullable(),
  runTime: z.iso.datetime().nullable(),
  enabled: z.boolean(),
  nextRunTime: z.iso.datetime().nullable(),
  lastExecution: TaskLastExecutionSchema.nullable(),
  testSpecification: TestSpecificationViewSchema,
  createdTime: z.iso.datetime(),
  updatedTime: z.iso.datetime(),
})

export type TestTaskView = z.infer<typeof TestTaskViewSchema>
