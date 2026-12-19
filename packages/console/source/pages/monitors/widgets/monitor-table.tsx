import {
  EyeIcon,
  PencilIcon,
  PlayIcon,
  RadioTowerIcon,
  Trash2Icon,
} from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { availabilityRateOf } from '@root/base/monitor-availability'
import { ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { Switch } from '@taicode/common-web/ui'
import { formatDateTime, formatRelativeTime } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatOptionalDateTime,
  MISSING_VALUE,
} from '@root/format'
import {
  GENERATION_SPEED_LOSS_LABEL,
  THROUGHPUT_SPEED_LOSS_LABEL,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLossLabel,
  latencyIntervalDetail,
  speedLossEstimateTitle,
  trustedPrimaryUnit,
} from '@root/measurement'
import {
  monitorState,
  monitorStateDetail,
  monitorWaitingForSamples,
} from '@root/monitor-status'

import type { DatasetProtocol, MonitorView } from '@root/services/mimicai'

interface MonitorTableProps {
  readonly monitors: readonly MonitorView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly samplingId: string | null
  readonly togglingId: string | null
  readonly onView: (monitor: MonitorView) => void
  readonly onSample: (monitor: MonitorView) => void
  readonly onToggle: (monitor: MonitorView, enabled: boolean) => void
  readonly onEdit: (monitor: MonitorView) => void
  readonly onDelete: (monitor: MonitorView) => void
  readonly onCreate: () => void
}

interface MonitorMobileItemProps {
  readonly monitor: MonitorView
  readonly protocolTitle: string | null
  readonly protocolIconKey: string | null
  readonly samplingId: string | null
  readonly togglingId: string | null
  readonly onView: (monitor: MonitorView) => void
  readonly onSample: (monitor: MonitorView) => void
  readonly onToggle: (monitor: MonitorView, enabled: boolean) => void
  readonly onEdit: (monitor: MonitorView) => void
  readonly onDelete: (monitor: MonitorView) => void
}

interface TrendSparklineProps {
  readonly values: readonly (number | null)[]
  readonly label: string
}

function monitorMetricUnavailableTitle(monitor: MonitorView, metricLabel: string): string {
  if (!monitor.enabled) return `监控已停用，暂无${metricLabel}结论`
  if (monitorWaitingForSamples(monitor)) return `等待首批正式样本，暂无${metricLabel}结论`
  const reason = monitorStateDetail(monitor)
  const state = monitor.conclusion.validity === 'degraded' ? '最近测量降级' : '最近测量异常'
  return reason === null
    ? `暂无可展示的${metricLabel}结论`
    : `${state}：${reason}`
}

function monitorTimingLabel(monitor: MonitorView): string | null {
  if (monitor.nextSampleTime !== null) {
    return `下次采样 ${formatDateTime(monitor.nextSampleTime)}`
  }
  return monitor.lastSampleTime === null
    ? null
    : `最近采样 ${formatDateTime(monitor.lastSampleTime)}`
}

function coverageLabel(monitor: MonitorView): string {
  const { coverage } = monitor
  if (coverage.expected === 0) return '尚无计划样本'
  const rate = coverage.rate === null ? MISSING_VALUE : formatPercent(coverage.rate)
  const missed = coverage.missed > 0 ? ` · 缺 ${coverage.missed}` : ''
  return `覆盖 ${rate} · ${coverage.observed}/${coverage.expected}${missed}`
}

function coverageDetail(monitor: MonitorView): string {
  if (monitor.coverage.gaps.length === 0) return coverageLabel(monitor)
  return monitor.coverage.gaps
    .slice(0, 4)
    .map((gap) => (
      `${gap.reason}${gap.errorCode === null ? '' : `（${gap.errorCode}）`}`
    ))
    .join('；')
}

