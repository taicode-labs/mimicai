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
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  ProfileReference,
  RequestDefinitionReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { Switch } from '@taicode/common-web/ui'
import {
  formatDuration,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatOptionalDate,
  formatOptionalMs,
  formatSpeed,
  MISSING_VALUE,
  monitorStatusLabel,
  requestSummaryLabel,
  statusTone,
} from '@root/format'
import { measurementLabels } from '@root/measurement'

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
  readonly protocolTitle: string
  readonly speedUnit: string
  readonly samplingId: string | null
  readonly togglingId: string | null
  readonly onView: (monitor: MonitorView) => void
  readonly onSample: (monitor: MonitorView) => void
  readonly onToggle: (monitor: MonitorView, enabled: boolean) => void
  readonly onEdit: (monitor: MonitorView) => void
  readonly onDelete: (monitor: MonitorView) => void
}

function MonitorMobileItem(props: MonitorMobileItemProps) {
  const { monitor, protocolTitle, speedUnit, samplingId, togglingId } = props
  const busy = togglingId === monitor.id
  const waitingForSamples = monitor.enabled && monitor.summary.total === 0

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
            {monitor.name}
          </h3>
          {monitor.lastErrorCode === null ? null : (
            <p className="mt-1 truncate font-mono text-ui-xs text-destructive">
              {monitor.lastErrorCode}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Switch
            checked={monitor.enabled}
            disabled={busy}
            aria-label={`${monitor.enabled ? '停用' : '启用'}监控 ${monitor.name}`}
            onCheckedChange={(checked) => props.onToggle(monitor, checked === true)}
          />
          <StatusText
            tone={monitor.enabled ? statusTone(monitor.lastStatus ?? 'pending') : 'neutral'}
            className="text-ui-xs"
          >
            {monitorStatusLabel(monitor.lastStatus, monitor.enabled)}
          </StatusText>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0">
          <RequestDefinitionReference
            ariaLabel={`查看监控 ${monitor.name} 的请求配置`}
            gatewayName={monitor.gatewayName}
            gatewayId={monitor.gatewayId}
            protocol={monitor.protocol}
            protocolTitle={protocolTitle}
            streaming={monitor.streaming}
            path={monitor.path}
            prompt={monitor.prompt}
            cassetteName={monitor.cassetteName}
          />
        </div>
        <span className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground" title={monitor.gatewayName}>
          {monitor.gatewayName}
        </span>
      </div>
      <p
        className="max-w-full truncate text-ui-2xs text-muted-foreground"
        title={requestSummaryLabel(monitor.streaming, monitor.cassetteName)}
      >
        {requestSummaryLabel(monitor.streaming, monitor.cassetteName)}
      </p>

      <MobileMetricGrid>
        <MobileMetric
          label="网关额外延迟"
          value={formatOptionalMs(monitor.summary.attribution.gatewayLatency.p50Ms)}
          detail={`P95 ${formatOptionalMs(monitor.summary.attribution.gatewayLatency.p95Ms)}`}
          mono
        />
        <MobileMetric
          label="生成速度"
          value={formatSpeed(monitor.summary.generationSpeedAvg, speedUnit)}
          detail={monitor.summary.generationSpeedAvg === null
            ? waitingForSamples ? '等待样本' : '暂无生成速度'
            : `基准 ${formatSpeed(monitor.summary.attribution.plan.generationSpeedAvg, speedUnit)}`}
          mono
        />
        <MobileMetric
          label="吞吐速度"
          value={formatSpeed(monitor.summary.throughputSpeedAvg, speedUnit)}
          detail={monitor.summary.throughputSpeedAvg === null
            ? waitingForSamples ? '等待样本' : '暂无吞吐速度'
            : `P50 ${formatSpeed(monitor.summary.throughputSpeedP50, speedUnit)}`}
          mono
        />
        <MobileMetric
          label="失败率"
          value={monitor.summary.total === 0
            ? MISSING_VALUE
            : formatPercent(monitor.summary.failed / monitor.summary.total)}
          detail={monitor.summary.total === 0
            ? waitingForSamples ? '等待样本' : '统计窗口内暂无样本'
            : `${monitor.summary.failed} / ${monitor.summary.total} 次`}
          mono
        />
        <MobileMetric
          label="最近采样"
          value={formatOptionalDate(monitor.lastSampleTime)}
          detail={`下次 ${formatOptionalDate(monitor.nextSampleTime)}`}
          wide
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          每 {formatDuration(monitor.intervalMs)} · 统计最近 {monitor.windowDays} 天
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
              tone: 'danger',
              onClick: () => props.onDelete(monitor),
            },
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
      header: '监控与状态',
      minWidth: 160,
      sortValue: (row) => `${row.name}:${row.enabled ? '1' : '0'}:${row.lastStatus}`,
      cell: (row) => {
        const busy = togglingId === row.id
        return (
          <div className="flex min-w-0 max-w-[160px] flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
                {row.name}
              </span>
              <Switch
                checked={row.enabled}
                disabled={busy}
                aria-label={`${row.enabled ? '停用' : '启用'}监控 ${row.name}`}
                onCheckedChange={(checked) => onToggle(row, checked === true)}
              />
            </div>
            <div className="flex min-w-0 items-center gap-1.5">
              <StatusText
                tone={row.enabled ? statusTone(row.lastStatus ?? 'pending') : 'neutral'}
                className="shrink-0 text-ui-xs"
              >
                {monitorStatusLabel(row.lastStatus, row.enabled)}
              </StatusText>
              <span className="min-w-0 truncate text-ui-xs text-muted-foreground">
                每 {formatDuration(row.intervalMs)} · {row.windowDays} 天窗口
              </span>
            </div>
            {row.lastErrorCode === null ? null : (
              <span
                className="block max-w-full truncate font-mono text-ui-2xs text-destructive"
                title={row.lastErrorCode}
              >
                {row.lastErrorCode}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'scope',
      header: '网关与请求',
      minWidth: 180,
      sortValue: (row) => [
        row.gatewayName,
        protocolById.get(row.protocol)?.title ?? row.protocol,
      ].join(':'),
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        const requestSummary = requestSummaryLabel(row.streaming, row.cassetteName)
        return (
          <div className="flex min-w-0 max-w-[180px] flex-col items-start gap-0.5">
            <div className="min-w-0 max-w-full">
              <RequestDefinitionReference
                ariaLabel={`查看监控 ${row.name} 的请求配置`}
                gatewayName={row.gatewayName}
                gatewayId={row.gatewayId}
                protocol={row.protocol}
                protocolTitle={protocol?.title}
                streaming={row.streaming}
                path={row.path}
                prompt={row.prompt}
                cassetteName={row.cassetteName}
              />
            </div>
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={`${row.gatewayName} · ${requestSummary}`}
            >
              {row.gatewayName} · {requestSummary}
            </span>
          </div>
        )
      },
    },
    {
      key: 'profile',
      header: '时延预设',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.timingProfileName ?? '',
      cell: (row) => {
        if (row.timingProfileName === null) {
          return <span className="text-ui-xs text-muted-foreground">自定义</span>
        }
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        return (
          <ProfileReference
            name={row.timingProfileName}
            fields={[
              { label: '模拟基准延迟', value: formatOptionalMs(row.expectedLatencyMs) },
              { label: '延迟抖动', value: formatPercent(row.expectedLatencyJitter) },
              {
                label: '模拟基准生成速度',
                value: formatSpeed(row.expectedGenerationSpeed, labels.speedUnit),
              },
              { label: '速度抖动', value: formatPercent(row.expectedGenerationSpeedJitter) },
            ]}
          />
        )
      },
    },
    {
      key: 'success',
      header: '失败率',
      align: 'right',
      minWidth: 72,
      sortValue: (row) => row.summary.total === 0
        ? null
        : row.summary.failed / row.summary.total,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0
            ? MISSING_VALUE
            : formatPercent(row.summary.failed / row.summary.total)}
          detail={row.summary.total === 0
            ? undefined
            : `${row.summary.failed} / ${row.summary.total}`}
          title={`失败请求占比；成功 ${row.summary.success} 条`}
        />
      ),
    },
    {
      key: 'latency',
      header: '网关额外延迟',
      align: 'right',
      minWidth: 100,
      className: 'max-w-[100px]',
      sortValue: (row) => row.summary.attribution.gatewayLatency.p50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatOptionalMs(row.summary.attribution.gatewayLatency.p50Ms)}
          detail={`P95 ${formatOptionalMs(row.summary.attribution.gatewayLatency.p95Ms)}`}
          title="服务端计算的网关额外延迟 P50；已扣除模拟耗时与基础探测"
          detailTitle={`网关额外延迟 P95；实测 P50 ${formatOptionalMs(row.summary.latencyP50Ms)}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 118,
      className: 'max-w-[118px]',
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        const waitingForSamples = row.enabled && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)}
            detail={row.summary.generationSpeedAvg === null
              ? waitingForSamples ? '等待样本' : '暂无生成速度'
              : `基准 ${formatSpeed(row.summary.attribution.plan.generationSpeedAvg, labels.speedUnit)}`}
            title="统计窗口内正式样本的平均生成速度"
            detailTitle={`模拟基准生成速度 ${formatSpeed(row.summary.attribution.plan.generationSpeedAvg, labels.speedUnit)} · 生成速度 P50 ${formatSpeed(row.summary.generationSpeedP50, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'throughputSpeed',
      header: '吞吐速度',
      align: 'right',
      minWidth: 120,
      className: 'max-w-[120px]',
      sortValue: (row) => row.summary.throughputSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        const waitingForSamples = row.enabled && row.summary.total === 0
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}
            detail={row.summary.throughputSpeedAvg === null
              ? waitingForSamples ? '等待样本' : '暂无吞吐速度'
              : `P50 ${formatSpeed(row.summary.throughputSpeedP50, labels.speedUnit)}`}
            title="统计窗口内正式样本的平均吞吐速度"
            detailTitle={`吞吐速度 P50 ${formatSpeed(row.summary.throughputSpeedP50, labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'lastSample',
      header: '最近采样',
      minWidth: 136,
      defaultHidden: true,
      sortValue: (row) => row.lastSampleTime ?? '',
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDate(row.lastSampleTime)}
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
      key: 'baseline',
      header: '基础延迟',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.summary.baselineP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatOptionalMs(row.summary.baselineP50Ms)}
          detail={row.baselineRequests === 0
            ? '未配置探测'
            : `P95 ${formatOptionalMs(row.summary.baselineP95Ms)}`}
          title="统计窗口内基础探测延迟 P50"
          detailTitle="统计窗口内基础探测延迟 P95"
        />
      ),
    },
    {
      key: 'nextSample',
      header: '下次采样',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.nextSampleTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDate(row.nextSampleTime)}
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
              tone: 'danger',
              onClick: () => onDelete(row),
            },
          ]}
        />
      ),
    },
  ]

  return (
    <DataTable
      storageKey="realtime-monitors-v5"
      filterMode="external"
      columns={columns}
      rows={monitors}
      rowKey={(row) => row.id}
      mobile={{
        label: '实时监控列表',
        renderItem: (monitor) => {
          const labels = measurementLabels(
            protocolById.get(monitor.protocol),
            monitor.streaming,
          )
          return (
            <MonitorMobileItem
              monitor={monitor}
              protocolTitle={protocolById.get(monitor.protocol)?.title ?? monitor.protocol}
              speedUnit={labels.speedUnit}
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
          description="创建持续监控后，MimicAI 会按固定间隔采样，并滚动汇总网关额外延迟、生成速度、吞吐速度与失败率。"
          action={{ label: '新建监控', onClick: onCreate }}
        />
      )}
    />
  )
}
