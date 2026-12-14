import { InboxIcon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { CassetteReference, ProtocolReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'

import {
  formatDate,
  formatMs,
  formatSpeed,
  observationStatusLabel,
  statusTone,
} from '@root/format'

import type { ReplayRequestRow } from '@root/services/mimicai'

interface ObservationTableProps {
  readonly rows: readonly ReplayRequestRow[]
  readonly totalCount: number
  readonly loading: boolean
}

export function ObservationTable(props: ObservationTableProps) {
  const { rows, totalCount, loading } = props

  const columns: readonly DataTableColumn<ReplayRequestRow>[] = [
    {
      key: 'time',
      header: '时间',
      minWidth: 132,
      sortValue: (row) => new Date(row.startTime).getTime(),
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startTime)}
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 92,
      sortValue: (row) => row.status,
      cell: (row) => (
        <StatusText tone={statusTone(row.status)}>
          {observationStatusLabel(row.status)}
        </StatusText>
      ),
    },
    {
      key: 'http',
      header: 'HTTP 状态',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => row.httpStatus ?? 0,
      cell: (row) => <span className="font-mono">{row.httpStatus ?? '-'}</span>,
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 150,
      sortValue: (row) => row.model ?? '',
      cell: (row) => (
        <span className="block max-w-[180px] truncate font-medium" title={row.model ?? undefined}>
          {row.model ?? '—'}
        </span>
      ),
    },
    {
      key: 'path',
      header: '路径',
      minWidth: 220,
      sortValue: (row) => row.path,
      cell: (row) => (
        <span className="block max-w-[260px] truncate font-mono text-ui-xs" title={row.path}>
          {row.path}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 180,
      sortValue: (row) => row.protocol ?? '',
      cell: (row) => row.protocol === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <ProtocolReference
              protocol={row.protocol}
              fields={[
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
              ]}
            />
          ),
    },
    {
      key: 'cassette',
      header: '测试数据',
      minWidth: 180,
      sortValue: (row) => row.cassetteName ?? '',
      cell: (row) => row.cassetteName === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <CassetteReference
              name={row.cassetteName}
              fields={[
                { label: '匹配方式', value: row.matchMode ?? '-', mono: true },
                {
                  label: '匹配分数',
                  value: row.matchScore === null ? '-' : row.matchScore.toFixed(2),
                  mono: true,
                },
              ]}
            />
          ),
    },
    {
      key: 'latency',
      header: '延迟',
      align: 'right',
      minWidth: 80,
      sortValue: (row) => row.latencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.latencyMs)}</span>,
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 108,
      sortValue: (row) => row.generationSpeed,
      cell: (row) => <span className="font-mono">{formatSpeed(row.generationSpeed)}</span>,
    },
    {
      key: 'throughput',
      header: '吞吐速度',
      align: 'right',
      minWidth: 108,
      sortValue: (row) => row.throughputSpeed,
      cell: (row) => <span className="font-mono">{formatSpeed(row.throughputSpeed)}</span>,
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
      key: 'requestId',
      header: '请求编号',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.requestId,
      cell: (row) => <IdCell value={row.requestId} />,
    },
    {
      key: 'method',
      header: '方法',
      minWidth: 72,
      defaultHidden: true,
      sortValue: (row) => row.method,
      cell: (row) => <span className="font-mono text-ui-xs">{row.method}</span>,
    },
    {
      key: 'entry',
      header: 'Entry',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.entryId ?? '',
      cell: (row) => row.entryId === null ? '-' : <IdCell value={row.entryId} />,
    },
    {
      key: 'matchMode',
      header: '匹配方式',
      minWidth: 100,
      defaultHidden: true,
      sortValue: (row) => row.matchMode ?? '',
      cell: (row) => <span className="font-mono text-ui-xs">{row.matchMode ?? '-'}</span>,
    },
    {
      key: 'matchScore',
      header: '匹配分数',
      align: 'right',
      minWidth: 84,
      defaultHidden: true,
      sortValue: (row) => row.matchScore,
      cell: (row) => (
        <span className="font-mono">{row.matchScore === null ? '-' : row.matchScore.toFixed(2)}</span>
      ),
    },
    {
      key: 'tokens',
      header: '输出 Tokens',
      align: 'right',
      minWidth: 92,
      defaultHidden: true,
      sortValue: (row) => row.outputTokens,
      cell: (row) => <span className="font-mono">{row.outputTokens ?? '-'}</span>,
    },
    {
      key: 'error',
      header: '错误码',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.errorCode ?? '',
      cell: (row) => row.errorCode === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <span
              className="block max-w-[220px] truncate font-mono text-ui-xs text-destructive"
              title={row.errorCode}
            >
              {row.errorCode}
            </span>
          ),
    },
    {
      key: 'clientIp',
      header: '客户端 IP',
      minWidth: 130,
      defaultHidden: true,
      sortValue: (row) => row.clientIp ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs">{row.clientIp ?? '-'}</span>
      ),
    },
    {
      key: 'userAgent',
      header: 'User Agent',
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.userAgent ?? '',
      cell: (row) => (
        <span
          className="block max-w-[260px] truncate text-ui-xs text-muted-foreground"
          title={row.userAgent ?? undefined}
        >
          {row.userAgent ?? '—'}
        </span>
      ),
    },
  ]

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
