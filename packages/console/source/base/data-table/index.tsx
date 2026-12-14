import { DataTable as CommonDataTable } from '@taicode/common-web/components/data-table'
import type { DataTableProps } from '@taicode/common-web/components/data-table'

export type {
  DataTableColumn,
  DataTableRowRenderProps,
  DataTableSort,
  DataTableSortOrder,
} from '@taicode/common-web/components/data-table'

type MimicaiDataTableProps<T> = Omit<DataTableProps<T>, 'labels' | 'storageKey'> & {
  /** 表级唯一键；实际写入 localStorage 时会加上 `mimicai` 前缀 */
  readonly storageKey: string
}

export function DataTable<T>(props: MimicaiDataTableProps<T>) {
  return <CommonDataTable {...props} storageKeyPrefix="mimicai" />
}
