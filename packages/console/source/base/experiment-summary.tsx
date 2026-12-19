import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'

interface ExperimentSummaryProps {
  readonly items: readonly DescriptionListItem[]
  readonly className?: string
}

interface ExperimentSummaryGroupProps {
  readonly title: string
  readonly items: readonly DescriptionListItem[]
}

export function ExperimentSummaryGroup(props: ExperimentSummaryGroupProps) {
  return (
    <section className="min-w-0">
      <h5 className="text-ui-xs font-semibold text-foreground">{props.title}</h5>
      <DescriptionList
        variant="label-strips"
        columns={1}
        items={props.items}
        className="mt-2"
      />
    </section>
  )
}

export function ExperimentSummary(props: ExperimentSummaryProps) {
  return (
    <DescriptionList
      variant="board"
      columns={2}
      items={props.items}
      className={props.className}
    />
  )
}
