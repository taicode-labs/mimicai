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
import { MetricTooltip } from '@root/base/metric-tooltip'
import { ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { EmptyView, IdCell, StatusText } from '@taicode/common-web/components'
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
  failureRateExplanation,
  gatewayAvailabilityExplanation,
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
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  latencyTrendDirection,
  latencyTrendExplanation,
  sampleCoverageExplanation,
  trustedPrimaryUnit,
} from '@root/measurement'
import {
  monitorState,
  monitorStateDetail,
  monitorWaitingForSamples,
} from '@root/monitor-status'

import type { DatasetProtocol, MonitorView } from '@root/services/mimicai'
import { translate } from '@root/locale'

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
  if (!monitor.enabled) return translate("监控已停用，暂无{value0}", { value0: (metricLabel) })
  if (monitorWaitingForSamples(monitor)) return translate("等待首批样本，暂无{value0}", { value0: (metricLabel) })
  const reason = monitorStateDetail(monitor)
  const state = monitorState(monitor).label
  return reason === null
    ? translate("暂无{value0}", { value0: (metricLabel) })
    : translate("{value0}：{value1}", { value0: state, value1: reason })
}

function monitorTimingLabel(monitor: MonitorView): string | null {
  if (monitor.nextSampleTime !== null) {
    return translate("下次采样 {value0}", { value0: (formatDateTime(monitor.nextSampleTime)) })
  }
  return monitor.lastSampleTime === null
    ? null
    : translate("最近采样 {value0}", { value0: (formatDateTime(monitor.lastSampleTime)) })
}

