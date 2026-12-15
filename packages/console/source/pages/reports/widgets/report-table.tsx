import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import { GatewayReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import { speedLossRatio } from '@root/gateway-loss'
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
      minWidth: 188,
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
      minWidth: 88,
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
      minWidth: 130,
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
      minWidth: 88,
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
      header: '网关额外延迟 P50',
      align: 'right',
      minWidth: 146,
      sortValue: (row) => row.summary.gatewayLatencyP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.summary.gatewayLatencyP50Ms)}
          detail={`P95 ${formatMs(row.summary.gatewayLatencyP95Ms)}`}
          title="扣除 MimicAI 模拟耗时与基础探测后的网关额外延迟 P50"
          detailTitle={`网关额外延迟 P95；实测 P50 ${formatMs(row.summary.latencyP50Ms)}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '速度折损',
      align: 'right',
      minWidth: 172,
      sortValue: (row) => speedLossRatio(
        row.summary.generationSpeedAvg,
        row.summary.expectedGenerationSpeed,
      ),
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        const speedLoss = speedLossRatio(
          row.summary.generationSpeedAvg,
          row.summary.expectedGenerationSpeed,
        )
        return (
          <TableMetricCell
            value={speedLoss === null ? '—' : formatPercent(speedLoss)}
            detail={speedLoss === null
              ? undefined
              : `${formatNumber(row.summary.generationSpeedAvg, 1)} / ${formatNumber(row.summary.expectedGenerationSpeed, 1)} ${labels.speedUnit}`}
            title="速度折损 = max(0, 1 − 实测平均生成速度 / 模拟基准速度)"
            detailTitle={`实测均值 ${formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)} · 模拟基准 ${formatSpeed(row.summary.expectedGenerationSpeed, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'execution',
      header: '失败率',
      align: 'right',
      minWidth: 118,
      sortValue: (row) => row.summary.errorRate,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0
            ? '—'
            : formatPercent(row.summary.errorRate)}
          detail={row.summary.total === 0
            ? undefined
            : `${row.summary.failed} / ${row.summary.total}`}
          title={`失败请求占比；成功 ${row.summary.success} 条，耗时 ${formatMs(row.summary.durationMs)}`}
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
      minWidth: 84,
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
      storageKey="test-reports-v2"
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
          description="在测试任务中运行一次任务后，这里会汇总网关额外延迟、速度折损与失败率。"
        />
      )}
    />
  )
}
