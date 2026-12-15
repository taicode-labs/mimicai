import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import {
  GatewayReference,
  ProfileReference,
  ProtocolReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { ReferenceTag } from '@taicode/common-web/components/reference-tag'
import { Badge } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import {
  formatSpeed,
  runStatusLabel,
  statusTone,
  taskModeLabel,
} from '@root/format'
import { measurementLabels } from '@root/measurement'

import type { DatasetProtocol, TestTaskView } from '@root/services/mimicai'

interface TaskTableProps {
  readonly tasks: readonly TestTaskView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly runningTaskId: string | null
  readonly onRun: (task: TestTaskView) => void
  readonly onCopy: (task: TestTaskView) => void
  readonly onEdit: (task: TestTaskView) => void
  readonly onDelete: (task: TestTaskView) => void
  readonly onCreate: () => void
}

export function TaskTable(props: TaskTableProps) {
  const {
    tasks,
    protocols,
    totalCount,
    loading,
    runningTaskId,
    onRun,
    onCopy,
    onEdit,
    onDelete,
    onCreate,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<TestTaskView>[] = [
    {
      key: 'name',
      header: '任务',
      minWidth: 200,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[230px] items-center gap-1.5">
          <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
          {row.builtIn ? <Badge variant="info" className="shrink-0">内置</Badge> : null}
          {row.turbo ? <Badge variant="warning" className="shrink-0">Turbo</Badge> : null}
          {row.enabled ? null : <Badge variant="outline" className="shrink-0">已停用</Badge>}
        </div>
      ),
    },
    {
      key: 'mode',
      header: '模式',
      minWidth: 92,
      sortValue: (row) => row.mode,
      cell: (row) => (
        <Badge variant={row.mode === 'cron' ? 'info' : row.mode === 'once' ? 'outline' : 'default'}>
          {taskModeLabel(row.mode)}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: '完成状态',
      minWidth: 100,
      sortValue: (row) => row.lastRunStatus ?? '',
      cell: (row) => row.lastRunStatus === null
        ? <StatusText tone="neutral">尚未运行</StatusText>
        : (
            <StatusText tone={statusTone(row.lastRunStatus)}>
              {runStatusLabel(row.lastRunStatus)}
            </StatusText>
          ),
    },
    {
      key: 'target',
      header: '目标网关',
      minWidth: 142,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <GatewayReference
          name={row.gatewayName}
          fields={[
            { label: '网关标识', value: row.gatewayId, mono: true },
            ...(row.description ? [{ label: '任务说明', value: row.description }] : []),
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
      minWidth: 104,
      sortValue: (row) => `${row.protocol}:${row.model}:${row.cassetteName ?? ''}`,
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
            aria-label={`查看 ${row.name} 的请求配置`}
            className="h-7 border border-border/70 px-2 transition-colors hover:border-foreground/20 hover:bg-background"
            detail={{
              title: row.model,
              description: '当前任务的模型与请求参数',
              widthClassName: 'w-96',
              fields: [
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                { label: '测试数据', value: row.cassetteName ?? '通用 Prompt', mono: row.cassetteName !== null },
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
      key: 'load',
      header: '负载',
      align: 'right',
      minWidth: 124,
      sortValue: (row) => row.requestsPerStage,
      cell: (row) => (
        <ReferenceTag
          neutral
          detail={{
            title: row.turbo ? 'Turbo 阶梯负载' : '固定并发负载',
            description: row.turbo
              ? '从起始并发逐级翻倍，吞吐下降或出现失败时停止。'
              : '按固定并发执行全部正式请求。',
            fields: [
              { label: row.turbo ? '起始并发' : '并发数', value: `${row.concurrency}` },
              { label: row.turbo ? '每级请求' : '总请求数', value: `${row.requestsPerStage} 次` },
              { label: '预热请求', value: `${row.warmupRequests} 次` },
            ],
          }}
        >
          {row.turbo ? `${row.concurrency} 起` : `${row.concurrency} 并发`}
        </ReferenceTag>
      ),
    },
    {
      key: 'id',
      header: '任务 ID',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'description',
      header: '描述',
      minWidth: 220,
      defaultHidden: true,
      cell: (row) => (
        <span className="block max-w-[280px] truncate text-muted-foreground" title={row.description ?? undefined}>
          {row.description ?? '—'}
        </span>
      ),
    },
    {
      key: 'path',
      header: '请求路径',
      minWidth: 200,
      defaultHidden: true,
      sortValue: (row) => row.path,
      cell: (row) => (
        <span className="block max-w-[240px] truncate font-mono text-ui-xs" title={row.path}>
          {row.path}
        </span>
      ),
    },
    {
      key: 'streaming',
      header: '响应方式',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.streaming ? '1' : '0',
      cell: (row) => (
        <span className="text-ui-xs">{row.streaming ? 'SSE 流式' : 'JSON 非流式'}</span>
      ),
    },
    {
      key: 'expectedLatency',
      header: '期望延迟',
      align: 'right',
      minWidth: 96,
      defaultHidden: true,
      sortValue: (row) => row.expectedLatencyMs,
      cell: (row) => <span className="font-mono">{formatMs(row.expectedLatencyMs)}</span>,
    },
    {
      key: 'expectedSpeed',
      header: '期望速度',
      align: 'right',
      minWidth: 112,
      defaultHidden: true,
      sortValue: (row) => row.expectedGenerationSpeed,
      cell: (row) => {
        const labels = measurementLabels(protocolById.get(row.protocol), row.streaming)
        return <span className="font-mono">{formatSpeed(row.expectedGenerationSpeed, labels.speedUnit)}</span>
      },
    },
    {
      key: 'timeout',
      header: '超时',
      align: 'right',
      minWidth: 84,
      defaultHidden: true,
      sortValue: (row) => row.timeoutMs,
      cell: (row) => <span className="font-mono">{formatDuration(row.timeoutMs)}</span>,
    },
    {
      key: 'cron',
      header: 'Cron',
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.cron ?? '',
      cell: (row) => <span className="font-mono text-ui-xs">{row.cron ?? '—'}</span>,
    },
    {
      key: 'nextRun',
      header: '下次运行',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.nextRunTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.nextRunTime)}
        </span>
      ),
    },
    {
      key: 'lastRunTime',
      header: '最近运行',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.lastRunTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.lastRunTime)}
        </span>
      ),
    },
    {
      key: 'baseline',
      header: '基础延迟探测',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.baselineRequests,
      cell: (row) => (
        <span className="block max-w-[180px] truncate text-ui-xs" title="每批请求前发送一次同协议探测">
          {row.baselineRequests > 0 ? '每批请求前探测' : '未启用探测'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 232,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <ListActions>
          <ListAction
            icon={<PlayIcon />}
            label={runningTaskId === row.id ? '运行中' : '运行'}
            disabled={runningTaskId === row.id}
            onClick={() => onRun(row)}
          />
          <ListAction icon={<CopyIcon />} label="复制" onClick={() => onCopy(row)} />
          {row.builtIn ? null : (
            <>
              <ListAction
                icon={<PencilIcon />}
                label="编辑"
                onClick={() => onEdit(row)}
              />
              <ListAction
                icon={<Trash2Icon />}
                label="删除"
                tone="danger"
                onClick={() => onDelete(row)}
              />
            </>
          )}
        </ListActions>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="test-tasks"
      filterMode="external"
      columns={columns}
      rows={tasks}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<ListChecksIcon />}
          title="还没有测试任务"
          description="创建任务并指定目标网关，MimicAI 会按固定延迟和速度生成测试请求。"
          action={{ label: '新建任务', onClick: onCreate }}
        />
      )}
    />
  )
}
