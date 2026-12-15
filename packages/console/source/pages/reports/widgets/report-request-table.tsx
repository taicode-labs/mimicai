import { ListTreeIcon } from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { StatusText } from '@root/base/status-text'
import { Empty, JsonValueTag } from '@taicode/common-web/components'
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
      key: 'request',
      header: '请求',
      minWidth: 152,
      sortValue: (row) => row.offsetMs,
      filterValue: (row) => `${phaseLabel(row.phase)} #${row.sequence + 1} ${row.method} ${row.path}`,
      cell: (row) => (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Badge variant={phaseVariant(row.phase)}>{phaseLabel(row.phase)}</Badge>
            <span className="font-mono text-ui-xs text-muted-foreground">
              #{row.sequence + 1}
            </span>
          </div>
          {row.concurrency === null ? null : (
            <span className="font-mono text-ui-xs tabular-nums text-muted-foreground">
              {row.concurrency} 并发
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 168,
      sortValue: (row) => row.model ?? '',
      filterValue: (row) => row.model ?? '',
      cell: (row) => (
        <span className="block max-w-[220px] truncate font-medium" title={row.model ?? undefined}>
          {row.model ?? '—'}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 186,
      sortValue: (row) => row.protocol ?? '',
      filterValue: (row) => row.protocol ?? '',
      cell: (row) => row.protocol === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <ProtocolReference
              protocol={row.protocol}
              fields={[
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                { label: '请求大小', value: formatBytes(row.requestBytes) },
                { label: '响应大小', value: formatBytes(row.responseBytes) },
              ]}
            />
          ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 108,
      sortValue: (row) => row.ok ? '1' : '0',
      filterValue: (row) => `${row.ok ? '成功' : '失败'} ${row.statusCode ?? ''}`.trim(),
      cell: (row) => (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <StatusText tone={row.ok ? 'success' : 'danger'}>
            {row.ok ? '成功' : '失败'}
          </StatusText>
          <span className="font-mono text-ui-xs text-muted-foreground">{row.statusCode ?? '-'}</span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: '网关延迟',
      align: 'right',
      minWidth: 174,
      sortValue: (row) => row.gatewayLatencyMs ?? row.latencyMs,
      filterValue: (row) => [
        formatMs(row.latencyMs),
        formatMs(row.baselineLatencyMs),
        formatMs(row.gatewayLatencyMs),
      ].join(' '),
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.gatewayLatencyMs)}
          detail={`原始 ${formatMs(row.latencyMs)} · 基础 ${formatMs(row.baselineLatencyMs)}`}
          title="网关延迟 = 原始延迟 - 模拟耗时 - 基础延迟"
          detailTitle="原始延迟 / 基础延迟"
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.generationSpeed,
      filterValue: (row) => [
        formatSpeed(row.generationSpeed),
        formatSpeed(row.throughputSpeed),
      ].join(' '),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.generationSpeed)}
          detail={`吞吐 ${formatSpeed(row.throughputSpeed)}`}
          title="生成速度按输出 Tokens 计算"
          detailTitle="吞吐速度按输入 + 输出 Tokens 与生成阶段耗时计算"
        />
      ),
    },
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => row.totalMs,
      filterValue: (row) => formatMs(row.totalMs),
      cell: (row) => <TableMetricCell value={formatMs(row.totalMs)} />,
    },
    {
      key: 'details',
      header: '详情',
      minWidth: 88,
      filterValue: (row) => row.details === null ? '' : JSON.stringify(row.details),
      cell: (row) => row.details === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <div className="w-24 max-w-24">
              <JsonValueTag
                value={row.details}
                label="请求详情"
                description="该条测试请求的完整附加信息"
                maxLength={16}
              />
            </div>
          ),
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
      key: 'size',
      header: '请求 / 响应大小',
      align: 'right',
      minWidth: 136,
      defaultHidden: true,
      sortValue: (row) => row.requestBytes + row.responseBytes,
      filterValue: (row) => `${formatBytes(row.requestBytes)} ${formatBytes(row.responseBytes)}`,
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-ui-xs">
          {formatBytes(row.requestBytes)} / {formatBytes(row.responseBytes)}
        </span>
      ),
    },
    {
      key: 'inputTokens',
      header: '输入 Tokens',
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputTokens,
      cell: (row) => <span className="font-mono">{row.inputTokens ?? '-'}</span>,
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
      key: 'expected',
      header: '期望延迟 / 速度',
      align: 'right',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.expectedLatencyMs,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          <span>{formatMs(row.expectedLatencyMs)}</span>
          <span>{formatSpeed(row.expectedGenerationSpeed)}</span>
        </div>
      ),
    },
    {
      key: 'time',
      header: '开始时间',
      minWidth: 136,
      defaultHidden: true,
      sortValue: (row) => row.startedTime,
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startedTime)}
        </span>
      ),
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
