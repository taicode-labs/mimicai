import type { ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'

import {
  TASK_SCHEDULE_MODES,
  taskScheduleMode,
  type TaskMode,
} from '@root/base/schedule-modes'
import { translate } from '@root/locale'

interface TaskScheduleModeSelectorProps {
  readonly mode: TaskMode
  readonly onChange: (mode: TaskMode) => void
}

export function TaskScheduleModeSelector(props: TaskScheduleModeSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label={translate("调度方式")}
      className="grid gap-2 sm:grid-cols-3"
    >
      {TASK_SCHEDULE_MODES.map((definition) => {
        const selected = definition.mode === props.mode
        const Icon = definition.icon
        return (
          <button
            key={definition.mode}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => props.onChange(definition.mode)}
            className={[
              'group relative min-w-0 rounded-(--radius-ui-md) border px-3.5 py-3 text-left outline-none transition-[border-color,background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring',
              selected
                ? 'border-(--cf-line-strong) bg-(--cf-surface-hover) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--cf-line-strong)_45%,transparent)]'
                : 'border-(--cf-line-overlay-strong) bg-card hover:border-(--cf-line-strong) hover:bg-(--cf-surface-hover)',
            ].join(' ')}
          >
            <span className="flex items-start gap-2.5">
              <span className={[
                'grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) border',
                selected
                  ? 'border-primary/20 bg-primary/10 text-primary'
                  : 'border-(--cf-line-overlay) bg-(--cf-surface-recessed) text-muted-foreground',
              ].join(' ')}>
                <Icon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ui-sm font-semibold text-foreground">
                  {definition.label}
                </span>
                <span className="mt-0.5 block text-ui-2xs leading-4 text-muted-foreground">
                  {definition.description}
                </span>
              </span>
              <span className={[
                'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border',
                selected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-(--cf-line-strong) text-transparent',
              ].join(' ')}>
                <CheckIcon className="size-2.5" aria-hidden="true" />
              </span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

interface TaskScheduleFieldsProps {
  readonly mode: TaskMode
  readonly runTime: ReactNode
  readonly cronExpression: ReactNode
  readonly manualNote?: ReactNode
}

export function TaskScheduleFields(props: TaskScheduleFieldsProps) {
  const field = taskScheduleMode(props.mode).field
  if (field === 'runTime') return props.runTime
  if (field === 'cronExpression') return props.cronExpression
  return props.manualNote ?? null
}
