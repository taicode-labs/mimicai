import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import {
  CassetteReference,
  GatewayReference,
  ProfileReference,
  ProtocolReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import {
  formatDate,
  formatDuration,
  formatMs,
  formatSpeed,
  runStatusLabel,
  statusTone,
  taskModeLabel,
} from '@root/format'

import type { TestTaskView } from '@root/services/mimicai'

interface TaskTableProps {
  readonly tasks: readonly TestTaskView[]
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
    totalCount,
    loading,
    runningTaskId,
    onRun,
    onCopy,
    onEdit,
    onDelete,
    onCreate,
  } = props

  const columns: readonly DataTableColumn<TestTaskView>[] = [
    {
      key: 'name',
      header: '任务名称',
      minWidth: 180,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[240px] items-center gap-2">
          <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
          {row.builtIn ? <Badge variant="info" className="shrink-0">内置</Badge> : null}
          {row.enabled ? null : <Badge variant="secondary" className="shrink-0">已停用</Badge>}
        </div>
      ),
    },
    {
      key: 'target',
      header: '目标网关',
      minWidth: 190,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <GatewayReference
          name={row.gatewayName}
          fields={[
            { label: '网关标识', value: row.gatewayId, mono: true },
            { label: '当前协议', value: row.protocol, mono: true },
          ]}
        />
      ),
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 150,
      sortValue: (row) => row.model,
      cell: (row) => (
        <span className="block max-w-[180px] truncate font-mono text-ui-xs" title={row.model}>
          {row.model}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 180,
      sortValue: (row) => row.protocol,
      cell: (row) => <ProtocolReference protocol={row.protocol} />,
    },
    {
      key: 'cassette',
      header: '测试数据',
      minWidth: 180,
      sortValue: (row) => row.cassetteName ?? '',
      cell: (row) => row.cassetteName === null
        ? <span className="text-ui-xs text-muted-foreground">通用 Prompt</span>
        : <CassetteReference name={row.cassetteName} />,
    },
    {
      key: 'profile',
      header: '时延预设',
      minWidth: 170,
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
      key: 'concurrency',
      header: '并发',
      align: 'right',
      minWidth: 72,
      sortValue: (row) => row.concurrency,
      cell: (row) => <span className="font-mono">{row.concurrency}</span>,
    },
    {
      key: 'requests',
      header: '请求数',
      align: 'right',
      minWidth: 80,
      sortValue: (row) => row.totalRequests,
      cell: (row) => <span className="font-mono">{row.totalRequests}</span>,
    },
    {
      key: 'schedule',
      header: '调度方式',
      minWidth: 104,
      sortValue: (row) => row.mode,
      cell: (row) => (
        <Badge variant={row.mode === 'manual' ? 'secondary' : 'info'}>
          {taskModeLabel(row.mode)}
        </Badge>
      ),
    },
    {
      key: 'lastStatus',
      header: '最近状态',
      minWidth: 108,
      sortValue: (row) => row.lastRunStatus ?? '',
      cell: (row) => row.lastRunStatus === null
        ? <span className="text-ui-xs text-muted-foreground">尚未运行</span>
        : (
            <StatusText tone={statusTone(row.lastRunStatus)}>
              {runStatusLabel(row.lastRunStatus)}
            </StatusText>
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
      key: 'gatewayId',
      header: '网关 ID',
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => row.gatewayId,
      cell: (row) => <IdCell value={row.gatewayId} />,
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
      key: 'warmup',
      header: '预热',
      align: 'right',
      minWidth: 72,
      defaultHidden: true,
      sortValue: (row) => row.warmupRequests,
      cell: (row) => <span className="font-mono">{row.warmupRequests}</span>,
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
      cell: (row) => <span className="font-mono">{formatSpeed(row.expectedGenerationSpeed)}</span>,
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
        <span className="block max-w-[180px] truncate text-ui-xs" title={`同协议请求头标记 · ${row.baselineRequests} 次`}>
          {row.baselineRequests} 次 · 同协议请求头
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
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
