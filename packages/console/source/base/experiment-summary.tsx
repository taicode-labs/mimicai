import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'

interface ExperimentSummaryProps {
  readonly items: readonly DescriptionListItem[]
  readonly className?: string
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
