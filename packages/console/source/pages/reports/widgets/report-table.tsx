import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDateTime, formatRelativeTime } from '@taicode/common-base/datetime'
import { formatPercent } from '@taicode/common-base/format'

import {
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import {
  GENERATION_SPEED_LOSS_LABEL,
  THROUGHPUT_SPEED_LOSS_LABEL,
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLossLabel,
  latencyIntervalDetail,
  speedLossEstimateTitle,
  trustedPrimaryUnit,
  turboStopReasonLabel,
  validityLabel,
  validityTone,
} from '@root/measurement'

import type { DatasetProtocol, TestRunView } from '@root/services/mimicai'

interface ReportTableProps {
  readonly runs: readonly TestRunView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

interface ReportMobileItemProps {
  readonly run: TestRunView
  readonly protocolTitle: string | null
  readonly protocolIconKey: string | null
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

function ReportMobileItem(props: ReportMobileItemProps) {
  const { run, cancellingId } = props
  const protocolLabel = props.protocolTitle ?? run.protocol
  const measuring = isRunActive(run.status)
  const unit = trustedPrimaryUnit(run.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const generationSpeedLoss = unit?.generationSpeedLoss ?? null
  const throughputSpeedLoss = unit?.throughputSpeedLoss ?? null
  const failure = run.conclusion.formal
  const reason = measuring ? null : conclusionReasonText(run.conclusion)
  const showReason = run.conclusion.validity !== 'valid' && reason !== null

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
            {run.taskName}
          </h3>
          <p className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {runTriggerLabel(run.trigger)}
            {' · '}
            {formatDateTime(run.startedTime ?? run.createdTime)}
          </p>
        </div>
        <StatusText tone={statusTone(run.status)} size="xs" className="shrink-0">
          {runStatusLabel(run.status)}
        </StatusText>
      </div>

      <div className="flex min-w-0 items-center justify-between gap-3">
        <span
          className="min-w-0 flex-1 truncate text-ui-xs text-foreground"
          title={run.gatewayName}
        >
          {run.gatewayName}
        </span>
        <ProtocolReference
          iconOnly
          ariaLabel={`查看报告 ${run.taskName} 使用的协议：${protocolLabel}`}
          protocol={run.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-0.5">
        <StatusText
          tone={measuring ? 'info' : validityTone(run.conclusion.validity)}
          size="xs"
        >
          {measuring ? '测量中' : validityLabel(run.conclusion.validity)}
        </StatusText>
        {showReason ? (
          <span className="truncate text-ui-2xs text-muted-foreground" title={reason}>
            {reason}
          </span>
        ) : null}
      </div>

      <MobileMetricList
        items={[
          {
            key: 'latency-loss',
            label: '延迟损失',
            value: latency === null
              ? '—'
              : formatSignedMilliseconds(latency.estimateMilliseconds),
            mono: true,
          },
          {
            key: 'generation-speed-loss',
            label: GENERATION_SPEED_LOSS_LABEL,
            value: formatSignedRatio(generationSpeedLoss?.estimate),
            mono: true,
          },
          {
            key: 'throughput-speed-loss',
            label: THROUGHPUT_SPEED_LOSS_LABEL,
            value: formatSignedRatio(throughputSpeedLoss?.estimate),
            mono: true,
          },
          {
            key: 'failure-rate',
            label: '失败率',
            value: failure.failureRate === null ? '—' : formatPercent(failure.failureRate),
            mono: true,
          },
        ]}
      />

      <div className="flex min-w-0 items-center justify-end border-t border-(--cf-line-overlay) pt-2.5">
        <TableRowActions
          menuLabel={`更多报告操作：${run.taskName}`}
          primary={{
            icon: <EyeIcon />,
            label: '查看',
            onClick: () => props.onView(run),
          }}
          actions={isRunActive(run.status)
            ? [{
                key: 'cancel',
                icon: <XCircleIcon />,
                label: cancellingId === run.id ? '取消中' : '取消运行',
                tone: 'danger',
                disabled: cancellingId === run.id,
                onClick: () => props.onCancel(run),
              }]
            : []}
        />
      </div>
    </article>
  )
}

export function ReportTable(props: ReportTableProps) {
  const {
    runs,
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    cancellingId,
    onView,
    onCancel,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<TestRunView>[] = [
    {
      key: 'report',
      header: '报告',
      minWidth: 150,
      sortValue: (row) => row.taskName,
      cell: (row) => {
        const time = row.startedTime ?? row.createdTime
        const exactTime = formatDateTime(time)
        return (
          <div className="flex min-w-0 max-w-[190px] flex-col gap-0.5">
            <span className="min-w-0 truncate font-medium" title={row.taskName}>
              {row.taskName}
            </span>
            <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              <StatusText
                tone={statusTone(row.status)}
                size="xs"
                className="shrink-0"
              >
                {runStatusLabel(row.status)}
              </StatusText>
              <span
                className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground"
                title={exactTime}
              >
                {formatRelativeTime(time)}
              </span>
            </div>
          </div>
        )
      },
    },
    {
      key: 'trigger',
      header: '触发',
      minWidth: 56,
      sortValue: (row) => row.trigger,
      cell: (row) => (
        <span className="text-ui-xs text-foreground">{runTriggerLabel(row.trigger)}</span>
      ),
    },
    {
      key: 'gateway',
      header: '网关',
      minWidth: 130,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <span
          className="block max-w-[190px] truncate text-ui-xs text-foreground"
          title={row.gatewayName}
        >
          {row.gatewayName}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 60,
      sortValue: (row) => protocolById.get(row.protocol)?.title ?? row.protocol,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        const protocolLabel = protocol?.title ?? row.protocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={`查看报告 ${row.taskName} 使用的协议：${protocolLabel}`}
            protocol={row.protocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'validity',
      header: '测量状态',
      minWidth: 92,
      sortValue: (row) => row.conclusion.validity,
      cell: (row) => {
        const measuring = isRunActive(row.status)
        const reason = measuring ? null : conclusionReasonText(row.conclusion)
        const showReason = row.conclusion.validity !== 'valid' && reason !== null
        return (
          <div
            className="flex min-w-0 max-w-[92px] flex-col items-start gap-0.5"
            title={reason ?? undefined}
          >
            <StatusText
              tone={measuring ? 'info' : validityTone(row.conclusion.validity)}
              size="xs"
            >
              {measuring ? '测量中' : validityLabel(row.conclusion.validity)}
            </StatusText>
            {showReason ? (
              <span className="block max-w-full truncate text-ui-2xs text-muted-foreground">
                {reason}
              </span>
            ) : null}
          </div>
        )
      },
    },
    {
      key: 'latency',
      header: '延迟损失',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => trustedPrimaryUnit(row.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const value = latency === null
          ? '—'
          : formatSignedMilliseconds(latency.estimateMilliseconds)
        const title = latency === null
          ? isRunActive(row.status)
            ? '运行中，等待可用的延迟损失结论'
            : '没有可展示的可信延迟损失结论'
          : `${gatewayLossLabel(row.gatewayName)}：${value}；${latencyIntervalDetail(latency)}；${gatewayLatencyLossExplanation(row.gatewayName)}`
        return (
          <TableMetricCell
            value={value}
            title={title}
          />
        )
      },
    },
    {
      key: 'generationSpeedLoss',
      header: GENERATION_SPEED_LOSS_LABEL,
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.generationSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const generation = unit?.generationSpeedLoss ?? null
        const value = formatSignedRatio(generation?.estimate)
        const title = generation === null
          ? isRunActive(row.status)
            ? `运行中，等待可用的${GENERATION_SPEED_LOSS_LABEL}结论`
            : `没有可展示的可信${GENERATION_SPEED_LOSS_LABEL}结论`
          : speedLossEstimateTitle(GENERATION_SPEED_LOSS_LABEL, generation)
        return (
          <TableMetricCell
            value={value}
            title={title}
          />
        )
      },
    },
    {
      key: 'throughputSpeedLoss',
      header: THROUGHPUT_SPEED_LOSS_LABEL,
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.throughputSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const throughput = unit?.throughputSpeedLoss ?? null
        const value = formatSignedRatio(throughput?.estimate)
        const title = throughput === null
          ? isRunActive(row.status)
            ? `运行中，等待可用的${THROUGHPUT_SPEED_LOSS_LABEL}结论`
            : `没有可展示的可信${THROUGHPUT_SPEED_LOSS_LABEL}结论`
          : speedLossEstimateTitle(THROUGHPUT_SPEED_LOSS_LABEL, throughput)
        return (
          <TableMetricCell
            value={value}
            title={title}
          />
        )
      },
    },
    {
      key: 'stability',
      header: '失败率',
      align: 'right',
      minWidth: 72,
      sortValue: (row) => row.conclusion.formal.failureRate,
      cell: (row) => {
        const formal = row.conclusion.formal
        const value = formal.failureRate === null
          ? '—'
          : formatPercent(formal.failureRate)
        return (
          <TableMetricCell
            value={value}
            title={formal.total === 0
              ? '尚无正式请求样本'
              : `正式请求 ${formal.total} 条，失败 ${formal.failed} 条，成功 ${formal.successful} 条`}
          />
        )
      },
    },
    {
      key: 'latencyDetail',
      header: '延迟区间',
      align: 'right',
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => trustedPrimaryUnit(row.conclusion)?.gatewayLatency?.sampleSize ?? null,
      cell: (row) => {
        const latency = trustedPrimaryUnit(row.conclusion)?.gatewayLatency ?? null
        return (
          <span
            className="block max-w-[210px] truncate font-mono text-ui-xs text-muted-foreground"
            title={latency === null ? undefined : latencyIntervalDetail(latency)}
          >
            {latency === null ? '—' : latencyIntervalDetail(latency)}
          </span>
        )
      },
    },
    {
      key: 'turbo',
      header: 'Turbo 容量',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.turbo?.maxStableConcurrency ?? null,
      cell: (row) => row.turbo === null ? (
        <span className="text-ui-xs text-muted-foreground">—</span>
      ) : (
        <TableMetricCell
          value={row.turbo.maxStableConcurrency === null
            ? '未稳定'
            : `并发 ${row.turbo.maxStableConcurrency}`}
          detail={`停止：${turboStopReasonLabel(row.turbo.stopReason)}`}
          title="Turbo 在稳定条件下达到的最高并发，以及停止继续加压的原因"
        />
      ),
    },
    {
      key: 'requests',
      header: '请求组成',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.requestCount,
      cell: (row) => (
        <TableMetricCell
          value={row.requestCount}
          detail={`正式 ${row.formalRequestCount} · 探测 ${row.probeRequestCount}`}
        />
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
      key: 'gatewayId',
      header: '网关标识',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.gatewayId,
      cell: (row) => <IdCell value={row.gatewayId} />,
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 72,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => {
        const cancellable = isRunActive(row.status)
        return (
          <TableRowActions
            menuLabel={`更多报告操作：${row.taskName}`}
            primary={{
              icon: <EyeIcon />,
              label: '查看',
              onClick: () => onView(row),
            }}
            actions={cancellable
              ? [{
                  key: 'cancel',
                  icon: <XCircleIcon />,
                  label: cancellingId === row.id ? '取消中' : '取消运行',
                  tone: 'danger',
                  disabled: cancellingId === row.id,
                  onClick: () => onCancel(row),
                }]
              : []}
          />
        )
      },
    },
  ]

  return (
    <DataTable
      storageKey="test-reports-v9"
      filterMode="external"
      columns={columns}
      rows={runs}
      rowKey={(row) => row.id}
      mobile={{
        label: '测试报告列表',
        renderItem: (run) => {
          const protocol = protocolById.get(run.protocol)
          return (
            <ReportMobileItem
              run={run}
              protocolTitle={protocol?.title ?? null}
              protocolIconKey={protocol?.iconKey ?? null}
              cancellingId={cancellingId}
              onView={onView}
              onCancel={onCancel}
            />
          )
        },
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity="测试报告" onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<BarChart3Icon />}
          title="还没有测试报告"
          description="运行测试任务后，这里会按测量状态汇总延迟损失与速度损失。"
        />
      )}
    />
  )
}
