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
import {
  ExperimentReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  isRunActive,
  requestSummaryLabel,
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
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

interface ReportMobileItemProps {
  readonly run: TestRunView
  readonly protocolTitle: string | null
  readonly speedUnit: string
  readonly cancellingId: string | null
  readonly onView: (run: TestRunView) => void
  readonly onCancel: (run: TestRunView) => void
}

function generationSpeedDetail(run: TestRunView, waitingForSamples: boolean): string {
  if (run.summary.generationSpeedAvg === null) {
    return waitingForSamples ? '等待正式样本' : '暂无生成速度'
  }
  return `模拟基准 ${formatNumber(run.summary.attribution.plan.generationSpeedAvg, 1)}`
}

function throughputSpeedDetail(run: TestRunView, speedUnit: string, waitingForSamples: boolean, includeUnit = true): string {
  if (run.summary.throughputSpeedAvg === null) {
    return waitingForSamples ? '等待正式样本' : '暂无吞吐速度'
  }
  return includeUnit
    ? `P50 ${formatSpeed(run.summary.throughputSpeedP50, speedUnit)}`
    : `P50 ${formatNumber(run.summary.throughputSpeedP50, 1)}`
}

function ReportMobileItem(props: ReportMobileItemProps) {
  const { run, protocolTitle, speedUnit, cancellingId } = props
  const latency = run.summary.attribution.gatewayLatency.p50Ms
  const latencyP95 = run.summary.attribution.gatewayLatency.p95Ms
  const waitingForSamples = isRunActive(run.status) && run.summary.total === 0

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {run.taskName}
            </h3>
            <span className="shrink-0 text-ui-2xs text-muted-foreground">
              {runTriggerLabel(run.trigger)}{run.config.turbo ? ' · Turbo' : ''}
            </span>
          </div>
        </div>
        <span className="shrink-0" title={run.errorMessage ?? undefined}>
          <StatusText tone={statusTone(run.status)} className="text-ui-xs">
            {runStatusLabel(run.status)}
          </StatusText>
        </span>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0">
          <ExperimentReference
            ariaLabel={`查看 ${run.taskName} 的实验配置`}
            gatewayName={run.gatewayName}
            gatewayId={run.gatewayId}
            gatewayBaseUrl={run.config.gatewayBaseUrl}
            protocol={run.config.protocol}
            protocolTitle={protocolTitle}
            path={run.config.path}
            streaming={run.config.streaming}
            cassetteName={run.config.cassetteName}
            prompt={run.config.prompt}
            profileName={run.config.timingProfileName}
            concurrency={run.config.concurrency}
            requestsPerStage={run.config.requestsPerStage}
            turbo={run.config.turbo}
            baselineRequests={run.config.baselineRequests}
            warmupRequests={run.config.warmupRequests}
          />
        </div>
        <span className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground" title={run.gatewayName}>
          {run.gatewayName}
        </span>
      </div>
      <p
        className="max-w-full truncate text-ui-2xs text-muted-foreground"
        title={requestSummaryLabel(run.config.streaming, run.config.cassetteName)}
      >
        {requestSummaryLabel(run.config.streaming, run.config.cassetteName)}
      </p>

      <MobileMetricGrid>
        <MobileMetric
          label="网关额外延迟"
          value={latency === null ? '—' : formatMs(latency)}
          detail={latency === null
            ? waitingForSamples ? '等待正式样本' : '暂无有效样本'
            : `P95 ${latencyP95 === null ? '—' : formatMs(latencyP95)}`}
          mono
        />
        <MobileMetric
          label="生成速度"
          value={formatSpeed(run.summary.generationSpeedAvg, speedUnit)}
          detail={generationSpeedDetail(run, waitingForSamples)}
          mono
        />
        <MobileMetric
          label="吞吐速度"
          value={formatSpeed(run.summary.throughputSpeedAvg, speedUnit)}
          detail={throughputSpeedDetail(run, speedUnit, waitingForSamples)}
          mono
        />
        <MobileMetric
          label="失败率"
          value={run.summary.total === 0 ? '—' : formatPercent(run.summary.errorRate)}
          detail={run.summary.total === 0
            ? waitingForSamples ? '等待正式样本' : '暂无样本'
            : `${run.summary.failed} / ${run.summary.total} 条样本`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          <span>{formatDate(run.startedTime ?? run.createdTime)}</span>
          <span> · {runTriggerLabel(run.trigger)}</span>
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
      header: '报告与任务',
      minWidth: 168,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[168px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={row.taskName}>
              {row.taskName}
            </span>
            <span className="shrink-0 text-ui-2xs text-muted-foreground">
              {runTriggerLabel(row.trigger)}{row.config.turbo ? ' · Turbo' : ''}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0" title={row.errorMessage ?? undefined}>
              <StatusText tone={statusTone(row.status)} className="text-ui-xs">
                {runStatusLabel(row.status)}
              </StatusText>
            </span>
            <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground" title={formatDate(row.startedTime ?? row.createdTime)}>
              {formatDate(row.startedTime ?? row.createdTime)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'experiment',
      header: '实验与请求',
      minWidth: 216,
      sortValue: (row) => [
        row.gatewayName,
        protocolById.get(row.config.protocol)?.title ?? row.config.protocol,
        row.config.cassetteName ?? '',
      ].join(':'),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[216px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <div className="min-w-0">
              <ExperimentReference
                ariaLabel={`查看 ${row.taskName} 的实验配置`}
                gatewayName={row.gatewayName}
                gatewayId={row.gatewayId}
                gatewayBaseUrl={row.config.gatewayBaseUrl}
                protocol={row.config.protocol}
                protocolTitle={protocolById.get(row.config.protocol)?.title}
                path={row.config.path}
                streaming={row.config.streaming}
                cassetteName={row.config.cassetteName}
                prompt={row.config.prompt}
                profileName={row.config.timingProfileName}
                concurrency={row.config.concurrency}
                requestsPerStage={row.config.requestsPerStage}
                turbo={row.config.turbo}
                baselineRequests={row.config.baselineRequests}
                warmupRequests={row.config.warmupRequests}
              />
            </div>
            <span
              className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground"
              title={row.gatewayName}
            >
              {row.gatewayName}
            </span>
          </div>
          <span
            className="block max-w-full truncate text-ui-2xs text-muted-foreground"
            title={requestSummaryLabel(row.config.streaming, row.config.cassetteName)}
          >
            {requestSummaryLabel(row.config.streaming, row.config.cassetteName)}
          </span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: '网关额外延迟',
      align: 'right',
      minWidth: 100,
      className: 'max-w-[100px]',
      sortValue: (row) => row.summary.attribution.gatewayLatency.p50Ms,
      cell: (row) => {
        const latency = row.summary.attribution.gatewayLatency.p50Ms
        const latencyP95 = row.summary.attribution.gatewayLatency.p95Ms
        const waitingForSamples = isRunActive(row.status) && row.summary.total === 0
        return (
          <TableMetricCell
            value={latency === null ? '—' : formatMs(latency)}
            detail={latency === null
              ? waitingForSamples ? '等待正式样本' : '暂无有效样本'
              : `P95 ${latencyP95 === null ? '—' : formatMs(latencyP95)}`}
            title="扣除 MimicAI 模拟耗时与基础探测后的网关额外延迟 P50"
            detailTitle={latency === null
              ? undefined
              : `网关额外延迟 P95；实测 P50 ${row.summary.latencyP50Ms === null ? '—' : formatMs(row.summary.latencyP50Ms)}`}
          />
        )
      },
    },
    {
      key: 'generationSpeed',
      header: '生成速度',
      align: 'right',
      minWidth: 116,
      className: 'max-w-[116px]',
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        const waitingForSamples = isRunActive(row.status) && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)}
            detail={generationSpeedDetail(row, waitingForSamples)}
            title="正式请求的平均生成速度"
            detailTitle={`平均生成速度 ${formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)} · 模拟基准 ${formatSpeed(row.summary.attribution.plan.generationSpeedAvg, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'throughputSpeed',
      header: '吞吐速度',
      align: 'right',
      minWidth: 136,
      className: 'max-w-[136px]',
      sortValue: (row) => row.summary.throughputSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        const waitingForSamples = isRunActive(row.status) && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}
            detail={throughputSpeedDetail(row, labels.speedUnit, waitingForSamples, false)}
            title="正式请求在并发负载下达到的平均吞吐速度"
            detailTitle={`吞吐速度 P50 ${formatSpeed(row.summary.throughputSpeedP50, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'execution',
      header: '失败率',
      align: 'right',
      minWidth: 80,
      className: 'max-w-[80px]',
      sortValue: (row) => row.summary.errorRate,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0
            ? '—'
            : formatPercent(row.summary.errorRate)}
          detail={row.summary.total === 0
            ? isRunActive(row.status) ? '等待正式样本' : '暂无样本'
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
      sortValue: (row) => row.summary.totalDurationP95Ms,
      cell: (row) => <span className="font-mono">{formatMs(row.summary.totalDurationP95Ms)}</span>,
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
    {
      key: 'target',
      header: '目标网关',
      minWidth: 128,
      defaultHidden: true,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <div className="min-w-0 max-w-[128px]">
          <span className="block truncate text-ui-xs font-medium" title={row.gatewayName}>
            {row.gatewayName}
          </span>
          <span
            className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground"
            title={row.config.gatewayBaseUrl}
          >
            {row.config.gatewayBaseUrl}
          </span>
        </div>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="test-reports-v4"
      filterMode="external"
      columns={columns}
      rows={runs}
      rowKey={(row) => row.id}
      mobile={{
        label: '测试报告列表',
        renderItem: (run) => {
          const labels = measurementLabels(
            protocolById.get(run.config.protocol),
            run.config.streaming,
          )
          return (
            <ReportMobileItem
              run={run}
              protocolTitle={protocolById.get(run.config.protocol)?.title ?? null}
              speedUnit={labels.speedUnit}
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
          description="在测试任务中运行一次任务后，这里会汇总网关额外延迟、生成速度、吞吐速度与失败率。"
        />
      )}
    />
  )
}