function coverageLabel(monitor: MonitorView): string {
  const { coverage } = monitor
  if (coverage.expected === 0) return translate("尚无计划样本")
  const rate = coverage.rate === null ? MISSING_VALUE : formatPercent(coverage.rate)
  const missed = coverage.missed > 0 ? translate(" · 缺 {value0}", { value0: (coverage.missed) }) : ''
  return translate("覆盖 {value0} · {value1}/{value2}{value3}", { value0: (rate), value1: (coverage.observed), value2: (coverage.expected), value3: (missed) })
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
  const duration = unit?.gatewayDuration ?? null
  const generationSpeedLoss = unit?.generationSpeedLoss ?? null
  const throughputSpeedLoss = unit?.throughputSpeedLoss ?? null
  const availabilityRate = availabilityRateOf(monitor.summary.availability)
  const endpoint = monitor.testSpecification.gatewayEndpoint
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
              <span className="text-ui-2xs text-muted-foreground">{translate("系统内置")}</span>
            ) : null}
          </div>
          <p className="mt-0.5 text-ui-2xs text-muted-foreground">
            {' '}{translate("每")}{' '}{formatDuration(monitor.intervalMilliseconds)}
            {' · '}
            {' '}{translate("最近")}{' '}{monitor.windowDays} {' '}{translate("天")}{' '}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            checked={monitor.enabled}
            disabled={busy || monitor.builtIn}
            aria-label={translate("{value0}监控 {value1}", { value0: (monitor.enabled ? translate("停用") : translate("启用")), value1: (monitor.name) })}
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
          ariaLabel={translate("查看监控 {value0} 使用的协议：{value1}", { value0: (monitor.name), value1: (protocolLabel) })}
          protocol={endpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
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
              title: gatewayLatencyLossLabel(endpoint.gatewayName),
              description: gatewayLatencyLossExplanation(endpoint.gatewayName),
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
              title: gatewayDurationLossLabel(endpoint.gatewayName),
              description: gatewayDurationLossExplanation(endpoint.gatewayName),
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
            key: 'availability',
            label: translate("可用性"),
            value: formatPercent(availabilityRate),
            tooltip: {
              title: translate("目标网关可用性"),
              description: gatewayAvailabilityExplanation(),
              color: 'var(--success)',
            },
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {timingLabel ?? ''}
        </span>
        <TableRowActions
          menuLabel={translate("更多监控操作：{value0}", { value0: (monitor.name) })}
          primary={{
            icon: <EyeIcon />,
            label: translate("查看"),
            onClick: () => props.onView(monitor),
          }}
          actions={[
            {
              key: 'sample',
              icon: <PlayIcon />,
              label: samplingId === monitor.id ? translate("采样中") : translate("立即采样"),
              disabled: samplingId === monitor.id,
              onClick: () => props.onSample(monitor),
            },
            ...(monitor.builtIn
              ? []
              : [
                  {
                    key: 'edit',
                    icon: <PencilIcon />,
                    label: translate("编辑"),
                    onClick: () => props.onEdit(monitor),
                  },
                  {
                    key: 'delete',
                    icon: <Trash2Icon />,
                    label: translate("删除"),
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
      header: translate("监控"),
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
              <span className="shrink-0 text-ui-2xs text-muted-foreground">{translate("内置")}</span>
            ) : null}
            <Switch
              checked={row.enabled}
              disabled={busy || row.builtIn}
              aria-label={translate("{value0}监控 {value1}", { value0: (row.enabled ? translate("停用") : translate("启用")), value1: (row.name) })}
              onCheckedChange={(checked) => onToggle(row, checked === true)}
            />
          </div>
        )
      },
    },
    {
      key: 'gateway',
      header: translate("网关"),
      minWidth: 112,
      sortValue: (row) => row.testSpecification.gatewayEndpoint.gatewayName,
      cell: (row) => {
        const endpoint = row.testSpecification.gatewayEndpoint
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
      header: translate("协议"),
      minWidth: 68,
      sortValue: (row) => {
        const endpoint = row.testSpecification.gatewayEndpoint
        return protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol
      },
      cell: (row) => {
        const endpoint = row.testSpecification.gatewayEndpoint
        const protocol = protocolById.get(endpoint.protocol)
        const protocolLabel = protocol?.title ?? endpoint.protocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={translate("查看监控 {value0} 使用的协议：{value1}", { value0: (row.name), value1: (protocolLabel) })}
            protocol={endpoint.protocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'state',
      header: translate("状态"),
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
      header: translate("采样间隔"),
      minWidth: 72,
      sortValue: (row) => row.intervalMilliseconds,
      cell: (row) => (
        <span
          className="block whitespace-nowrap font-mono text-ui-xs text-foreground"
          title={translate("每 {value0} 自动采样，统计最近 {value1} 天", { value0: (formatDuration(row.intervalMilliseconds)), value1: (row.windowDays) })}
        >
          {formatDuration(row.intervalMilliseconds)}
        </span>
      ),
    },
    {
      key: 'latencyLoss',
      header: translate("延迟损失"),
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
        const gatewayName = row.testSpecification.gatewayEndpoint.gatewayName
        const unavailable = monitorMetricUnavailableTitle(row, translate("延迟损失"))
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: gatewayLatencyLossLabel(gatewayName),
              description: gatewayLatencyLossExplanation(gatewayName),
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
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.gatewayDuration?.estimateMilliseconds ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const duration = unit?.gatewayDuration ?? null
        const value = duration === null
          ? '—'
          : formatSignedMilliseconds(duration.estimateMilliseconds)
        const gatewayName = row.testSpecification.gatewayEndpoint.gatewayName
        const unavailable = monitorMetricUnavailableTitle(row, gatewayDurationLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: gatewayDurationLossLabel(gatewayName),
              description: gatewayDurationLossExplanation(gatewayName),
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
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.generationSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const generation = unit?.generationSpeedLoss ?? null
        const value = formatSignedRatio(generation?.estimate)
        const unavailable = monitorMetricUnavailableTitle(row, generationSpeedLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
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
      sortValue: (row) => (
        trustedPrimaryUnit(row.conclusion)?.throughputSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = trustedPrimaryUnit(row.conclusion)
        const throughput = unit?.throughputSpeedLoss ?? null
        const value = formatSignedRatio(throughput?.estimate)
        const unavailable = monitorMetricUnavailableTitle(row, throughputSpeedLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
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
      key: 'nextSample',
      header: translate("下次采样"),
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
      header: translate("失败率"),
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
            tooltip={{
              title: translate("失败率"),
              description: failureRateExplanation(),
            }}
          />
        )
      },
    },
    {
      key: 'coverage',
      header: translate("采样覆盖"),
      minWidth: 190,
      defaultHidden: true,
      sortValue: (row) => row.coverage.rate,
      cell: (row) => (
        <MetricTooltip
          title={translate("采样覆盖")}
          description={sampleCoverageExplanation()}
        >
          <span
            tabIndex={0}
            className="block max-w-[230px] truncate text-ui-xs text-muted-foreground"
          >
            {coverageLabel(row)}
          </span>
        </MetricTooltip>
      ),
    },
    {
      key: 'trend',
      header: translate("延迟趋势"),
      minWidth: 120,
      defaultHidden: true,
      cell: (row) => {
        const sparkline = (
          <TrendSparkline
            values={row.trend.map((point) => point.gatewayLatencyMilliseconds)}
            label={translate("{value0} 的延迟损失滚动趋势", { value0: (row.name) })}
          />
        )
        if (sparkline === null) return <span className="text-ui-xs text-muted-foreground">—</span>
        return (
          <MetricTooltip
            title={translate("延迟趋势")}
            description={latencyTrendExplanation()}
            direction={latencyTrendDirection()}
          >
            <span tabIndex={0} className="inline-flex">
              {sparkline}
            </span>
          </MetricTooltip>
        )
      },
    },
    {
      key: 'window',
      header: translate("统计窗口"),
      align: 'right',
      minWidth: 88,
      defaultHidden: true,
      sortValue: (row) => row.windowDays,
      cell: (row) => <span className="font-mono text-ui-xs">{row.windowDays} {' '}{translate("天")}</span>,
    },
    {
      key: 'lastSample',
      header: translate("最近采样"),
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
      header: translate("监控 ID"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'gatewayId',
      header: translate("网关标识"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.gatewayEndpoint.gatewayId,
      cell: (row) => <IdCell value={row.testSpecification.gatewayEndpoint.gatewayId} />,
    },
    {
      key: 'actions',
      header: translate("操作"),
      align: 'right',
      minWidth: 88,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={translate("更多监控操作：{value0}", { value0: (row.name) })}
          primary={{
            icon: <EyeIcon />,
            label: translate("查看"),
            onClick: () => onView(row),
          }}
          actions={[
            {
              key: 'sample',
              icon: <PlayIcon />,
              label: samplingId === row.id ? translate("采样中") : translate("立即采样"),
              disabled: samplingId === row.id,
              onClick: () => onSample(row),
            },
            ...(row.builtIn
              ? []
              : [
                  {
                    key: 'edit',
                    icon: <PencilIcon />,
                    label: translate("编辑"),
                    onClick: () => onEdit(row),
                  },
                  {
                    key: 'delete',
                    icon: <Trash2Icon />,
                    label: translate("删除"),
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
      storageKey="realtime-monitors-v9"
      filterMode="external"
      columns={columns}
      rows={monitors}
      rowKey={(row) => row.id}
      mobile={{
        label: translate("实时监控列表"),
        renderItem: (monitor) => {
          const protocol = protocolById.get(
            monitor.testSpecification.gatewayEndpoint.protocol,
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
        <FilteredEmpty entity={translate("实时监控")} onClearFilters={onClearFilters} />
      ) : (
        <EmptyView
          icon={<RadioTowerIcon />}
          title={translate("还没有实时监控")}
          description={translate("创建后按固定间隔采样，汇总网关损失。")}
          action={{ label: translate("新建监控"), onClick: onCreate }}
        />
      )}
    />
  )
}
