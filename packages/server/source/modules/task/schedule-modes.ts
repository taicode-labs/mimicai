import { UserError } from '@errors'
import { CronExpressionParser } from 'cron-parser'

export const TASK_MODE_KEYS = ['manual', 'once', 'cron'] as const
export type TaskMode = (typeof TASK_MODE_KEYS)[number]

export interface TaskScheduleInput {
  readonly mode: TaskMode
  readonly cronExpression: string | null
  readonly runTime: Date | null
  readonly enabled: boolean
}

export interface TaskScheduleDefinition {
  readonly mode: TaskMode
  readonly scheduled: boolean
  normalize(input: TaskScheduleInput, now: Date): TaskScheduleInput
  nextRunTime(input: TaskScheduleInput, now: Date): Date | null
  advance(input: TaskScheduleInput, now: Date): TaskScheduleInput
}

function nextCronTime(expression: string, from: Date): Date {
  try {
    return CronExpressionParser.parse(expression, { currentDate: from }).next().toDate()
  } catch {
    throw new UserError(
      'INVALID_CRON',
      { cron: expression },
      `Cron 表达式「${expression}」格式不正确`,
    )
  }
}

function normalizeCronExpression(expression: string | null): string {
  const normalized = expression?.trim() || null
  if (normalized === null) {
    throw new UserError('INVALID_CRON', { cron: '' }, 'Cron 模式必须提供表达式')
  }
  nextCronTime(normalized, new Date())
  return normalized
}

function normalizeCronSchedule(input: TaskScheduleInput): TaskScheduleInput {
  return {
    ...input,
    cronExpression: normalizeCronExpression(input.cronExpression),
    runTime: null,
  }
}

const SCHEDULE_MODE_DEFINITIONS: readonly TaskScheduleDefinition[] = [
  {
    mode: 'manual',
    scheduled: false,
    normalize: (input) => ({
      ...input,
      cronExpression: null,
      runTime: null,
    }),
    nextRunTime: () => null,
    advance: (input) => ({
      ...input,
      cronExpression: null,
      runTime: null,
    }),
  },
  {
    mode: 'once',
    scheduled: true,
    normalize: (input, now) => ({
      ...input,
      cronExpression: null,
      runTime: input.runTime ?? now,
    }),
    nextRunTime: (input) => input.enabled ? input.runTime : null,
    advance: (input) => ({
      ...input,
      cronExpression: null,
      enabled: false,
    }),
  },
  {
    mode: 'cron',
    scheduled: true,
    normalize: normalizeCronSchedule,
    nextRunTime: (input, now) => (
      input.enabled && input.cronExpression !== null
        ? nextCronTime(input.cronExpression, now)
        : null
    ),
    advance: normalizeCronSchedule,
  },
]

const SCHEDULE_MODE_BY_KEY = new Map(
  SCHEDULE_MODE_DEFINITIONS.map((definition) => [definition.mode, definition]),
)

export function taskScheduleDefinition(mode: TaskMode): TaskScheduleDefinition {
  const definition = SCHEDULE_MODE_BY_KEY.get(mode)
  if (definition === undefined) throw new Error(`未注册任务调度方式：${mode}`)
  return definition
}

export function scheduledTaskModes(): readonly TaskMode[] {
  return SCHEDULE_MODE_DEFINITIONS
    .filter((definition) => definition.scheduled)
    .map((definition) => definition.mode)
}

export function resolveTaskSchedule(input: TaskScheduleInput, now = new Date()): TaskScheduleInput & { readonly nextRunTime: Date | null } {
  const definition = taskScheduleDefinition(input.mode)
  const normalized = definition.normalize(input, now)
  return {
    ...normalized,
    nextRunTime: definition.nextRunTime(normalized, now),
  }
}

export function nextTaskRunTime(schedule: TaskScheduleInput, from = new Date()): Date | null {
  const definition = taskScheduleDefinition(schedule.mode)
  return definition.nextRunTime(schedule, from)
}

export function advanceTaskSchedule(schedule: TaskScheduleInput, now = new Date()): TaskScheduleInput & { readonly nextRunTime: Date | null; readonly enabled: boolean } {
  const definition = taskScheduleDefinition(schedule.mode)
  const advanced = definition.advance(schedule, now)
  return {
    ...advanced,
    nextRunTime: definition.nextRunTime(advanced, now),
  }
}
