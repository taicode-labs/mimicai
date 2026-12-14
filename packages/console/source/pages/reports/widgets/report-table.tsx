import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate, formatDuration, formatMs, formatNumber, formatPercent, statusTone } from '@root/format'

import type { TestRunView } from '@root/services/mimicai'

interface ReportTableProps {
  readonly runs: readonly TestRunView[]
  readonly totalCount: number
  readonly loading: boolean
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

function statusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return '等待中'
    case 'running':
      return '运行中'
    case 'success':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    default:
      return status
  }
}

function triggerLabel(trigger: string): string {
  switch (trigger.toLowerCase()) {
    case 'manual':
      return '手动'
    case 'schedule':
    case 'scheduled':
      return '定时'
    case 'once':
      return '单次'
    default:
      return trigger
  }
}

export function ReportTable(props: ReportTableProps) {
  const { runs, totalCount, loading, cancellingId, onView, onCancel } = props

  const columns: readonly DataTableColumn<TestRunView>[] = [
    {
      key: 'report',
      header: '报告',
      minWidth: 200,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="min-w-0 max-w-[230px]">
          <div className="truncate font-medium">{row.taskName}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-ui-xs text-muted-foreground">
            <Badge variant="outline">{triggerLabel(row.trigger)}</Badge>
            <span className="min-w-0 flex-1 truncate font-mono" title={row.id}>{row.id}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 90,
      sortValue: (row) => row.status,
      cell: (row) => (
        <StatusText tone={statusTone(row.status)}>
          {statusLabel(row.status)}
        </StatusText>
      ),
    },
    {
      key: 'samples',
      header: '请求与成功率',
      align: 'right',
      minWidth: 118,
      sortValue: (row) => row.sampleCount,
      cell: (row) => (
        <div className="font-mono text-ui-xs">
          <div>{row.summary === null ? `${row.sampleCount} 条` : `${row.summary.success} / ${row.summary.total}`}</div>
          <div className="text-muted-foreground">
            {row.summary === null ? '等待汇总' : `失败率 ${formatPercent(row.summary.errorRate)}`}
          </div>
        </div>
      ),
    },
    {
      key: 'latency',
      header: 'TTFT / TPS',
      align: 'right',
      minWidth: 108,
      sortValue: (row) => row.summary?.ttftP50 ?? null,
      cell: (row) => (
        <div className="font-mono text-ui-xs">
          <div>{formatMs(row.summary?.ttftP50 ?? null)}</div>
          <div className="text-muted-foreground">{formatNumber(row.summary?.tpsAvg ?? null)} TPS</div>
        </div>
      ),
    },
    {
      key: 'duration',
      header: '耗时',
      align: 'right',
      minWidth: 80,
      sortValue: (row) => row.summary?.durationMs ?? null,
      cell: (row) => <span className="font-mono">{formatDuration(row.summary?.durationMs ?? null)}</span>,
    },
    {
      key: 'time',
      header: '开始时间',
      minWidth: 132,
      sortValue: (row) => row.startedTime ?? row.createdTime,
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startedTime ?? row.createdTime)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => {
        const cancellable = row.status === 'Pending' || row.status === 'Running'
        return (
          <ListActions>
            <ListAction
              icon={<EyeIcon />}
              label="查看"
              onClick={() => onView(row)}
            />
            {cancellable ? (
              <ListAction
                icon={<XCircleIcon />}
                label={cancellingId === row.id ? '取消中' : '取消'}
                tone="danger"
                disabled={cancellingId === row.id}
                onClick={() => onCancel(row)}
              />
            ) : null}
          </ListActions>
        )
      },
    },
  ]

  return (
    <DataTable
      storageKey="test-reports"
      filterMode="external"
      columns={columns}
      rows={runs}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<BarChart3Icon />}
          title="还没有测试报告"
          description="在测试任务中运行一次任务后，这里会生成网关时延与吞吐报告。"
        />
      )}
    />
  )
}
