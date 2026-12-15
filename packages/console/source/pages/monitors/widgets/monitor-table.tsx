import {
  EyeIcon,
  PencilIcon,
  PlayIcon,
  RadioTowerIcon,
  Trash2Icon,
} from 'lucide-react'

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
  ProfileReference,
  ProtocolReference,
  RequestDefinitionReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Switch } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'
import { speedLossRatio } from '@root/gateway-loss'
import { measurementLabels } from '@root/measurement'

import type { DatasetProtocol, MonitorView } from '@root/services/mimicai'

interface MonitorTableProps {
  readonly monitors: readonly MonitorView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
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
  const speedLoss = speedLossRatio(
    monitor.summary.generationSpeedAvg,
    monitor.expectedGenerationSpeed,
  )

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
            {monitor.name}
          </h3>
          <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
            {monitor.description
              ?? `每 ${formatDuration(monitor.intervalMs)}采样，统计最近 ${monitor.windowDays} 天`}
          </p>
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

      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <GatewayReference
          name={monitor.gatewayName}
          fields={[
            { label: '网关标识', value: monitor.gatewayId, mono: true },
            { label: '采样间隔', value: formatDuration(monitor.intervalMs) },
            { label: '统计窗口', value: `最近 ${monitor.windowDays} 天` },
          ]}
        />
        <ProtocolReference
          protocol={monitor.protocol}
          label={protocolTitle}
          fields={[
            { label: '请求路径', value: monitor.path, mono: true },
            { label: '响应方式', value: monitor.streaming ? 'SSE 流式' : 'JSON 非流式' },
          ]}
        />
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="网关额外延迟 P50"
          value={formatMs(monitor.summary.gatewayLatencyP50Ms)}
          detail={`P95 ${formatMs(monitor.summary.gatewayLatencyP95Ms)}`}
          mono
        />
        <MobileMetric
          label="速度折损"
          value={speedLoss === null ? '—' : formatPercent(speedLoss)}
          detail={speedLoss === null
            ? `生成速度 ${speedUnit}`
            : `${formatNumber(monitor.summary.generationSpeedAvg, 1)} / ${formatNumber(monitor.expectedGenerationSpeed, 1)} ${speedUnit}`}
          mono
        />
        <MobileMetric
          label="失败率"
          value={monitor.summary.total === 0
            ? '—'
            : formatPercent(monitor.summary.failed / monitor.summary.total)}
          detail={monitor.summary.total === 0
            ? '统计窗口内暂无样本'
            : `${monitor.summary.failed} / ${monitor.summary.total} 次`}
          mono
        />
        <MobileMetric
          label="最近采样"
          value={formatDate(monitor.lastSampleTime)}
          detail={`下次 ${formatDate(monitor.nextSampleTime)}`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          每 {formatDuration(monitor.intervalMs)} · 最近 {monitor.windowDays} 天
        </span>
        <ListActions>
          <ListAction
            icon={<EyeIcon />}
            label="查看"
            onClick={() => props.onView(monitor)}
          />
          <ListAction
            icon={<PlayIcon />}
            label={samplingId === monitor.id ? '采样中' : '采样'}
            disabled={samplingId === monitor.id}
            onClick={() => props.onSample(monitor)}
          />
          <ListAction
            icon={<PencilIcon />}
            label="编辑"
            onClick={() => props.onEdit(monitor)}
          />
          <ListAction
            icon={<Trash2Icon />}
            label="删除"
            tone="danger"
            onClick={() => props.onDelete(monitor)}
          />
        </ListActions>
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
      minWidth: 168,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[270px] flex-col items-start gap-0.5">
          <span className="block max-w-full truncate font-medium" title={row.name}>{row.name}</span>
          <span
            className="block max-w-full truncate text-ui-xs text-muted-foreground"
            title={row.description ?? undefined}
          >
            {row.description ?? `每 ${formatDuration(row.intervalMs)} · 最近 ${row.windowDays} 天`}
          </span>
        </div>
      ),
    },
    {
      key: 'gateway',
      header: '目标网关',
      minWidth: 120,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <GatewayReference
          name={row.gatewayName}
          fields={[
            { label: '网关标识', value: row.gatewayId, mono: true },
            { label: '采样间隔', value: formatDuration(row.intervalMs) },
            { label: '统计窗口', value: `最近 ${row.windowDays} 天` },
          ]}
        />
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 184,
      sortValue: (row) => row.protocol,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <ProtocolReference
            protocol={row.protocol}
            label={protocol?.title}
            fields={[
              { label: '请求路径', value: row.path, mono: true },
              { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
            ]}
          />
        )
      },
    },
    {
      key: 'request',
      header: '请求内容',
      minWidth: 260,
      defaultHidden: true,
      sortValue: (row) => `${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => (
        <RequestDefinitionReference
          ariaLabel={`查看监控 ${row.name} 的请求内容`}
          model={row.model}
          streaming={row.streaming}
          path={row.path}
          prompt={row.prompt}
          cassetteName={row.cassetteName}
        />
      ),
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
              { label: '期望延迟', value: formatMs(row.expectedLatencyMs) },
              { label: '延迟抖动', value: formatPercent(row.expectedLatencyJitter) },
              { label: '期望生成速度', value: formatSpeed(row.expectedGenerationSpeed, labels.speedUnit) },
              { label: '速度抖动', value: formatPercent(row.expectedGenerationSpeedJitter) },
            ]}
          />
        )
      },
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 120,
      sortValue: (row) => `${row.enabled ? '1' : '0'}:${row.lastStatus ?? ''}`,
      cell: (row) => {
        const busy = togglingId === row.id
        return (
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-2">
              <Switch
                checked={row.enabled}
                disabled={busy}
                aria-label={`${row.enabled ? '停用' : '启用'}监控 ${row.name}`}
                onCheckedChange={(checked) => onToggle(row, checked === true)}
              />
              <StatusText tone={row.enabled ? statusTone(row.lastStatus ?? 'pending') : 'neutral'}>
                {monitorStatusLabel(row.lastStatus, row.enabled)}
              </StatusText>
            </div>
            {row.lastErrorCode === null ? null : (
              <span
                className="block max-w-[160px] truncate font-mono text-ui-xs text-destructive"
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
      key: 'success',
      header: '失败率',
      align: 'right',
      minWidth: 110,
      sortValue: (row) => row.summary.total === 0
        ? null
        : row.summary.failed / row.summary.total,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0
            ? '—'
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
      header: '网关额外延迟 P50',
      align: 'right',
      minWidth: 150,
      className: 'w-[150px] max-w-[150px]',
      sortValue: (row) => row.summary.gatewayLatencyP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.summary.gatewayLatencyP50Ms)}
          detail={`P95 ${formatMs(row.summary.gatewayLatencyP95Ms)}`}
          title="扣除模拟耗时与基础探测后的网关额外延迟 P50"
          detailTitle={`网关额外延迟 P95；实测 P50 ${formatMs(row.summary.latencyP50Ms)}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '速度折损',
      align: 'right',
      minWidth: 172,
      className: 'w-[172px] max-w-[172px]',
      sortValue: (row) => speedLossRatio(
        row.summary.generationSpeedAvg,
        row.expectedGenerationSpeed,
      ),
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        const speedLoss = speedLossRatio(
          row.summary.generationSpeedAvg,
          row.expectedGenerationSpeed,
        )
        return (
          <TableMetricCell
            value={speedLoss === null ? '—' : formatPercent(speedLoss)}
            detail={speedLoss === null
              ? undefined
              : `${formatNumber(row.summary.generationSpeedAvg, 1)} / ${formatNumber(row.expectedGenerationSpeed, 1)} ${labels.speedUnit}`}
            title="根据模拟基准速度与实测平均生成速度计算"
            detailTitle={`实测均值 ${formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)} · 模拟基准 ${formatSpeed(row.expectedGenerationSpeed, labels.speedUnit)} · 平均吞吐速度 ${formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}`}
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
          {formatDate(row.lastSampleTime)}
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
      header: '当前基线',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.baselineLatencyMs,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.baselineLatencyMs)}
          detail={row.baselineRequests === 0
            ? '未配置探测'
            : '批次前执行探测'}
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
          {formatDate(row.nextSampleTime)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 208,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <ListActions>
          <ListAction
            icon={<EyeIcon />}
            label="查看"
            className="px-1.5"
            onClick={() => onView(row)}
          />
          <ListAction
            icon={<PlayIcon />}
            label={samplingId === row.id ? '采样中' : '采样'}
            className="px-1.5"
            disabled={samplingId === row.id}
            onClick={() => onSample(row)}
          />
          <ListAction
            icon={<PencilIcon />}
            label="编辑"
            className="px-1.5"
            onClick={() => onEdit(row)}
          />
          <ListAction
            icon={<Trash2Icon />}
            label="删除"
            tone="danger"
            className="px-1.5"
            onClick={() => onDelete(row)}
          />
        </ListActions>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="realtime-monitors-v2"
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
      empty={(
        <Empty
          icon={<RadioTowerIcon />}
          title="还没有实时监控"
          description="创建持续监控后，MimicAI 会按固定间隔采样，并滚动汇总网关额外延迟、速度折损与失败率。"
          action={{ label: '新建监控', onClick: onCreate }}
        />
      )}
    />
  )
}
