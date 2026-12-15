import {
  EyeIcon,
  PencilIcon,
  PlayIcon,
  RadioTowerIcon,
  Trash2Icon,
} from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import {
  GatewayReference,
  ProfileReference,
  ProtocolReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { ReferenceTag } from '@taicode/common-web/components/reference-tag'
import { Switch } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'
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
      key: 'protocol',
      header: '协议',
      minWidth: 68,
      sortValue: (row) => row.protocol,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <ProtocolReference
            protocol={row.protocol}
            label={protocol?.title}
            iconOnly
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
      header: '请求配置',
      minWidth: 112,
      sortValue: (row) => `${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => {
        const requestDefinition = JSON.stringify({
          model: row.model,
          stream: row.streaming,
          prompt: row.prompt,
          cassette: row.cassetteName,
        }, null, 2)
        return (
          <ReferenceTag
            neutral
            mono
            aria-label={`查看监控 ${row.name} 的请求配置`}
            className="h-7 border border-border/70 px-2 transition-colors hover:border-foreground/20 hover:bg-background"
            detail={{
              title: row.model,
              description: '当前监控的模型、请求内容与参数',
              widthClassName: 'w-96',
              fields: [
                { label: '模型', value: row.model, mono: true },
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                {
                  label: '测试数据',
                  value: row.cassetteName ?? '通用 Prompt',
                  mono: row.cassetteName !== null,
                },
              ],
              content: (
                <div>
                  <p className="mb-1.5 text-ui-xs font-medium text-muted-foreground">请求定义</p>
                  <pre className="max-h-48 overflow-auto rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) p-2.5 font-mono text-ui-xs leading-5 text-foreground">
                    {requestDefinition}
                  </pre>
                </div>
              ),
            }}
          >
            {'{...}'}
          </ReferenceTag>
        )
      },
    },
    {
      key: 'profile',
      header: '时延预设',
      minWidth: 132,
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
      header: '成功率',
      align: 'right',
      minWidth: 120,
      sortValue: (row) => row.summary.successRate,
      cell: (row) => (
        <TableMetricCell
          value={row.summary.total === 0 ? '—' : formatPercent(row.summary.successRate)}
          detail={row.summary.total === 0
            ? '暂无样本'
            : `成功 ${row.summary.success} · 失败 ${row.summary.failed}`}
        />
      ),
    },
    {
      key: 'latency',
      header: '网关延迟 P50',
      align: 'right',
      minWidth: 150,
      sortValue: (row) => row.summary.gatewayLatencyP50Ms ?? row.summary.latencyP50Ms,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.summary.gatewayLatencyP50Ms)}
          detail={`原始 ${formatMs(row.summary.latencyP50Ms)} · 基础 ${formatMs(row.summary.baselineP50Ms)}`}
          title="扣除模拟耗时与基础延迟后的网关延迟 P50"
          detailTitle="原始延迟 P50 / 基础延迟 P50"
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.summary.generationSpeedAvg,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        return (
          <TableMetricCell
            value={formatSpeed(row.summary.generationSpeedAvg, labels.speedUnit)}
            detail={`吞吐 ${formatSpeed(row.summary.throughputSpeedAvg, labels.speedUnit)}`}
            title={`平均生成速度 · 输出 ${labels.usageLabel}/生成耗时`}
            detailTitle={`平均吞吐速度 · 输入 + 输出 ${labels.usageLabel}/生成耗时`}
          />
        )
      },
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
            : '每批请求前探测'}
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
