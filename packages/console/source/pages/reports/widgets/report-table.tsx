import { BarChart3Icon, EyeIcon, XCircleIcon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  GatewayReference,
  ProtocolReference,
  RequestDefinitionReference,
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
  return `模拟基准 ${formatNumber(run.summary.expectedGenerationSpeed, 1)}`
}

function throughputSpeedDetail(run: TestRunView, speedUnit: string, waitingForSamples: boolean): string {
  if (run.summary.throughputSpeedAvg === null) {
    return waitingForSamples ? '等待正式样本' : '暂无吞吐速度'
  }
  return `P50 ${formatSpeed(run.summary.throughputSpeedP50, speedUnit)}`
}

function ReportMobileItem(props: ReportMobileItemProps) {
  const { run, protocolTitle, speedUnit, cancellingId } = props
  const latency = run.summary.gatewayLatencyP50Ms
  const latencyP95 = run.summary.gatewayLatencyP95Ms
  const waitingForSamples = isRunActive(run.status) && run.summary.total === 0

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {run.taskName}
            </h3>
            <span className="shrink-0 text-ui-2xs text-muted-foreground">
              {runTriggerLabel(run.trigger)}
            </span>
            {run.config.turbo ? (
              <span className="shrink-0 font-mono text-ui-2xs text-muted-foreground">
                Turbo
              </span>
            ) : null}
          </div>
        </div>
        <span className="shrink-0" title={run.errorMessage ?? undefined}>
          <StatusText tone={statusTone(run.status)} className="text-ui-xs">
            {runStatusLabel(run.status)}
          </StatusText>
        </span>
      </div>

      <div className="flex min-w-0 flex-col items-start gap-1">
        <GatewayReference
          name={run.gatewayName}
          fields={[
            { label: '网关标识', value: run.gatewayId ?? '—', mono: run.gatewayId !== null },
            { label: '入口地址', value: run.config.gatewayBaseUrl, mono: true },
            { label: '报告编号', value: run.id, mono: true },
          ]}
        />
        <ProtocolReference
          protocol={run.config.protocol}
          label={protocolTitle}
          fields={[
            { label: '请求路径', value: run.config.path, mono: true },
            { label: '响应方式', value: run.config.streaming ? 'SSE 流式' : 'JSON 非流式' },
          ]}
        />
        <RequestDefinitionReference
          ariaLabel={`查看 ${run.taskName} 的请求内容`}
          model={run.config.model}
          streaming={run.config.streaming}
          path={run.config.path}
          cassetteName={run.config.cassetteName}
          prompt={run.config.prompt}
        />
      </div>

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
          <span title={run.id}> · {run.id.slice(0, 8)}</span>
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
  const { runs, protocols, totalCount, loading, cancellingId, onView, onCancel } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<TestRunView>[] = [
    {
      key: 'report',
      header: '报告与任务',
      minWidth: 168,
      sortValue: (row) => row.taskName,
      cell: (row) => (
        <div className="flex w-[152px] min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={row.taskName}>
              {row.taskName}
            </span>
            <span className="shrink-0 text-ui-2xs text-muted-foreground">
              {runTriggerLabel(row.trigger)}
            </span>
            {row.config.turbo ? (
              <span className="shrink-0 font-mono text-ui-2xs text-muted-foreground">
                Turbo
              </span>
            ) : null}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0" title={row.errorMessage ?? undefined}>
              <StatusText tone={statusTone(row.status)} className="text-ui-2xs">
                {runStatusLabel(row.status)}
              </StatusText>
            </span>
            <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
              {formatDate(row.startedTime ?? row.createdTime)}
              <span title={row.id}> · {row.id.slice(0, 8)}</span>
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'target',
      header: '目标网关',
      minWidth: 106,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <div className="max-w-[92px]">
          <GatewayReference
            name={row.gatewayName}
            fields={[
              { label: '网关标识', value: row.gatewayId ?? '—', mono: row.gatewayId !== null },
              { label: '入口地址', value: row.config.gatewayBaseUrl, mono: true },
              { label: '报告编号', value: row.id, mono: true },
            ]}
          />
        </div>
      ),
    },
    {
      key: 'request',
      header: '协议与请求',
      minWidth: 200,
      sortValue: (row) => `${row.config.protocol}:${row.config.model}:${row.config.cassetteName ?? ''}`,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[172px] flex-col items-start gap-0.5">
          <ProtocolReference
            protocol={row.config.protocol}
            label={protocolById.get(row.config.protocol)?.title}
            fields={[
              { label: '请求路径', value: row.config.path, mono: true },
              { label: '响应方式', value: row.config.streaming ? 'SSE 流式' : 'JSON 非流式' },
            ]}
          />
          <RequestDefinitionReference
            ariaLabel={`查看 ${row.taskName} 的请求内容`}
            model={row.config.model}
            streaming={row.config.streaming}
            path={row.config.path}
            cassetteName={row.config.cassetteName}
            prompt={row.config.prompt}
          />
        </div>
      ),
    },
    {
      key: 'latency',
      header: '网关额外延迟',
      align: 'right',
      minWidth: 112,
      className: 'max-w-[116px] overflow-hidden',
      sortValue: (row) => row.summary.gatewayLatencyP50Ms,
      cell: (row) => {
        const latency = row.summary.gatewayLatencyP50Ms
        const latencyP95 = row.summary.gatewayLatencyP95Ms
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
      minWidth: 142,
      className: 'max-w-[146px] overflow-hidden',
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        const waitingForSamples = isRunActive(row.status) && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)}
            detail={generationSpeedDetail(row, waitingForSamples)}
            title="正式请求的平均生成速度"
            detailTitle={`平均生成速度 ${formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)} · 模拟基准 ${formatSpeed(row.summary.expectedGenerationSpeed, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'throughputSpeed',
      header: '吞吐速度',
      align: 'right',
      minWidth: 130,
      className: 'max-w-[134px] overflow-hidden',
      sortValue: (row) => row.summary.throughputSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.config.protocol), row.config.streaming)
        const waitingForSamples = isRunActive(row.status) && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}
            detail={throughputSpeedDetail(row, labels.speedUnit, waitingForSamples)}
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
      minWidth: 86,
      className: 'max-w-[90px] overflow-hidden',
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
      minWidth: 76,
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
      storageKey="test-reports-v3"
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
      empty={(
        <Empty
          icon={<BarChart3Icon />}
          title="还没有测试报告"
          description="在测试任务中运行一次任务后，这里会汇总网关额外延迟、生成速度、吞吐速度与失败率。"
        />
      )}
    />
  )
}
