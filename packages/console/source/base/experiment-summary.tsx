import type { ReactNode } from 'react'

interface ExperimentSummaryGroupProps {
  readonly title: string
  readonly children: ReactNode
}

export function ExperimentSummaryGroup(props: ExperimentSummaryGroupProps) {
  return (
    <section className="min-w-0">
      <h5 className="text-ui-xs font-semibold text-foreground">{props.title}</h5>
      <dl className="mt-2 space-y-1.5 border-t border-border pt-2.5">
        {props.children}
      </dl>
    </section>
  )
}

interface ExperimentSummaryRowProps {
  readonly label: string
  readonly mono?: boolean
  readonly children: ReactNode
}

export function ExperimentSummaryRow(props: ExperimentSummaryRowProps) {
  return (
    <div className="grid min-w-0 grid-cols-[4.75rem_minmax(0,1fr)] gap-3">
      <dt className="text-ui-2xs leading-5 text-muted-foreground">{props.label}</dt>
      <dd
        className={props.mono
          ? 'min-w-0 break-all font-mono text-ui-xs leading-5 text-foreground'
          : 'min-w-0 break-words text-ui-xs leading-5 text-foreground'}
      >
        {props.children}
      </dd>
    </div>
  )
}
