import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'

interface TestSummaryProps {
  readonly items: readonly DescriptionListItem[]
  readonly className?: string
}

export function TestSummary(props: TestSummaryProps) {
  return (
    <DescriptionList
      variant="board"
      columns={2}
      items={props.items}
      className={props.className}
    />
  )
}