function TrendSparkline(props: TrendSparklineProps) {
  const values = props.values.filter((value): value is number => value !== null)
  if (values.length < 2) return null
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const range = maximum - minimum || 1
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 76 + 2
    const y = 18 - ((value - minimum) / range) * 14
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  return (
    <svg
      viewBox="0 0 80 22"
      className="h-5 w-20 text-brand"
      role="img"
      aria-label={props.label}
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function MonitorMobileItem(props: MonitorMobileItemProps) {
  const { monitor, samplingId, togglingId } = props
  const busy = togglingId === monitor.id
  const state = monitorState(monitor)
  const unit = trustedPrimaryUnit(monitor.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const generationSpeedLoss = unit?.generationSpeedLoss ?? null
  const throughputSpeedLoss = unit?.throughputSpeedLoss ?? null
  const availabilityRate = availabilityRateOf(monitor.summary.availability)
  const endpoint = monitor.experimentSpecification.gatewayEndpoint
  const protocolLabel = props.protocolTitle ?? endpoint.protocol
  const timingLabel = monitorTimingLabel(monitor)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {monitor.name}
            </h3>
            {monitor.builtIn ? (
              <span className="text-ui-2xs text-muted-foreground">系统内置</span>
            ) : null}
          </div>
          <p className="mt-0.5 text-ui-2xs text-muted-foreground">
            每 {formatDuration(monitor.intervalMilliseconds)}
            {' · '}
            最近 {monitor.windowDays} 天
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            checked={monitor.enabled}
            disabled={busy || monitor.builtIn}
            aria-label={`${monitor.enabled ? '停用' : '启用'}监控 ${monitor.name}`}
            onCheckedChange={(checked) => props.onToggle(monitor, checked === true)}
          />
          <StatusText tone={state.tone} size="xs">
            {state.label}
          </StatusText>
        </div>
      </div>

      <div className="flex min-w-0 items-center justify-between gap-3">
        <span
          className="min-w-0 flex-1 truncate text-ui-xs text-foreground"
          title={endpoint.gatewayName}
        >
          {endpoint.gatewayName}
        </span>
        <ProtocolReference
          iconOnly
          ariaLabel={`查看监控 ${monitor.name} 使用的协议：${protocolLabel}`}
          protocol={endpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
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
            key: 'availability',
            label: '可用性',
            value: formatPercent(availabilityRate),
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {timingLabel ?? ''}
        </span>
        <TableRowActions
          menuLabel={`更多监控操作：${monitor.name}`}
          primary={{
            icon: <EyeIcon />,
            label: '查看',
            onClick: () => props.onView(monitor),
          }}
          actions={[
            {
              key: 'sample',
              icon: <PlayIcon />,
              label: samplingId === monitor.id ? '采样中' : '立即采样',
              disabled: samplingId === monitor.id,
              onClick: () => props.onSample(monitor),
            },
            ...(monitor.builtIn
              ? []
              : [
                  {
                    key: 'edit',
                    icon: <PencilIcon />,
                    label: '编辑',
                    onClick: () => props.onEdit(monitor),
                  },
                  {
                    key: 'delete',
                    icon: <Trash2Icon />,
                    label: '删除',
                    tone: 'danger' as const,
                    onClick: () => props.onDelete(monitor),
                  },
                ]),
          ]}
        />
      </MobileListFooter>
    </article>
  )
}

export function MonitorTable(props: MonitorTableProps) {
  const {
    monitors,
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    samplingId,
    togglingId,
    onView,
    onSample,
    onToggle,
    onEdit,
    onDelete,
    onCreate,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<MonitorView>[] = [
    {
      key: 'monitor',
      header: '监控',
      minWidth: 176,
      sortValue: (row) => row.name,
      cell: (row) => {
        const busy = togglingId === row.id
        return (
          <div className="flex min-w-0 max-w-[210px] items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
              {row.name}
            </span>
            {row.builtIn ? (
              <span className="shrink-0 text-ui-2xs text-muted-foreground">内置</span>
            ) : null}
            <Switch
              checked={row.enabled}
              disabled={busy || row.builtIn}
              aria-label={`${row.enabled ? '停用' : '启用'}监控 ${row.name}`}
              onCheckedChange={(checked) => onToggle(row, checked === true)}
            />
          </div>
        )
      },
    },
    {
      key: 'gateway',
      header: '网关',
      minWidth: 112,
      sortValue: (row) => row.experimentSpecification.gatewayEndpoint.gatewayName,
      cell: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        return (
          <span
            className="block max-w-[190px] truncate text-ui-xs text-foreground"
            title={endpoint.gatewayName}
          >
            {endpoint.gatewayName}
          </span>
        )
      },
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 68,
      sortValue: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        return protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol
      },
      cell: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        const protocol = protocolById.get(endpoint.protocol)
        const protocolLabel = protocol?.title ?? endpoint.protocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={`查看监控 ${row.name} 使用的协议：${protocolLabel}`}
            protocol={endpoint.protocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'state',
      header: '状态',
      minWidth: 88,
      sortValue: (row) => monitorState(row).label,
      cell: (row) => {
        const state = monitorState(row)
        return (
          <div title={monitorStateDetail(row) ?? undefined}>
            <StatusText tone={state.tone} size="xs">{state.label}</StatusText>
          </div>
        )
      },
    },
    {
      key: 'interval',
      header: '采样间隔',
      minWidth: 72,
      sortValue: (row) => row.intervalMilliseconds,
      cell: (row) => (
        <span
          className="block whitespace-nowrap font-mono text-ui-xs text-foreground"
          title={`每 ${formatDuration(row.intervalMilliseconds)} 自动采样 · 最近 ${row.windowDays} 天窗口`}
        >
          {formatDuration(row.intervalMilliseconds)}
        </span>
      ),
    },
    {
      key: 'latencyLoss',
      header: '延迟损失',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const value = latency === null
          ? '—'
          : formatSignedMilliseconds(latency.estimateMilliseconds)
        const gatewayName = row.experimentSpecification.gatewayEndpoint.gatewayName
        const title = latency === null
          ? monitorMetricUnavailableTitle(row, '延迟损失')
          : `最近 ${row.windowDays} 天${gatewayLossLabel(gatewayName)}均值：${value}；${latencyIntervalDetail(latency)}；${coverageLabel(row)}；${gatewayLatencyLossExplanation(gatewayName)}`
        return <TableMetricCell value={value} title={title} />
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
          ? monitorMetricUnavailableTitle(row, GENERATION_SPEED_LOSS_LABEL)
          : `最近 ${row.windowDays} 天${speedLossEstimateTitle(GENERATION_SPEED_LOSS_LABEL, generation)}；${coverageLabel(row)}`
        return <TableMetricCell value={value} title={title} />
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
          ? monitorMetricUnavailableTitle(row, THROUGHPUT_SPEED_LOSS_LABEL)
          : `最近 ${row.windowDays} 天${speedLossEstimateTitle(THROUGHPUT_SPEED_LOSS_LABEL, throughput)}；${coverageLabel(row)}`
        return <TableMetricCell value={value} title={title} />
      },
    },
    {
      key: 'nextSample',
      header: '下次采样',
      minWidth: 92,
      sortValue: (row) => row.nextSampleTime ?? '',
      cell: (row) => (
        <span
          className="block max-w-[120px] truncate text-ui-xs text-foreground"
          title={row.nextSampleTime === null ? undefined : formatOptionalDateTime(row.nextSampleTime)}
        >
          {row.nextSampleTime === null ? '—' : formatRelativeTime(row.nextSampleTime)}
        </span>
      ),
    },
    {
      key: 'failureRate',
      header: '失败率',
      align: 'right',
      minWidth: 78,
      defaultHidden: true,
      sortValue: (row) => row.conclusion.formal.failureRate,
      cell: (row) => {
        const formal = row.conclusion.formal
        const value = formal.failureRate === null ? '—' : formatPercent(formal.failureRate)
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
      key: 'coverage',
      header: '采样覆盖',
      minWidth: 190,
      defaultHidden: true,
      sortValue: (row) => row.coverage.rate,
      cell: (row) => (
        <span
          className="block max-w-[230px] truncate text-ui-xs text-muted-foreground"
          title={coverageDetail(row)}
        >
          {coverageLabel(row)}
        </span>
      ),
    },
    {
      key: 'trend',
      header: '延迟趋势',
      minWidth: 120,
      defaultHidden: true,
      cell: (row) => {
        const sparkline = (
          <TrendSparkline
            values={row.trend.map((point) => point.gatewayLatencyMilliseconds)}
            label={`${row.name} 的延迟损失滚动趋势`}
          />
        )
        return sparkline ?? <span className="text-ui-xs text-muted-foreground">—</span>
      },
    },
    {
      key: 'window',
      header: '统计窗口',
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.windowDays,
      cell: (row) => <span className="font-mono text-ui-xs">{row.windowDays} 天</span>,
    },
    {
      key: 'lastSample',
      header: '最近采样',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.lastSampleTime ?? '',
      cell: (row) => (
        <span className="block max-w-[180px] truncate font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDateTime(row.lastSampleTime)}
        </span>
      ),
    },
    {
      key: 'id',
      header: '监控 ID',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'gatewayId',
      header: '网关标识',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.gatewayEndpoint.gatewayId,
      cell: (row) => <IdCell value={row.experimentSpecification.gatewayEndpoint.gatewayId} />,
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 88,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={`更多监控操作：${row.name}`}
          primary={{
            icon: <EyeIcon />,
            label: '查看',
            onClick: () => onView(row),
          }}
          actions={[
            {
              key: 'sample',
              icon: <PlayIcon />,
              label: samplingId === row.id ? '采样中' : '立即采样',
              disabled: samplingId === row.id,
              onClick: () => onSample(row),
            },
            ...(row.builtIn
              ? []
              : [
                  {
                    key: 'edit',
                    icon: <PencilIcon />,
                    label: '编辑',
                    onClick: () => onEdit(row),
                  },
                  {
                    key: 'delete',
                    icon: <Trash2Icon />,
                    label: '删除',
                    tone: 'danger' as const,
                    onClick: () => onDelete(row),
                  },
                ]),
          ]}
        />
      ),
    },
  ]

  return (
    <DataTable
      storageKey="realtime-monitors-v8"
      filterMode="external"
      columns={columns}
      rows={monitors}
      rowKey={(row) => row.id}
      mobile={{
        label: '实时监控列表',
        renderItem: (monitor) => {
          const protocol = protocolById.get(
            monitor.experimentSpecification.gatewayEndpoint.protocol,
          )
          return (
            <MonitorMobileItem
              monitor={monitor}
              protocolTitle={protocol?.title ?? null}
              protocolIconKey={protocol?.iconKey ?? null}
              samplingId={samplingId}
              togglingId={togglingId}
              onView={onView}
              onSample={onSample}
              onToggle={onToggle}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          )
        },
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity="实时监控" onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<RadioTowerIcon />}
          title="还没有实时监控"
          description="创建持续监控后，MimicAI 会按固定间隔采样并滚动汇总网关损耗。"
          action={{ label: '新建监控', onClick: onCreate }}
        />
      )}
    />
  )
}
