import {
  CalendarClockIcon,
  MousePointerClickIcon,
  Repeat2Icon,
  type LucideIcon,
} from 'lucide-react'

import { formatDateTime } from '@taicode/common-base/datetime'

export type TaskMode = 'manual' | 'once' | 'cron'
export type TaskScheduleField = 'none' | 'runTime' | 'cronExpression'

export interface TaskScheduleValues {
  readonly mode: TaskMode
  readonly cronExpression: string
  readonly runTime: string
}

export interface TaskSchedulePayload {
  readonly cronExpression: string | undefined
  readonly runTime: string | undefined
}

export interface TaskScheduleModeDefinition {
  readonly mode: TaskMode
  readonly label: string
  readonly description: string
  readonly icon: LucideIcon
  readonly field: TaskScheduleField
  validate(values: TaskScheduleValues): string | null
  summary(values: TaskScheduleValues): string
  enabledDescription(enabled: boolean): string
  payload(values: TaskScheduleValues): TaskSchedulePayload
}

const MANUAL_PAYLOAD: TaskSchedulePayload = {
  cronExpression: undefined,
  runTime: undefined,
}

export const TASK_SCHEDULE_MODES: readonly TaskScheduleModeDefinition[] = [
  {
    mode: 'manual',
    label: '手动运行',
    description: '创建后保留在任务列表，需要时手动运行。',
    icon: MousePointerClickIcon,
    field: 'none',
    validate: () => null,
    summary: () => '手动触发',
    enabledDescription: () => '创建后可按需从任务列表运行',
    payload: () => MANUAL_PAYLOAD,
  },
  {
    mode: 'once',
    label: '单次定时',
    description: '在指定时间自动运行一次，运行后自动停用。',
    icon: CalendarClockIcon,
    field: 'runTime',
    validate: (values) => {
      if (values.runTime.trim() === '') return '请选择单次任务的执行时间'
      if (Number.isNaN(new Date(values.runTime).getTime())) {
        return '执行时间格式不正确'
      }
      return null
    },
    summary: (values) => values.runTime === ''
      ? '单次 · 未设置时间'
      : `单次 · ${formatDateTime(values.runTime)}`,
    enabledDescription: (enabled) => enabled
      ? '到达执行时间后自动运行一次'
      : '暂停自动触发，仍可手动运行',
    payload: (values) => ({
      cronExpression: undefined,
      runTime: values.runTime === ''
        ? undefined
        : new Date(values.runTime).toISOString(),
    }),
  },
  {
    mode: 'cron',
    label: '周期运行',
    description: '按 Cron 表达式自动运行，适合持续观测。',
    icon: Repeat2Icon,
    field: 'cronExpression',
    validate: (values) => {
      const expression = values.cronExpression.trim()
      if (expression === '') return '请填写 Cron 表达式'
      if (expression.split(/\s+/).length !== 5) {
        return 'Cron 表达式需要包含 5 个字段'
      }
      return null
    },
    summary: (values) => (
      `周期 · ${values.cronExpression.trim() || '未填写表达式'}`
    ),
    enabledDescription: (enabled) => enabled
      ? '会按当前 Cron 计划自动触发'
      : '暂停自动触发，仍可手动运行',
    payload: (values) => ({
      cronExpression: values.cronExpression.trim() || undefined,
      runTime: undefined,
    }),
  },
]

const TASK_SCHEDULE_MODE_BY_KEY = new Map(
  TASK_SCHEDULE_MODES.map((definition) => [definition.mode, definition]),
)

export function taskScheduleMode(mode: TaskMode): TaskScheduleModeDefinition {
  return TASK_SCHEDULE_MODE_BY_KEY.get(mode) ?? TASK_SCHEDULE_MODES[0]
}

export function taskModeLabel(mode: string): string {
  return TASK_SCHEDULE_MODES.find((definition) => definition.mode === mode)?.label
    ?? mode
}

export function taskScheduleValidation(
  values: TaskScheduleValues,
): string | null {
  return taskScheduleMode(values.mode).validate(values)
}

export function taskScheduleSummary(
  values: TaskScheduleValues,
): string {
  return taskScheduleMode(values.mode).summary(values)
}

export function taskSchedulePayload(
  values: TaskScheduleValues,
): TaskSchedulePayload {
  return taskScheduleMode(values.mode).payload(values)
}

export function taskScheduleCronExpression(
  values: TaskScheduleValues,
): string | undefined {
  return taskSchedulePayload(values).cronExpression
}

export function taskScheduleRunTime(
  values: TaskScheduleValues,
): string | undefined {
  return taskSchedulePayload(values).runTime
}

export function taskEnabledDescription(mode: TaskMode, enabled: boolean): string {
  return taskScheduleMode(mode).enabledDescription(enabled)
}
