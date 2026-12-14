import { ListTreeIcon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { Empty, JsonValueTag, StatusText } from '@taicode/common-web/components'
import { Badge } from '@taicode/common-web/ui'

import {
  formatBytes,
  formatDate,
  formatMs,
  formatSpeed,
} from '@root/format'

import type { RunSample } from '@root/services/mimicai'

interface ReportRequestTableProps {
  readonly requests: readonly RunSample[]
  readonly totalCount: number
  readonly loading: boolean
}

function phaseLabel(phase: RunSample['phase']): string {
  if (phase === 'baseline') return '基础探测'
  if (phase === 'warmup') return '预热'
  return '正式'
}

function phaseVariant(phase: RunSample['phase']): 'info' | 'warning' | 'secondary' {
  if (phase === 'baseline') return 'info'
  if (phase === 'warmup') return 'warning'
  return 'secondary'
}

export function ReportRequestTable(props: ReportRequestTableProps) {
  const { requests, totalCount, loading } = props

  const columns: readonly DataTableColumn<RunSample>[] = [
    {
      key: 'phase',
      header: '阶段',
      minWidth: 96,
      sortValue: (row) => row.phase,
      filterValue: (row) => phaseLabel(row.phase),
      cell: (row) => (
        <Badge variant={phaseVariant(row.phase)}>{phaseLabel(row.phase)}</Badge>
      ),
    },
    {
      key: 'sequence',
      header: '序号',
      align: 'right',
      minWidth: 68,
      sortValue: (row) => row.sequence,
      cell: (row) => <span className="font-mono">#{row.sequence + 1}</span>,
    },
    {
      key: 'model',
      header: '模型 / 协议',
      minWidth: 210,
      sortValue: (row) => row.model ?? '',
      filterValue: (row) => [row.model ?? '', row.protocol ?? ''].join(' '),
      cell: (row) => (
        <div className="min-w-0 max-w-[240px]">
          <div className="truncate font-medium" title={row.model ?? undefined}>
            {row.model ?? '—'}
          </div>
          <div className="mt-0.5">
            {row.protocol === null ? (
              <span className="text-ui-xs text-muted-foreground">—</span>
            ) : (
              <ProtocolReference
                protocol={row.protocol}
                fields={[
                  { label: '请求路径', value: row.path, mono: true },
                  { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                  { label: '请求大小', value: formatBytes(row.requestBytes) },
                  { label: '响应大小', value: formatBytes(row.responseBytes) },
                ]}
              />
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: '结果',
      minWidth: 84,
      sortValue: (row) => row.ok ? '1' : '0',
      filterValue: (row) => row.ok ? '成功' : '失败',
      cell: (row) => (
        <StatusText tone={row.ok ? 'success' : 'danger'}>
          {row.ok ? '成功' : '失败'}
        </StatusText>
      ),
    },
    {
      key: 'http',
      header: 'HTTP',
      align: 'right',
      minWidth: 72,
      sortValue: (row) => row.statusCode,
      cell: (row) => <span className="font-mono">{row.statusCode ?? '-'}</span>,
    },
    {
      key: 'latency',
      header: '延迟',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => row.latencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.latencyMs)}</span>,
    },
    {
      key: 'baseline',
      header: '基础延迟',
      align: 'right',
      minWidth: 96,
      sortValue: (row) => row.baselineLatencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.baselineLatencyMs)}</span>,
    },
    {
      key: 'gateway',
      header: '网关延迟',
      align: 'right',
      minWidth: 96,
      sortValue: (row) => row.gatewayLatencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.gatewayLatencyMs)}</span>,
    },
    {
      key: 'generationSpeed',
      header: '生成速度',
      align: 'right',
      minWidth: 112,
      sortValue: (row) => row.generationSpeed,
      cell: (row) => <span className="font-mono">{formatSpeed(row.generationSpeed)}</span>,
    },
    {
      key: 'throughputSpeed',
      header: '吞吐速度',
      align: 'right',
      minWidth: 112,
      sortValue: (row) => row.throughputSpeed,
      cell: (row) => <span className="font-mono">{formatSpeed(row.throughputSpeed)}</span>,
    },
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 88,
      sortValue: (row) => row.totalMs,
      cell: (row) => <span className="font-mono">{formatMs(row.totalMs)}</span>,
    },
    {
      key: 'time',
      header: '开始时间',
      minWidth: 136,
      sortValue: (row) => row.startedTime,
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startedTime)}
        </span>
      ),
    },
    {
      key: 'details',
      header: '详情',
      minWidth: 140,
      cell: (row) => row.details === null
        ? <span className="text-muted-foreground">—</span>
        : <JsonValueTag value={row.details} label="请求详情" description="该条测试请求的完整附加信息" />,
    },
    {
      key: 'path',
      header: '请求路径',
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.path,
      filterValue: (row) => row.path,
      cell: (row) => (
        <span className="block max-w-[280px] truncate font-mono text-ui-xs" title={row.path}>
          {row.path}
        </span>
      ),
    },
    {
      key: 'requestBytes',
      header: '请求大小',
      align: 'right',
      minWidth: 96,
      defaultHidden: true,
      sortValue: (row) => row.requestBytes,
      cell: (row) => <span className="font-mono">{formatBytes(row.requestBytes)}</span>,
    },
    {
      key: 'responseBytes',
      header: '响应大小',
      align: 'right',
      minWidth: 96,
      defaultHidden: true,
      sortValue: (row) => row.responseBytes,
      cell: (row) => <span className="font-mono">{formatBytes(row.responseBytes)}</span>,
    },
    {
      key: 'outputTokens',
      header: '输出 Tokens',
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.outputTokens,
      cell: (row) => <span className="font-mono">{row.outputTokens ?? '-'}</span>,
    },
    {
      key: 'expectedLatency',
      header: '期望延迟',
      align: 'right',
      minWidth: 96,
      defaultHidden: true,
      sortValue: (row) => row.expectedLatencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.expectedLatencyMs)}</span>,
    },
    {
      key: 'expectedSpeed',
      header: '期望生成速度',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.expectedGenerationSpeed,
      cell: (row) => <span className="font-mono">{formatSpeed(row.expectedGenerationSpeed)}</span>,
    },
    {
      key: 'error',
      header: '错误码',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.errorCode ?? '',
      filterValue: (row) => row.errorCode ?? '',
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
  ]

  return (
    <DataTable
      storageKey="report-requests"
      title="请求明细"
      description={`最新 ${requests.length} 条预览 · 运行中持续刷新，完整原始数据可通过 CSV 导出`}
      columns={columns}
      rows={requests}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<ListTreeIcon />}
          title="还没有请求记录"
          description="任务开始后会先执行基础延迟探测，随后逐条写入预热与正式请求。"
        />
      )}
    />
  )
}
