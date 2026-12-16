import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import { formatPercent } from '@taicode/common-base/format'

import {
  isRunActive,
  runStatusLabel,
  runTriggerLabel,
  statusTone,
} from '@root/format'
import {
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  latencyIntervalDetail,
  speedLossIntervalDetail,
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

function waitingForFormal(run: TestRunView): boolean {
  return isRunActive(run.status) && run.conclusion.formal.total === 0
}

function reportValidityDetail(run: TestRunView): string {
  if (waitingForFormal(run)) {
    return run.requestCount === 0 ? '等待基础探测' : '基础探测与预热进行中'
  }
  const reason = conclusionReasonText(run.conclusion)
  if (reason !== null) return reason
  return `正式样本 ${run.conclusion.formal.usable}/${run.conclusion.formal.total}`
}

function ReportMobileItem(props: ReportMobileItemProps) {
  const { run, cancellingId } = props
  const pending = waitingForFormal(run)
  const unit = trustedPrimaryUnit(run.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const generationLoss = unit?.generationSpeedLoss ?? null
  const throughputLoss = unit?.throughputSpeedLoss ?? null
  const failure = run.conclusion.formal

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
            {formatDate(run.startedTime ?? run.createdTime)}
          </p>
        </div>
        <StatusText tone={statusTone(run.status)} className="shrink-0 text-ui-xs">
          {runStatusLabel(run.status)}
        </StatusText>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <ProtocolReference
          protocol={run.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
        <span
          className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground"
          title={run.gatewayName}
        >
          {run.gatewayName}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-0.5">
        <StatusText tone={pending ? 'info' : validityTone(run.conclusion.validity)} className="text-ui-xs">
          {pending ? '测量中' : validityLabel(run.conclusion.validity)}
        </StatusText>
        <span className="line-clamp-2 text-ui-2xs leading-4 text-muted-foreground">
          {reportValidityDetail(run)}
        </span>
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="网关额外延迟"
          value={latency === null ? '—' : formatSignedMilliseconds(latency.estimateMilliseconds)}
          detail={latency === null
            ? pending ? '等待正式样本' : '不展示不可信结论'
            : latencyIntervalDetail(latency)}
          mono
        />
        <MobileMetric
          label="生成速度损失"
          value={formatSignedRatio(generationLoss?.estimate)}
          detail={speedLossIntervalDetail(generationLoss)}
          mono
        />
        <MobileMetric
          label="吞吐速度损失"
          value={formatSignedRatio(throughputLoss?.estimate)}
          detail={speedLossIntervalDetail(throughputLoss)}
          mono
        />
        <MobileMetric
          label="失败率"
          value={failure.failureRate === null ? '—' : formatPercent(failure.failureRate)}
          detail={failure.total === 0
            ? pending ? '等待正式样本' : '暂无正式样本'
            : `${failure.failed} / ${failure.total} 条失败`}
          mono
        />
        {run.turbo === null ? null : (
          <MobileMetric
            label="Turbo 最大稳定并发"
            value={run.turbo.maxStableConcurrency ?? '未稳定'}
            detail={`停止原因：${turboStopReasonLabel(run.turbo.stopReason)}`}
            mono
          />
        )}
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {formatDate(run.startedTime ?? run.createdTime)}
        </span>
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
      </MobileListFooter>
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
      minWidth: 176,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[190px] flex-col gap-0.5">
          <span className="min-w-0 truncate font-medium" title={row.taskName}>
            {row.taskName}
          </span>
          <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
            <StatusText
              tone={statusTone(row.status)}
              className="shrink-0 text-ui-xs"
            >
              {runStatusLabel(row.status)}
            </StatusText>
            <span className="text-ui-2xs text-muted-foreground">
              {runTriggerLabel(row.trigger)}
            </span>
            <span
              className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground"
              title={formatDate(row.startedTime ?? row.createdTime)}
            >
              {formatDate(row.startedTime ?? row.createdTime)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'subject',
      header: '测量对象',
      minWidth: 160,
      sortValue: (row) => [
        row.gatewayName,
        protocolById.get(row.protocol)?.title ?? row.protocol,
      ].join(':'),
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <div className="flex min-w-0 max-w-[180px] flex-col items-start gap-0.5">
            <ProtocolReference
              protocol={row.protocol}
              label={protocol?.title}
              iconKey={protocol?.iconKey}
            />
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={row.gatewayName}
            >
              {row.gatewayName}
            </span>
          </div>
        )
      },
    },
    {
      key: 'validity',
      header: '测量有效性',
      minWidth: 150,
      sortValue: (row) => row.conclusion.validity,
      cell: (row) => {
        const pending = waitingForFormal(row)
        return (
          <div
            className="flex min-w-0 max-w-[180px] flex-col items-start gap-0.5"
            title={conclusionReasonText(row.conclusion) ?? undefined}
          >
            <StatusText tone={pending ? 'info' : validityTone(row.conclusion.validity)}>
              {pending ? '测量中' : validityLabel(row.conclusion.validity)}
            </StatusText>
            <span className="block max-w-full truncate text-ui-2xs text-muted-foreground">
              {reportValidityDetail(row)}
            </span>
          </div>
        )
      },
    },
    {
      key: 'turbo',
      header: 'Turbo 容量',
      align: 'right',
      minWidth: 112,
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
      key: 'latency',
      header: '网关额外延迟',
      align: 'right',
      minWidth: 132,
      sortValue: (row) => trustedPrimaryUnit(row.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null,
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const pending = waitingForFormal(row)
        return (
          <TableMetricCell
            value={latency === null ? '—' : formatSignedMilliseconds(latency.estimateMilliseconds)}
            detail={latency === null
              ? pending ? '等待正式样本' : '不展示不可信结论'
              : latencyIntervalDetail(latency)}
            title="服务端选定的主实验单元；扣除了模拟耗时与基础探测"
          />
        )
      },
    },
    {
      key: 'generationSpeedLoss',
      header: '生成速度损失',
      align: 'right',
      minWidth: 142,
      sortValue: (row) => trustedPrimaryUnit(row.conclusion)?.generationSpeedLoss?.estimate ?? null,
      cell: (row) => {
        const estimate = trustedPrimaryUnit(row.conclusion)?.generationSpeedLoss ?? null
        return (
          <TableMetricCell
            value={formatSignedRatio(estimate?.estimate)}
            detail={speedLossIntervalDetail(estimate)}
            title="生成速度相对模拟基准的带符号损失；负值表示速度提升"
          />
        )
      },
    },
    {
      key: 'throughputSpeedLoss',
      header: '吞吐速度损失',
      align: 'right',
      minWidth: 142,
      sortValue: (row) => trustedPrimaryUnit(row.conclusion)?.throughputSpeedLoss?.estimate ?? null,
      cell: (row) => {
        const estimate = trustedPrimaryUnit(row.conclusion)?.throughputSpeedLoss ?? null
        return (
          <TableMetricCell
            value={formatSignedRatio(estimate?.estimate)}
            detail={speedLossIntervalDetail(estimate)}
            title="吞吐速度相对模拟基准的带符号损失；负值表示速度提升"
          />
        )
      },
    },
    {
      key: 'stability',
      header: '稳定性',
      align: 'right',
      minWidth: 92,
      sortValue: (row) => row.conclusion.formal.failureRate,
      cell: (row) => {
        const formal = row.conclusion.formal
        const pending = waitingForFormal(row)
        return (
          <TableMetricCell
            value={formal.failureRate === null ? '—' : formatPercent(formal.failureRate)}
            detail={formal.total === 0
              ? pending ? '等待正式样本' : '暂无样本'
              : `${formal.failed} / ${formal.total} 失败`}
            title={`成功 ${formal.successful} 条，可用 ${formal.usable} 条`}
          />
        )
      },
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
          detail={`正式 ${row.formalRequestCount} · 基础 ${row.baselineRequestCount} · 预热 ${row.warmupRequestCount}`}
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
      minWidth: 80,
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
      storageKey="test-reports-v5"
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
          description="运行测试任务后，这里会按测量有效性汇总网关额外延迟与速度损失。"
        />
      )}
    />
  )
}
