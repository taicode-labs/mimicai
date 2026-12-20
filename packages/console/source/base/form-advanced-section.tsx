import type { ReactNode } from 'react'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  SlidersHorizontalIcon,
} from 'lucide-react'
import { translate } from '@root/locale'

interface FormAdvancedSectionProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly children: ReactNode
  readonly className?: string
}

export function FormAdvancedSection(props: FormAdvancedSectionProps) {
  return (
    <section className={props.className}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 border-t border-border pt-4 text-left"
        onClick={() => props.onOpenChange(!props.open)}
        aria-expanded={props.open}
      >
        <span className="flex items-center gap-2.5">
          <SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          <strong className="text-ui-sm font-medium text-foreground">{translate("高级设置")}</strong>
        </span>
        <span className="flex items-center gap-1 text-ui-xs text-muted-foreground">
          {props.open ? translate("收起") : ''}
          {props.open
            ? <ChevronUpIcon className="size-4" aria-hidden="true" />
            : <ChevronDownIcon className="size-4" aria-hidden="true" />}
        </span>
      </button>
      {props.open ? (
        <div className="grid gap-3 pt-3">
          {props.children}
        </div>
      ) : null}
    </section>
  )
}
