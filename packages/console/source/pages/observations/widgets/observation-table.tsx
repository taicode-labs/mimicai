import { InboxIcon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty, StatusText } from '@taicode/common-web/components'

import { formatDate, formatMs, formatNumber, statusTone } from '@root/format'

import type { ReplayRequestRow } from '@root/services/mimicai'

interface ObservationTableProps {
  readonly rows: readonly ReplayRequestRow[]
  readonly totalCount: number
  readonly loading: boolean
}

const columns: readonly DataTableColumn<ReplayRequestRow>[] = [
  {
    key: 'time',
    header: '时间',
    minWidth: 140,
    sortValue: (row) => new Date(row.startTime).getTime(),
    cell: (row) => <span className="font-mono text-ui-xs text-muted-foreground">{formatDate(row.startTime)}</span>,
  },
  {
    key: 'status',
    header: '状态',
    minWidth: 92,
    sortValue: (row) => row.status,
    cell: (row) => (
      <div className="flex flex-col items-start gap-1">
        <StatusText tone={statusTone(row.status)}>
          {row.status}
        </StatusText>
        {row.httpStatus === null ? null : (
          <span className="font-mono text-ui-2xs text-muted-foreground">HTTP {row.httpStatus}</span>
        )}
        {row.errorCode === null ? null : (
          <span className="max-w-36 truncate font-mono text-ui-2xs text-destructive" title={row.errorCode}>
            {row.errorCode}
          </span>
        )}
      </div>
    ),
  },
  {
    key: 'model',
    header: '模型 / 路径',
    minWidth: 180,
    sortValue: (row) => row.model ?? '',
    cell: (row) => (
      <div className="min-w-0 max-w-[220px]">
        <div className="truncate font-medium">{row.model ?? '-'}</div>
        <div className="truncate font-mono text-ui-xs text-muted-foreground" title={row.path}>{row.path}</div>
      </div>
    ),
  },
  {
    key: 'cassette',
    header: '数据与匹配',
    minWidth: 156,
    sortValue: (row) => row.cassetteName ?? '',
    cell: (row) => (
      <div className="min-w-0 max-w-[180px]">
        <div className="truncate">{row.cassetteName ?? '-'}</div>
        <div className="truncate text-ui-xs text-muted-foreground">
          {row.matchMode ?? '-'}
          {row.matchScore === null ? '' : ` · ${row.matchScore.toFixed(2)}`}
        </div>
      </div>
    ),
  },
  {
    key: 'ttft',
    header: 'TTFT',
    align: 'right',
    minWidth: 80,
    sortValue: (row) => row.ttftMs,
    cell: (row) => <span className="font-mono">{formatMs(row.ttftMs)}</span>,
  },
  {
    key: 'total',
    header: '总耗时',
    align: 'right',
    minWidth: 84,
    sortValue: (row) => row.totalMs,
    cell: (row) => <span className="font-mono">{formatMs(row.totalMs)}</span>,
  },
  {
    key: 'tps',
    header: 'TPS',
    align: 'right',
    minWidth: 72,
    sortValue: (row) => row.tps,
    cell: (row) => <span className="font-mono">{formatNumber(row.tps)}</span>,
  },
  {
    key: 'tokens',
    header: 'Tokens',
    align: 'right',
    minWidth: 80,
    defaultHidden: true,
    sortValue: (row) => row.outputTokens,
    cell: (row) => <span className="font-mono">{row.outputTokens ?? '-'}</span>,
  },
  {
    key: 'client',
    header: '客户端',
    minWidth: 200,
    defaultHidden: true,
    cell: (row) => (
      <div className="max-w-[200px] min-w-0">
        <div className="truncate font-mono text-ui-xs">{row.clientIp ?? '-'}</div>
        <div className="truncate text-ui-xs text-muted-foreground" title={row.userAgent ?? ''}>
          {row.userAgent ?? ''}
        </div>
      </div>
    ),
  },
]

export function ObservationTable(props: ObservationTableProps) {
  const { rows, totalCount, loading } = props

  return (
    <DataTable
      storageKey="observations"
      filterMode="external"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<InboxIcon />}
          title="还没有回放请求"
          description="先安装一份测试数据，再把目标网关的上游指向 MimicAI。"
        />
      )}
    />
  )
}
