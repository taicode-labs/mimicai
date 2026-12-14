import { ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate, formatMs, formatNumber, statusTone } from '@root/format'

import type { TestTaskView } from '@root/services/mimicai'

interface TaskTableProps {
  readonly tasks: readonly TestTaskView[]
  readonly totalCount: number
  readonly loading: boolean
  readonly runningTaskId: string | null
  readonly onRun: (task: TestTaskView) => void
  readonly onEdit: (task: TestTaskView) => void
  readonly onDelete: (task: TestTaskView) => void
  readonly onCreate: () => void
}

function modeLabel(mode: string): string {
  switch (mode) {
    case 'manual':
      return '手动'
    case 'once':
      return '单次'
    case 'cron':
      return '定时'
    default:
      return mode
  }
}

export function TaskTable(props: TaskTableProps) {
  const {
    tasks,
    totalCount,
    loading,
    runningTaskId,
    onRun,
    onEdit,
    onDelete,
    onCreate,
  } = props

  const columns: readonly DataTableColumn<TestTaskView>[] = [
    {
      key: 'name',
      header: '任务',
      minWidth: 156,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="min-w-0 max-w-[160px]">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{row.name}</span>
            {row.enabled ? null : <Badge variant="secondary">已停用</Badge>}
          </div>
          <div className="truncate text-ui-xs text-muted-foreground" title={row.description ?? ''}>
            {row.description ?? '无描述'}
          </div>
        </div>
      ),
    },
    {
      key: 'target',
      header: '目标与模型',
      minWidth: 190,
      cell: (row) => (
        <div className="min-w-0 max-w-[188px]">
          <div className="truncate font-mono text-ui-xs" title={`${row.targetBaseUrl}${row.path}`}>
            {row.targetBaseUrl}{row.path}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-ui-xs text-muted-foreground">
            <span className="truncate">{row.model}</span>
            {row.apiKeySet ? <Badge variant="outline">API Key</Badge> : null}
          </div>
        </div>
      ),
    },
    {
      key: 'profile',
      header: '数据与配置',
      minWidth: 136,
      cell: (row) => (
        <div className="min-w-0 max-w-[150px] space-y-1 text-ui-xs">
          <div className="truncate" title={row.cassetteName ?? undefined}><span className="text-muted-foreground">数据 </span>{row.cassetteName ?? '—'}</div>
          <div className="truncate" title={row.profileName ?? undefined}><span className="text-muted-foreground">Profile </span>{row.profileName ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'load',
      header: '负载',
      align: 'right',
      minWidth: 108,
      sortValue: (row) => row.totalRequests,
      cell: (row) => (
        <div className="max-w-[124px] font-mono text-ui-xs">
          <div className="truncate">{row.concurrency} 并发</div>
          <div className="truncate text-muted-foreground">{row.totalRequests} 次 · 预热 {row.warmupRequests}</div>
        </div>
      ),
    },
    {
      key: 'expectation',
      header: '期望时延',
      align: 'right',
      minWidth: 108,
      defaultHidden: true,
      sortValue: (row) => row.expectedTtftMs,
      cell: (row) => (
        <div className="font-mono text-ui-xs">
          <div>{formatMs(row.expectedTtftMs)}</div>
          <div className="text-muted-foreground">{formatNumber(row.expectedTps)} TPS</div>
        </div>
      ),
    },
    {
      key: 'schedule',
      header: '调度',
      minWidth: 128,
      sortValue: (row) => row.nextRunTime ?? '',
      cell: (row) => (
        <div className="min-w-0 max-w-[140px] text-ui-xs">
          <Badge variant={row.mode === 'manual' ? 'secondary' : 'info'}>{modeLabel(row.mode)}</Badge>
          {row.mode === 'cron' ? (
            <div className="mt-1 truncate font-mono text-muted-foreground">{row.cron ?? '—'}</div>
          ) : null}
          {row.nextRunTime === null ? null : (
            <div className="mt-1 truncate text-muted-foreground" title={row.nextRunTime}>
              下次 {formatDate(row.nextRunTime)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'last',
      header: '最近运行',
      minWidth: 120,
      sortValue: (row) => row.lastRunTime ?? '',
      cell: (row) => (
        <div className="max-w-[128px] space-y-1 text-ui-xs">
          {row.lastRunStatus === null
            ? <span className="text-muted-foreground">尚未运行</span>
            : (
                <StatusText tone={statusTone(row.lastRunStatus)}>
                  {row.lastRunStatus}
                </StatusText>
              )}
          {row.lastRunTime === null ? null : (
            <div className="font-mono text-muted-foreground">{formatDate(row.lastRunTime)}</div>
          )}
        </div>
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
          description="创建任务并指定目标网关，MimicAI 会按固定 TTFT、TPS 生成测试请求。"
          action={{ label: '新建任务', onClick: onCreate }}
        />
      )}
    />
  )
}
