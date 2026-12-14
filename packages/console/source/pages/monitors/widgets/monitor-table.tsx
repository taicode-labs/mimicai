import {
  EyeIcon,
  PencilIcon,
  PlayIcon,
  RadioTowerIcon,
  Trash2Icon,
} from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import {
  CassetteReference,
  GatewayReference,
  ProfileReference,
  ProtocolReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Switch } from '@taicode/common-web/ui'

import {
  formatDate,
  formatDuration,
  formatMs,
  formatPercent,
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'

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
      minWidth: 236,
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
      minWidth: 142,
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
      key: 'request',
      header: '协议与请求',
      minWidth: 232,
      sortValue: (row) => `${row.protocol}:${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <div className="flex min-w-0 max-w-[280px] flex-col items-start gap-1">
            <ProtocolReference
              protocol={row.protocol}
              label={protocol?.title}
              fields={[
                { label: '模型', value: row.model, mono: true },
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                { label: '测试数据', value: row.cassetteName ?? '通用 Prompt', mono: row.cassetteName !== null },
                { label: '时延预设', value: row.profileName ?? '自定义', mono: row.profileName !== null },
              ]}
            />
            <div className="flex min-w-0 max-w-full items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate font-mono text-ui-xs text-muted-foreground" title={row.model}>
                {row.model}
              </span>
              {row.cassetteName === null ? null : (
                <>
                  <span className="h-3 w-px shrink-0 bg-border" aria-hidden="true" />
                  <div className="max-w-[112px] min-w-0 shrink-0">
                    <CassetteReference name={row.cassetteName} />
                  </div>
                </>
              )}
            </div>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 140,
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
                className="block max-w-[160px] truncate font-mono text-ui-2xs text-destructive"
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
      header: '成功率',
      align: 'right',
      minWidth: 120,
      sortValue: (row) => row.summary.successRate,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs">
          <span>{row.summary.total === 0 ? '-' : formatPercent(row.summary.successRate)}</span>
          <span className="text-ui-2xs text-muted-foreground">
            {row.summary.success}/{row.summary.total} · 失败 {row.summary.failed}
          </span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: '网关延迟',
      align: 'right',
      minWidth: 150,
      sortValue: (row) => row.summary.gatewayLatencyP50Ms ?? row.summary.latencyP50Ms,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs">
          <span title="扣除模拟耗时与基础延迟后的网关延迟 P50">
            P50 {formatMs(row.summary.gatewayLatencyP50Ms)}
          </span>
          <span className="text-ui-2xs text-muted-foreground" title="原始延迟 P50 / 基础延迟 P50">
            原始 {formatMs(row.summary.latencyP50Ms)} · 基础 {formatMs(row.summary.baselineP50Ms)}
          </span>
        </div>
      ),
    },
    {
      key: 'speed',
      header: '速度',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs">
          <span title="平均生成速度">生成 {formatSpeed(row.summary.generationSpeedAvg)}</span>
          <span className="text-ui-2xs text-muted-foreground" title="平均吞吐速度">
            吞吐 {formatSpeed(row.summary.throughputSpeedAvg)}
          </span>
        </div>
      ),
    },
    {
      key: 'lastSample',
      header: '最近采样',
      minWidth: 136,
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
      key: 'profile',
      header: '时延预设',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.profileName ?? '',
      cell: (row) => row.profileName === null
        ? <span className="text-ui-xs text-muted-foreground">自定义</span>
        : (
            <ProfileReference
              name={row.profileName}
              fields={[
                { label: '期望延迟', value: formatMs(row.expectedLatencyMs) },
                { label: '期望生成速度', value: formatSpeed(row.expectedGenerationSpeed) },
              ]}
            />
          ),
    },
    {
      key: 'baseline',
      header: '当前基线',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.baselineLatencyMs,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-2xs">
          <span>{formatMs(row.baselineLatencyMs)}</span>
          <span className="text-muted-foreground">
            {row.baselineRequests === 0
              ? '未配置探测'
              : `已复用 ${row.samplesSinceBaseline}/${row.baselineRefreshSamples}`}
          </span>
        </div>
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
      minWidth: 264,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <ListActions>
          <ListAction icon={<EyeIcon />} label="查看" onClick={() => onView(row)} />
          <ListAction
            icon={<PlayIcon />}
            label={samplingId === row.id ? '采样中' : '采样'}
            disabled={samplingId === row.id}
            onClick={() => onSample(row)}
          />
          <ListAction icon={<PencilIcon />} label="编辑" onClick={() => onEdit(row)} />
          <ListAction
            icon={<Trash2Icon />}
            label="删除"
            tone="danger"
            onClick={() => onDelete(row)}
          />
        </ListActions>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="realtime-monitors"
      filterMode="external"
      columns={columns}
      rows={monitors}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<RadioTowerIcon />}
          title="还没有实时监控"
          description="创建持续监控后，MimicAI 会按固定间隔向目标网关发送请求，并滚动统计最近 n 天的网关表现。"
          action={{ label: '新建监控', onClick: onCreate }}
        />
      )}
    />
  )
}
