import { CheckIcon } from 'lucide-react'

import { mergeClassNames } from '@taicode/common-web/utils/merge-class-names'

export interface FormStepItem {
  readonly key: string
  readonly label: string
  readonly title: string
}

interface FormStepNavigationProps {
  readonly ariaLabel: string
  readonly steps: readonly FormStepItem[]
  readonly current: number
  readonly completed?: readonly number[]
  readonly onSelect: (index: number) => void
}

export function FormStepNavigation(props: FormStepNavigationProps) {
  const { ariaLabel, steps, current, completed = [], onSelect } = props

  return (
    <nav
      aria-label={ariaLabel}
      className="shrink-0 border-b border-border bg-(--cf-surface-recessed)/35 px-4 py-3 sm:px-5"
    >
      <ol className="flex items-center">
        {steps.map((item, index) => {
          const active = index === current
          const validated = completed.includes(index)
          const complete = validated && !active
          return (
            <li
              key={item.key}
              className={mergeClassNames(
                'flex min-w-0 items-center',
                index < steps.length - 1 ? 'flex-1' : 'shrink-0',
              )}
            >
              <button
                type="button"
                aria-current={active ? 'step' : undefined}
                aria-label={`第 ${index + 1} 步：${item.title}${
                  active ? '，当前步骤' : validated ? '，已完成' : ''
                }`}
                className={mergeClassNames(
                  'group flex min-w-0 items-center gap-2.5 rounded-(--radius-ui-md) py-1 text-left outline-none',
                  'transition-colors focus-visible:ring-2 focus-visible:ring-(--cf-primary-fill)/35',
                  'focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  active ? 'cursor-default' : 'cursor-pointer',
                )}
                onClick={() => {
                  if (!active) onSelect(index)
                }}
              >
                <span
                  className={mergeClassNames(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] font-semibold transition-all',
                    active
                      ? 'border-(--cf-primary-fill) bg-(--cf-primary-fill) text-primary-foreground ring-4 ring-(--cf-primary-fill)/12'
                      : complete
                        ? 'border-(--cf-primary-fill)/25 bg-(--cf-primary-fill)/10 text-(--cf-primary-fill)'
                        : 'border-border bg-background text-muted-foreground group-hover:border-foreground/25 group-hover:text-foreground',
                  )}
                >
                  {complete ? <CheckIcon className="size-3.5" strokeWidth={2.25} /> : index + 1}
                </span>
                <span
                  className={mergeClassNames(
                    'truncate text-ui-sm transition-colors',
                    active
                      ? 'font-semibold text-foreground'
                      : complete
                        ? 'font-medium text-foreground/75 group-hover:text-foreground'
                        : 'font-medium text-muted-foreground group-hover:text-foreground',
                  )}
                >
                  {item.label}
                </span>
              </button>
              {index < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className={mergeClassNames(
                    'mx-3 h-px min-w-4 flex-1 transition-colors',
                    validated ? 'bg-(--cf-primary-fill)/35' : 'bg-border',
                  )}
                />
              ) : null}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
