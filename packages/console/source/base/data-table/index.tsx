import {
  DataTable as CommonDataTable,
  DataTableSummary,
} from '@taicode/common-web/components/data-table'
import type { DataTableProps } from '@taicode/common-web/components/data-table'
import {
  DescriptionList,
  EmptyView,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import { SkeletonList } from '@taicode/common-web/components/loading-skeleton'
import { SurfaceCard } from '@taicode/common-web/components/surface-card'
import { useIsMobile } from '@taicode/common-web/hooks/use-is-mobile'
import { SearchXIcon, XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { translate } from '@root/locale'

import {
  MetricTooltip,
  type MetricTooltipDirection,
} from '../metric-tooltip'

export type {
  DataTableColumn,
  DataTableRowRenderProps,
  DataTableSort,
  DataTableSortOrder,
} from '@taicode/common-web/components/data-table'

export interface MobileDataListProps<T> {
  /** 手机端只呈现扫读所需的身份、状态与核心结论，完整信息仍由桌面表格提供。 */
  readonly renderItem: (row: T) => ReactNode
  readonly label: string
}

type MimicaiDataTableProps<T> = Omit<DataTableProps<T>, 'labels' | 'storageKey'> & {
  /** 表级唯一键；实际写入 localStorage 时会加上 `mimicai` 前缀 */
  readonly storageKey: string
  readonly mobile?: MobileDataListProps<T>
}

export function DataTable<T>(props: MimicaiDataTableProps<T>) {
  const { mobile, ...tableProps } = props
  const isMobile = useIsMobile()

  if (mobile === undefined || !isMobile) {
    return <CommonDataTable {...tableProps} storageKeyPrefix="mimicai" />
  }

  const {
    rows,
    loading = false,
    empty,
    className,
    showSummary = true,
    summaryTotal,
    skeletonRows = 5,
    title,
    description,
    footer,
  } = tableProps
  const showSkeleton = loading && rows.length === 0
  const showEmpty = !loading && rows.length === 0

  return (
    <SurfaceCard
      className={className === undefined ? 'w-full' : `w-full ${className}`}
      title={title}
      description={description}
      bodyClassName="p-0"
    >
      {showSkeleton ? (
        <SkeletonList
          rows={skeletonRows}
          label={translate("正在加载{value0}", { value0: (mobile.label) })}
          className="py-1"
        />
      ) : showEmpty ? (
        <div className="flex min-h-60 items-center justify-center px-4 py-10 [&>div]:min-h-0 [&>div]:bg-transparent [&>div]:shadow-none">
          {empty}
        </div>
      ) : (
        <ul aria-label={mobile.label} className="divide-y divide-(--cf-line-overlay)">
          {rows.map((row, index) => (
            <li
              key={tableProps.rowKey(row)}
              className="min-w-0 px-4 py-3.5"
              data-index={index}
            >
              {mobile.renderItem(row)}
            </li>
          ))}
        </ul>
      )}
      {footer ?? (showSummary && !showSkeleton
        ? <DataTableSummary total={summaryTotal ?? rows.length} visible={rows.length} />
        : null)}
    </SurfaceCard>
  )
}

interface FilteredEmptyProps {
  readonly entity: string
  readonly onClearFilters: () => void
}

export function FilteredEmpty(props: FilteredEmptyProps) {
  return (
    <EmptyView
      icon={<SearchXIcon />}
      title={translate("没有匹配的{value0}", { value0: (props.entity) })}
      description={translate("请调整或清除筛选。")}
      action={{
        icon: <XIcon />,
        label: translate("清除筛选"),
        variant: 'outline',
        onClick: props.onClearFilters,
      }}
    />
  )
}

export interface MetricCellTooltip {
  readonly title?: string
  readonly description: string
  readonly direction?: MetricTooltipDirection
  readonly color?: string
}

interface TableMetricCellProps {
  readonly value: ReactNode
  readonly detail?: ReactNode
  readonly title?: string
  readonly detailTitle?: string
  readonly tooltip?: MetricCellTooltip
}

/**
 * 数值列的统一两级结构：主值用于扫读，次值只补充口径或辅助指标。
 * 列头负责说明指标名称，单元格里不再重复“网关 / 生成”等前缀。
 */
export function TableMetricCell(props: TableMetricCellProps) {
  const content = (
    <div
      className={[
        'flex min-w-0 flex-col items-end gap-0.5 whitespace-nowrap font-mono tabular-nums',
        props.tooltip === undefined
          ? ''
          : 'cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
      ].filter(Boolean).join(' ')}
      title={props.tooltip === undefined ? props.title : undefined}
      tabIndex={props.tooltip === undefined ? undefined : 0}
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
  if (props.tooltip === undefined) return content
  return (
    <MetricTooltip
      title={props.tooltip.title}
      description={props.tooltip.description}
      direction={props.tooltip.direction}
      color={props.tooltip.color}
      side="top"
      align="end"
    >
      {content}
    </MetricTooltip>
  )
}

export interface MobileMetricItem {
  readonly key: string
  readonly label: ReactNode
  readonly value: ReactNode
  readonly detail?: ReactNode
  readonly tooltip?: MetricCellTooltip
  readonly mono?: boolean
  readonly wide?: boolean
}

interface MobileMetricListProps {
  readonly items: readonly MobileMetricItem[]
}

/** 手机摘要行中的核心指标，统一使用值优先的字段块。 */
export function MobileMetricList(props: MobileMetricListProps) {
  const items: readonly DescriptionListItem[] = props.items.map((item) => {
    const title = item.tooltip !== undefined
      ? undefined
      : typeof item.label === 'string' && typeof item.value === 'string'
      ? [
          item.label,
          item.value,
          typeof item.detail === 'string' ? item.detail : null,
        ].filter((part) => part !== null).join(' ')
      : undefined
    return {
      key: item.key,
      label: item.tooltip === undefined ? item.label : (
        <MetricTooltip
          title={item.tooltip.title}
          description={item.tooltip.description}
          direction={item.tooltip.direction}
          color={item.tooltip.color}
        >
          <span
            tabIndex={0}
            className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {item.label}
          </span>
        </MetricTooltip>
      ),
      title,
      mono: item.mono,
      span: item.wide === true ? 'full' : undefined,
      value: (
        <>
          <span
            className="block truncate"
            title={typeof item.value === 'string' ? item.value : undefined}
          >
            {item.value}
          </span>
          {item.detail === undefined || item.detail === null ? null : (
            <span
              className="mt-0.5 block truncate text-ui-2xs font-normal text-muted-foreground"
              title={typeof item.detail === 'string' ? item.detail : undefined}
            >
              {item.detail}
            </span>
          )}
        </>
      ),
    }
  })

  return (
    <DescriptionList
      variant="value-first"
      columns={2}
      items={items}
      className="[&>dl]:grid-cols-2"
    />
  )
}

interface ChildrenProps {
  readonly children: ReactNode
}

export function MobileListFooter(props: ChildrenProps) {
  return (
    <div className="flex min-h-8 min-w-0 items-center justify-between gap-3 border-t border-(--cf-line-overlay) pt-2.5">
      {props.children}
    </div>
  )
}
