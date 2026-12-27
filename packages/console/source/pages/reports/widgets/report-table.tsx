import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
  type DataTableSort,
} from '@root/base/data-table'
import { MetricTooltip } from '@root/base/metric-tooltip'
import { ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import {
  EmptyView,
  IdCell,
  Pagination,
  StatusText,
} from '@taicode/common-web/components'
import { formatDateTime, formatRelativeTime } from '@taicode/common-base/datetime'
import { formatPercent } from '@taicode/common-base/format'

import {
  isExecutionActive,
  executionStatusLabel,
  executionTriggerLabel,
  statusTone,
} from '@root/format'
import {
  failureRateExplanation,
  gatewayDurationLossDirection,
  gatewayDurationLossExplanation,
  gatewayDurationLossLabel,
  gatewayLatencyLossDirection,
  generationSpeedLossExplanation,
  generationSpeedLossDirection,
  generationSpeedLossLabel,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
  throughputSpeedLossLabel,
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  latencyIntervalDetail,
  trustedPrimaryUnit,
  turboStopReasonLabel,
  validityLabel,
  validityTone,
} from '@root/measurement'

import type { DatasetProtocol, TestExecutionView } from '@root/services/mimicai'
import { translate } from '@root/locale'

interface ReportTableProps {
  readonly executions: readonly TestExecutionView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly pageIndex: number
  readonly pageSize: number
  readonly sort: DataTableSort | null
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly onPageChange: (page: number) => void
  readonly onSortChange: (sort: DataTableSort | null) => void
  readonly cancellingId: string | null
  readonly onView: (run: TestExecutionView) => void
  readonly onCancel: (run: TestExecutionView) => void
}

interface ReportMobileItemProps {
  readonly run: TestExecutionView
  readonly protocolTitle: string | null
  readonly protocolIconKey: string | null
  readonly cancellingId: string | null
  readonly onView: (run: TestExecutionView) => void
  readonly onCancel: (run: TestExecutionView) => void
}

function ReportMobileItem(props: ReportMobileItemProps) {
  const { run, cancellingId } = props
  const protocolLabel = props.protocolTitle ?? run.requestProtocol
  const measuring = isExecutionActive(run.status)
  const unit = trustedPrimaryUnit(run.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const duration = unit?.gatewayDuration ?? null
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
            {executionTriggerLabel(run.trigger)}
            {' · '}
            {formatDateTime(run.startedTime ?? run.createdTime)}
          </p>
        </div>
        <StatusText tone={statusTone(run.status)} size="xs" className="shrink-0">
          {executionStatusLabel(run.status)}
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
          ariaLabel={translate("查看报告 {value0} 使用的协议：{value1}", { value0: (run.taskName), value1: (protocolLabel) })}
          protocol={run.requestProtocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-0.5">
        <StatusText
          tone={measuring ? 'info' : validityTone(run.conclusion.validity)}
          size="xs"
        >
          {measuring ? translate("测量中") : validityLabel(run.conclusion.validity)}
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
            label: translate("延迟损失"),
            value: latency === null
              ? '—'
              : formatSignedMilliseconds(latency.estimateMilliseconds),
            tooltip: {
              title: gatewayLatencyLossLabel(run.gatewayName),
              description: gatewayLatencyLossExplanation(run.gatewayName),
              direction: gatewayLatencyLossDirection(),
              color: 'var(--chart-cat-1)',
            },
            mono: true,
          },
          {
            key: 'duration-loss',
            label: gatewayDurationLossLabel(),
            value: duration === null
              ? '—'
              : formatSignedMilliseconds(duration.estimateMilliseconds),
            tooltip: {
              title: gatewayDurationLossLabel(run.gatewayName),
              description: gatewayDurationLossExplanation(run.gatewayName),
              direction: gatewayDurationLossDirection(),
              color: 'var(--chart-cat-5)',
            },
            mono: true,
          },
          {
            key: 'generation-speed-loss',
            label: generationSpeedLossLabel(),
            value: formatSignedRatio(generationSpeedLoss?.estimate),
            tooltip: {
              title: generationSpeedLossLabel(),
              description: generationSpeedLossExplanation(),
              direction: generationSpeedLossDirection(),
              color: 'var(--chart-cat-1)',
            },
            mono: true,
          },
          {
            key: 'throughput-speed-loss',
            label: throughputSpeedLossLabel(),
            value: formatSignedRatio(throughputSpeedLoss?.estimate),
            tooltip: {
              title: throughputSpeedLossLabel(),
              description: throughputSpeedLossExplanation(),
              direction: throughputSpeedLossDirection(),
              color: 'var(--chart-cat-5)',
            },
            mono: true,
          },
          {
            key: 'failure-rate',
            label: translate("失败率"),
            value: failure.failureRate === null ? '—' : formatPercent(failure.failureRate),
            tooltip: {
              title: translate("失败率"),
              description: failureRateExplanation(),
              color: 'var(--destructive)',
            },
            mono: true,
          },
        ]}
      />

      <div className="flex min-w-0 items-center justify-end border-t border-(--cf-line-overlay) pt-2.5">
        <TableRowActions
          menuLabel={translate("更多报告操作：{value0}", { value0: (run.taskName) })}
          primary={{
            icon: <EyeIcon />,
            label: translate("查看"),
            onClick: () => props.onView(run),
          }}
          actions={isExecutionActive(run.status)
            ? [{
                key: 'cancel',
                icon: <XCircleIcon />,
                label: cancellingId === run.id ? translate("取消中") : translate("取消运行"),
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
    executions,
    protocols,
    totalCount,
    pageIndex,
    pageSize,
    sort,
    loading,
    filtering,
    onClearFilters,
    onPageChange,
    onSortChange,
    cancellingId,
    onView,
    onCancel,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<TestExecutionView>[] = [
    {
      key: 'report',
      header: translate("报告"),
      minWidth: 150,
      sortKey: 'startedTime',
      sortValue: (row) => Date.parse(row.startedTime ?? row.createdTime),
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
                {executionStatusLabel(row.status)}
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
      header: translate("触发"),
      minWidth: 56,
      sortKey: 'trigger',
      sortValue: (row) => row.trigger,
      cell: (row) => (
        <span className="text-ui-xs text-foreground">{executionTriggerLabel(row.trigger)}</span>
      ),
    },
    {
      key: 'gateway',
      header: translate("网关"),
      minWidth: 130,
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
      header: translate("协议"),
      minWidth: 60,
      cell: (row) => {
        const protocol = protocolById.get(row.requestProtocol)
        const protocolLabel = protocol?.title ?? row.requestProtocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={translate("查看报告 {value0} 使用的协议：{value1}", { value0: (row.taskName), value1: (protocolLabel) })}
            protocol={row.requestProtocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'validity',
      header: translate("测量状态"),
      minWidth: 92,
      cell: (row) => {
        const measuring = isExecutionActive(row.status)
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
              {measuring ? translate("测量中") : validityLabel(row.conclusion.validity)}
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
      header: translate("延迟损失"),
      align: 'right',
      minWidth: 84,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const value = latency === null
          ? '—'
          : formatSignedMilliseconds(latency.estimateMilliseconds)
        return (
          <TableMetricCell
            value={value}
            tooltip={{
              title: gatewayLatencyLossLabel(row.gatewayName),
              description: gatewayLatencyLossExplanation(row.gatewayName),
              direction: gatewayLatencyLossDirection(),
              color: 'var(--chart-cat-1)',
            }}
          />
        )
      },
    },
    {
      key: 'durationLoss',
      header: gatewayDurationLossLabel(),
      align: 'right',
      minWidth: 96,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const duration = unit?.gatewayDuration ?? null
        const value = duration === null
          ? '—'
          : formatSignedMilliseconds(duration.estimateMilliseconds)
        return (
          <TableMetricCell
            value={value}
            tooltip={{
              title: gatewayDurationLossLabel(row.gatewayName),
              description: gatewayDurationLossExplanation(row.gatewayName),
              direction: gatewayDurationLossDirection(),
              color: 'var(--chart-cat-5)',
            }}
          />
        )
      },
    },
    {
      key: 'generationSpeedLoss',
      header: generationSpeedLossLabel(),
      align: 'right',
      minWidth: 108,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const generation = unit?.generationSpeedLoss ?? null
        const value = formatSignedRatio(generation?.estimate)
        return (
          <TableMetricCell
            value={value}
            tooltip={{
              title: generationSpeedLossLabel(),
              description: generationSpeedLossExplanation(),
              direction: generationSpeedLossDirection(),
              color: 'var(--chart-cat-1)',
            }}
          />
        )
      },
    },
    {
      key: 'throughputSpeedLoss',
      header: throughputSpeedLossLabel(),
      align: 'right',
      minWidth: 108,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const throughput = unit?.throughputSpeedLoss ?? null
        const value = formatSignedRatio(throughput?.estimate)
        return (
          <TableMetricCell
            value={value}
            tooltip={{
              title: throughputSpeedLossLabel(),
              description: throughputSpeedLossExplanation(),
              direction: throughputSpeedLossDirection(),
              color: 'var(--chart-cat-5)',
            }}
          />
        )
      },
    },
    {
      key: 'stability',
      header: translate("失败率"),
      align: 'right',
      minWidth: 72,
      cell: (row) => {
        const formal = row.conclusion.formal
        const value = formal.failureRate === null
          ? '—'
          : formatPercent(formal.failureRate)
        return (
          <TableMetricCell
            value={value}
            tooltip={{
              title: translate("失败率"),
              description: failureRateExplanation(),
            }}
          />
        )
      },
    },
    {
      key: 'latencyDetail',
      header: translate("延迟区间"),
      align: 'right',
      minWidth: 180,
      defaultHidden: true,
      cell: (row) => {
        const latency = trustedPrimaryUnit(row.conclusion)?.gatewayLatency ?? null
        const value = latency === null ? '—' : latencyIntervalDetail(latency)
        if (latency === null) {
          return <span className="text-ui-xs text-muted-foreground">—</span>
        }
        return (
          <MetricTooltip
            title={translate("延迟区间")}
            description={translate("延迟损失的 95% 置信区间与样本量。")}
            color="var(--chart-cat-1)"
          >
            <span
              tabIndex={0}
              className="block max-w-[210px] truncate font-mono text-ui-xs text-muted-foreground"
            >
              {value}
            </span>
          </MetricTooltip>
        )
      },
    },
    {
      key: 'turbo',
      header: translate("Turbo 容量"),
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      cell: (row) => {
        if (row.turbo === null) {
          return <span className="text-ui-xs text-muted-foreground">—</span>
        }
        const value = row.turbo.maxStableConcurrency === null
          ? translate("未稳定")
          : translate("并发 {value0}", { value0: (row.turbo.maxStableConcurrency) })
        return (
          <TableMetricCell
            value={value}
            detail={translate("停止：{value0}", { value0: (turboStopReasonLabel(row.turbo.stopReason)) })}
            tooltip={{
              title: translate("Turbo 容量"),
              description: translate("最高稳定并发与停止原因。"),
              color: 'var(--chart-cat-1)',
            }}
          />
        )
      },
    },
    {
      key: 'requests',
      header: translate("请求组成"),
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortKey: 'requestCount',
      sortValue: (row) => row.requestCount,
      cell: (row) => (
        <TableMetricCell
          value={row.requestCount}
          detail={translate("测试请求 {value0} · 探测 {value1}", { value0: (row.formalRequestCount), value1: (row.probeRequestCount) })}
        />
      ),
    },
    {
      key: 'id',
      header: translate("报告编号"),
      minWidth: 160,
      defaultHidden: true,
      sortKey: 'id',
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'gatewayId',
      header: translate("网关标识"),
      minWidth: 160,
      defaultHidden: true,
      cell: (row) => <IdCell value={row.gatewayId} />,
    },
    {
      key: 'actions',
      header: translate("操作"),
      align: 'right',
      minWidth: 72,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => {
        const cancellable = isExecutionActive(row.status)
        return (
          <TableRowActions
            menuLabel={translate("更多报告操作：{value0}", { value0: (row.taskName) })}
            primary={{
              icon: <EyeIcon />,
              label: translate("查看"),
              onClick: () => onView(row),
            }}
            actions={cancellable
              ? [{
                  key: 'cancel',
                  icon: <XCircleIcon />,
                  label: cancellingId === row.id ? translate("取消中") : translate("取消运行"),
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
      storageKey="test-reports-v10"
      filterMode="external"
      sort={sort}
      onSortChange={onSortChange}
      columns={columns}
      rows={executions}
      rowKey={(row) => row.id}
      mobile={{
        label: translate("测试报告列表"),
        renderItem: (run) => {
          const protocol = protocolById.get(run.requestProtocol)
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
      footer={(
        <Pagination
          variant="full"
          currentPage={pageIndex}
          pageSize={pageSize}
          total={totalCount}
          onPageChange={onPageChange}
        />
      )}
      empty={filtering ? (
        <FilteredEmpty entity={translate("测试报告")} onClearFilters={onClearFilters} />
      ) : (
        <EmptyView
          icon={<BarChart3Icon />}
          title={translate("还没有测试报告")}
          description={translate("运行任务后，这里会显示延迟、耗时和速度损失。")}
        />
      )}
    />
  )
}
