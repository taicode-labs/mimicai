import { DataTable as CommonDataTable } from '@taicode/common-web/components/data-table'
import type { DataTableProps } from '@taicode/common-web/components/data-table'
import type { ReactNode } from 'react'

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

interface TableMetricCellProps {
  readonly value: ReactNode
  readonly detail?: ReactNode
  readonly title?: string
  readonly detailTitle?: string
}

/**
 * 数值列的统一两级结构：主值用于扫读，次值只补充口径或辅助指标。
 * 列头负责说明指标名称，单元格里不再重复“网关 / 生成”等前缀。
 */
export function TableMetricCell(props: TableMetricCellProps) {
  return (
    <div
      className="flex min-w-0 flex-col items-end gap-0.5 whitespace-nowrap font-mono tabular-nums"
      title={props.title}
    >
      <span className="text-ui-sm font-medium text-foreground">{props.value}</span>
      {props.detail === undefined || props.detail === null ? null : (
        <span
          className="block max-w-full truncate text-ui-xs text-muted-foreground"
          title={props.detailTitle}
        >
          {props.detail}
        </span>
      )}
    </div>
  )
}
