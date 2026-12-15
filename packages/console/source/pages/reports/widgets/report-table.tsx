import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import { GatewayReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { measurementLabels } from '@root/measurement'

import type { DatasetProtocol, TestRunView } from '@root/services/mimicai'

interface ReportTableProps {
  readonly runs: readonly TestRunView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

export function ReportTable(props: ReportTableProps) {
  const { runs, protocols, totalCount, loading, cancellingId, onView, onCancel } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<TestRunView>[] = [
    {
      key: 'report',
      header: '报告',
      minWidth: 230,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[320px] items-center gap-1.5">
          <span className="min-w-0 truncate font-medium" title={row.taskName}>
            {row.taskName}
          </span>
          {row.config.turbo === true ? (
            <Badge variant="warning" className="shrink-0">Turbo</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'trigger',
      header: '触发模式',
      minWidth: 104,
      sortValue: (row) => row.trigger,
      cell: (row) => (
        <Badge variant={row.trigger.toLocaleLowerCase() === 'manual' ? 'default' : 'info'}>
          {runTriggerLabel(row.trigger)}
        </Badge>
      ),
    },
    {
      key: 'gateway',
      header: '目标网关',
      minWidth: 142,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <GatewayReference
          name={row.gatewayName}
          fields={[
            { label: '网关标识', value: row.gatewayId ?? '—', mono: row.gatewayId !== null },
            { label: '报告编号', value: row.id, mono: true },
          ]}
        />
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 90,
      sortValue: (row) => row.status,
      cell: (row) => (
        <span title={row.errorMessage ?? undefined}>
          <StatusText tone={statusTone(row.status)}>
            {runStatusLabel(row.status)}
          </StatusText>
        </span>
      ),
    },
    {
      key: 'latency',
      header: '网关延迟 P50',
      align: 'right',
      minWidth: 152,
      sortValue: (row) => row.summary.gatewayLatencyP50Ms ?? row.summary.latencyP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.summary.gatewayLatencyP50Ms)}
          detail={`原始 ${formatMs(row.summary.latencyP50Ms)}`}
          title="扣除 MimicAI 模拟耗时与基础延迟后的网关延迟 P50"
          detailTitle="未扣除基础延迟的原始延迟 P50"
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)}
            detail={`吞吐 ${formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}`}
            title={`平均生成速度 · 输出 ${labels.usageLabel}/生成耗时`}
            detailTitle={`平均吞吐速度 · 输入 + 输出 ${labels.usageLabel}/生成耗时`}
          />
        )
      },
    },
    {
      key: 'execution',
      header: '成功率 / 耗时',
      align: 'right',
      minWidth: 152,
      sortValue: (row) => row.summary.total === 0 ? null : row.summary.success / row.summary.total,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0
            ? '—'
            : formatPercent(row.summary.success / row.summary.total)}
          detail={`${row.summary.success}/${row.summary.total} 成功 · ${formatDuration(row.summary.durationMs)}`}
        />
      ),
    },
    {
      key: 'time',
      header: '开始时间',
      minWidth: 132,
      defaultHidden: true,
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
      key: 'requestCount',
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
      minWidth: 124,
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
