import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Badge } from '@taicode/common-web/ui'

import {
  formatDate,
  formatDuration,
  formatMs,
  formatPercent,
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'

import type { TestRunView } from '@root/services/mimicai'

interface ReportTableProps {
  readonly runs: readonly TestRunView[]
  readonly totalCount: number
  readonly loading: boolean
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

export function ReportTable(props: ReportTableProps) {
  const { runs, totalCount, loading, cancellingId, onView, onCancel } = props

  const columns: readonly DataTableColumn<TestRunView>[] = [
    {
      key: 'report',
      header: '报告',
      minWidth: 240,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[320px] items-center gap-2">
          <RouterNavigationLink
            to={`/reports/${encodeURIComponent(row.id)}`}
            title={row.taskName}
            className="min-w-0 truncate font-medium text-foreground outline-none transition-colors hover:text-(--cf-primary) hover:underline focus-visible:rounded-(--radius-ui-xs) focus-visible:ring-2 focus-visible:ring-ring"
          >
            {row.taskName}
          </RouterNavigationLink>
          <Badge
            variant={row.trigger === 'schedule' || row.trigger === 'scheduled' ? 'info' : 'secondary'}
            className="shrink-0"
          >
            {runTriggerLabel(row.trigger)}
          </Badge>
        </div>
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 96,
      sortValue: (row) => row.status,
      cell: (row) => (
        <StatusText tone={statusTone(row.status)}>
          {runStatusLabel(row.status)}
        </StatusText>
      ),
    },
    {
      key: 'samples',
      header: '正式请求',
      align: 'right',
      minWidth: 80,
      sortValue: (row) => row.formalRequestCount,
      cell: (row) => (
        <span className="font-mono">{row.formalRequestCount}</span>
      ),
    },
    {
      key: 'successRate',
      header: '成功率',
      align: 'right',
      minWidth: 88,
      sortValue: (row) => row.summary.total === 0 ? null : row.summary.success / row.summary.total,
      cell: (row) => (
        <span className="font-mono">
          {row.summary.total === 0
            ? '-'
            : formatPercent(row.summary.success / row.summary.total)}
        </span>
      ),
    },
    {
      key: 'latency',
      header: '延迟 P50',
      align: 'right',
      minWidth: 96,
      sortValue: (row) => row.summary.latencyP50Ms,
      cell: (row) => (
        <span className="font-mono">{formatMs(row.summary.latencyP50Ms)}</span>
      ),
    },
    {
      key: 'gatewayLatency',
      header: '网关延迟 P50',
      align: 'right',
      minWidth: 112,
      sortValue: (row) => row.summary.gatewayLatencyP50Ms,
      cell: (row) => (
        <span className="font-mono">{formatMs(row.summary.gatewayLatencyP50Ms)}</span>
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 112,
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => (
        <span className="font-mono">{formatSpeed(row.summary.generationSpeedAvg)}</span>
      ),
    },
    {
      key: 'throughput',
      header: '吞吐速度',
      align: 'right',
      minWidth: 112,
      sortValue: (row) => row.summary.throughputSpeedAvg,
      cell: (row) => (
        <span className="font-mono">{formatSpeed(row.summary.throughputSpeedAvg)}</span>
      ),
    },
    {
      key: 'duration',
      header: '耗时',
      align: 'right',
      minWidth: 88,
      sortValue: (row) => row.summary.durationMs,
      cell: (row) => (
        <span className="font-mono">{formatDuration(row.summary.durationMs)}</span>
      ),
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
      key: 'id',
      header: '报告编号',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'failed',
      header: '失败请求',
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.summary.failed,
      cell: (row) => <span className="font-mono">{row.summary.failed}</span>,
    },
    {
      key: 'totalP95',
      header: '总耗时 P95',
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.summary.totalP95Ms,
      cell: (row) => <span className="font-mono">{formatMs(row.summary.totalP95Ms)}</span>,
    },
    {
      key: 'totalRequests',
      header: '全部请求',
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.requestCount,
      cell: (row) => <span className="font-mono">{row.requestCount}</span>,
    },
    {
      key: 'baseline',
      header: '基础探测',
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.baselineRequestCount,
      cell: (row) => <span className="font-mono">{row.baselineRequestCount}</span>,
    },
    {
      key: 'warmup',
      header: '预热请求',
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.warmupRequestCount,
      cell: (row) => <span className="font-mono">{row.warmupRequestCount}</span>,
    },
    {
      key: 'created',
      header: '创建时间',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.createdTime,
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.createdTime)}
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
        const cancellable = isRunActive(row.status)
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
          description="在测试任务中运行一次任务后，这里会生成网关真实延迟、生成速度和吞吐速度报告。"
        />
      )}
    />
  )
}
