import { ListTreeIcon } from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { Empty, JsonValueTag, StatusText } from '@taicode/common-web/components'
import { Badge } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import { formatBytes, formatMs } from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import type { MeasurementLabels } from '@root/measurement'

import type { RunSample } from '@root/services/mimicai'

interface ReportRequestTableProps {
  readonly requests: readonly RunSample[]
  readonly totalCount: number
  readonly loading: boolean
  readonly labels: MeasurementLabels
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
      minWidth: 128,
      sortValue: (row) => row.offsetMs,
      filterValue: (row) => `${phaseLabel(row.phase)} #${row.sequence + 1} ${row.method} ${row.path}`,
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
          <span className="w-6 shrink-0 text-right font-mono text-ui-xs tabular-nums text-muted-foreground">
            #{row.sequence + 1}
          </span>
          <Badge variant={phaseVariant(row.phase)}>{phaseLabel(row.phase)}</Badge>
        </div>
      ),
    },
    {
      key: 'concurrency',
      header: '并发',
      align: 'right',
      minWidth: 64,
      sortValue: (row) => row.concurrency ?? -1,
      filterValue: (row) => row.concurrency?.toString() ?? '',
      cell: (row) => row.concurrency === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <span className="font-mono text-ui-sm tabular-nums text-foreground">
              {row.concurrency}
            </span>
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
      minWidth: 68,
      sortValue: (row) => row.protocol ?? '',
      filterValue: (row) => row.protocol ?? '',
      cell: (row) => row.protocol === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <ProtocolReference
              protocol={row.protocol}
              iconOnly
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
          detail={`${props.labels.latencyLabel} ${formatMs(row.latencyMs)} · 基础 ${formatMs(row.baselineLatencyMs)}`}
          title={`网关延迟 = ${props.labels.latencyLabel} - 模拟耗时 - 基础延迟`}
          detailTitle={`${props.labels.latencyLabel} / 基础延迟`}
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
        formatSpeed(row.generationSpeed, props.labels.speedUnit),
        formatSpeed(row.throughputSpeed, props.labels.speedUnit),
      ].join(' '),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.generationSpeed, props.labels.speedUnit)}
          detail={`吞吐 ${formatSpeed(row.throughputSpeed, props.labels.speedUnit)}`}
          title={`生成速度 = 输出 ${props.labels.usageLabel} / 生成耗时`}
          detailTitle={`吞吐速度 =（输入 + 输出 ${props.labels.usageLabel}）/ 生成耗时`}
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
      key: 'inputUnits',
      header: props.labels.inputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputUnits,
      cell: (row) => <span className="font-mono">{row.inputUnits ?? '-'}</span>,
    },
    {
      key: 'outputUnits',
      header: props.labels.outputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.outputUnits,
      cell: (row) => <span className="font-mono">{row.outputUnits ?? '-'}</span>,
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
          <span>{formatSpeed(row.expectedGenerationSpeed, props.labels.speedUnit)}</span>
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
