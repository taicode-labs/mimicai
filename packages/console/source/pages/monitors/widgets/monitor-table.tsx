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
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Switch } from '@taicode/common-web/ui'
import {
  formatDuration,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatOptionalDate,
  formatOptionalMs,
  formatSpeed,
  MISSING_VALUE,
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
        <div className="flex min-w-0 max-w-full flex-col items-start gap-0.5">
          <ProtocolReference
            protocol={monitor.protocol}
            label={protocolTitle}
            fields={[
              { label: '请求路径', value: monitor.path, mono: true },
              { label: '响应方式', value: monitor.streaming ? 'SSE 流式' : 'JSON 非流式' },
            ]}
          />
          <span className="max-w-full truncate font-mono text-ui-2xs text-muted-foreground">
            {monitor.model} · {monitor.cassetteName ?? '通用 Prompt'}
          </span>
        </div>
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="网关额外延迟 P50"
          value={formatOptionalMs(monitor.summary.gatewayLatencyP50Ms)}
          detail={`P95 ${formatOptionalMs(monitor.summary.gatewayLatencyP95Ms)}`}
          mono
        />
        <MobileMetric
          label="生成速度折损"
          value={speedLoss === null ? MISSING_VALUE : formatPercent(speedLoss)}
          detail={speedLoss === null
            ? '暂无速度基准'
            : `${formatNumber(monitor.summary.generationSpeedAvg, 1)} / ${formatNumber(monitor.expectedGenerationSpeed, 1)} ${speedUnit}`}
          mono
        />
        <MobileMetric
          label="失败率"
          value={monitor.summary.total === 0
            ? MISSING_VALUE
            : formatPercent(monitor.summary.failed / monitor.summary.total)}
          detail={monitor.summary.total === 0
            ? '统计窗口内暂无样本'
            : `${monitor.summary.failed} / ${monitor.summary.total} 次`}
          mono
        />
        <MobileMetric
          label="最近采样"
          value={formatOptionalDate(monitor.lastSampleTime)}
          detail={`下次 ${formatOptionalDate(monitor.nextSampleTime)}`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          每 {formatDuration(monitor.intervalMs)} · 统计最近 {monitor.windowDays} 天
        </span>
        <ListActions>
          <ListAction
            icon={<EyeIcon />}
            label="查看"
            onClick={() => props.onView(monitor)}
          />
          <ListAction
            icon={<PlayIcon />}
            label={samplingId === monitor.id ? '采样中' : '立即采样'}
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
      header: '监控与状态',
      minWidth: 196,
      sortValue: (row) => `${row.name}:${row.enabled ? '1' : '0'}:${row.lastStatus}`,
      cell: (row) => {
        const busy = togglingId === row.id
        return (
          <div className="flex min-w-0 max-w-[240px] flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
                {row.name}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Switch
                  checked={row.enabled}
                  disabled={busy}
                  aria-label={`${row.enabled ? '停用' : '启用'}监控 ${row.name}`}
                  onCheckedChange={(checked) => onToggle(row, checked === true)}
                />
                <StatusText
                  tone={row.enabled ? statusTone(row.lastStatus ?? 'pending') : 'neutral'}
                  className="text-ui-xs"
                >
                  {monitorStatusLabel(row.lastStatus, row.enabled)}
                </StatusText>
              </div>
            </div>
            <span className="block max-w-full truncate text-ui-xs text-muted-foreground">
              每 {formatDuration(row.intervalMs)} · 最近 {row.windowDays} 天
            </span>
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
      key: 'gateway',
      header: '目标网关',
      minWidth: 112,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[180px] flex-col gap-0.5">
          <GatewayReference
            name={row.gatewayName}
            fields={[
              { label: '网关标识', value: row.gatewayId, mono: true },
              { label: '采样间隔', value: formatDuration(row.intervalMs) },
              { label: '统计窗口', value: `最近 ${row.windowDays} 天` },
              { label: '最近采样', value: formatOptionalDate(row.lastSampleTime) },
            ]}
          />
          <span className="block max-w-full truncate text-ui-2xs text-muted-foreground">
            最近采样 {formatOptionalDate(row.lastSampleTime)}
          </span>
        </div>
      ),
    },
    {
      key: 'experiment',
      header: '协议与请求',
      minWidth: 216,
      sortValue: (row) => `${row.protocol}:${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <div className="flex min-w-0 max-w-[260px] flex-col items-start gap-0.5">
            <ProtocolReference
              protocol={row.protocol}
              label={protocol?.title}
              fields={[
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
              ]}
            />
            <RequestDefinitionReference
              ariaLabel={`查看监控 ${row.name} 的请求内容`}
              model={row.model}
              streaming={row.streaming}
              path={row.path}
              prompt={row.prompt}
              cassetteName={row.cassetteName}
            />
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
              { label: '期望延迟', value: formatOptionalMs(row.expectedLatencyMs) },
              { label: '延迟抖动', value: formatPercent(row.expectedLatencyJitter) },
              { label: '期望生成速度', value: formatSpeed(row.expectedGenerationSpeed, labels.speedUnit) },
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
      minWidth: 78,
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
      header: '网关额外延迟 P50',
      align: 'right',
      minWidth: 116,
      className: 'w-[116px] max-w-[116px]',
      sortValue: (row) => row.summary.gatewayLatencyP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatOptionalMs(row.summary.gatewayLatencyP50Ms)}
          detail={`P95 ${formatOptionalMs(row.summary.gatewayLatencyP95Ms)}`}
          title="扣除模拟耗时与基础探测后的网关额外延迟 P50"
          detailTitle={`网关额外延迟 P95；实测 P50 ${formatOptionalMs(row.summary.latencyP50Ms)}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度折损',
      align: 'right',
      minWidth: 140,
      className: 'w-[140px] max-w-[140px]',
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
            value={speedLoss === null ? MISSING_VALUE : formatPercent(speedLoss)}
            detail={speedLoss === null
              ? '暂无速度基准'
              : `${formatNumber(row.summary.generationSpeedAvg, 1)} / ${formatNumber(row.expectedGenerationSpeed, 1)}`}
            title="根据模拟基准速度与实测平均生成速度计算"
            detailTitle={`实测平均生成速度 ${formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)} / 模拟基准 ${formatSpeed(row.expectedGenerationSpeed, labels.speedUnit)} · 平均吞吐速度 ${formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}`}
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
      header: '当前基线',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.baselineLatencyMs,
      cell: (row) => (
        <TableMetricCell
          value={formatOptionalMs(row.baselineLatencyMs)}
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
          {formatOptionalDate(row.nextSampleTime)}
        </span>
      ),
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
