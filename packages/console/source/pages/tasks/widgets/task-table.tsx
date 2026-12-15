import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  ExperimentReference,
  GatewayReference,
  ProtocolReference,
  RequestDefinitionReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { formatDate } from '@taicode/common-base/datetime'
import { formatDuration } from '@taicode/common-base/format'

import {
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

interface TaskMobileItemProps {
  readonly task: TestTaskView
  readonly runningTaskId: string | null
  readonly onRun: (task: TestTaskView) => void
  readonly onCopy: (task: TestTaskView) => void
  readonly onEdit: (task: TestTaskView) => void
  readonly onDelete: (task: TestTaskView) => void
}

function taskTimingLabel(task: TestTaskView): string {
  if (task.nextRunTime !== null) return `下次运行 ${formatDate(task.nextRunTime)}`
  if (task.lastRunTime !== null) return `最近运行 ${formatDate(task.lastRunTime)}`
  return `创建于 ${formatDate(task.createdTime)}`
}

function TaskMobileItem(props: TaskMobileItemProps) {
  const { task, runningTaskId } = props
  const timing = taskTimingLabel(task)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {task.name}
            </h3>
            {task.builtIn ? (
              <span className="text-ui-2xs text-muted-foreground">内置</span>
            ) : null}
            {task.enabled ? null : (
              <StatusText tone="neutral" className="text-ui-xs">已停用</StatusText>
            )}
          </div>
          {task.description === null || task.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {task.description}
            </p>
          )}
        </div>
        {task.lastRunStatus === null ? (
          <StatusText tone="neutral" className="shrink-0 text-ui-xs">尚未运行</StatusText>
        ) : (
          <StatusText tone={statusTone(task.lastRunStatus)} className="shrink-0 text-ui-xs">
            {runStatusLabel(task.lastRunStatus)}
          </StatusText>
        )}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <GatewayReference
          name={task.gatewayName}
          fields={[
            { label: '网关标识', value: task.gatewayId, mono: true },
          ]}
        />
        <ProtocolReference
          protocol={task.protocol}
          fields={[
            { label: '请求路径', value: task.path, mono: true },
            { label: '响应方式', value: task.streaming ? 'SSE 流式' : 'JSON 非流式' },
          ]}
        />
      </div>

      <RequestDefinitionReference
        ariaLabel={`查看 ${task.name} 的请求内容`}
        model={task.model}
        streaming={task.streaming}
        path={task.path}
        prompt={task.prompt}
        cassetteName={task.cassetteName}
      />

      <MobileMetricGrid>
        <MobileMetric label="调度方式" value={taskModeLabel(task.mode)} />
        <MobileMetric
          label="执行负载"
          value={task.turbo ? `${task.concurrency} 起` : `${task.concurrency} 并发`}
          detail={task.turbo
            ? `每级 ${task.requestsPerStage} 次`
            : `共 ${task.requestsPerStage} 次`}
        />
        <MobileMetric
          label="时延预设"
          value={task.timingProfileName ?? '自定义'}
          detail={`基础探测 ${task.baselineRequests} 次`}
        />
        <MobileMetric
          label="最近执行"
          value={task.lastRunTime === null ? '尚未运行' : formatDate(task.lastRunTime)}
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">{timing}</span>
        <ListActions>
          <ListAction
            icon={<PlayIcon />}
            label={runningTaskId === task.id ? '运行中' : '运行'}
            disabled={runningTaskId === task.id}
            onClick={() => props.onRun(task)}
          />
          <ListAction icon={<CopyIcon />} label="复制" onClick={() => props.onCopy(task)} />
          {task.builtIn ? null : (
            <>
              <ListAction
                icon={<PencilIcon />}
                label="编辑"
                onClick={() => props.onEdit(task)}
              />
              <ListAction
                icon={<Trash2Icon />}
                label="删除"
                tone="danger"
                onClick={() => props.onDelete(task)}
              />
            </>
          )}
        </ListActions>
      </MobileListFooter>
    </article>
  )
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
      header: '任务与调度',
      minWidth: 210,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[280px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
            {row.builtIn ? (
              <span className="shrink-0 text-ui-2xs text-muted-foreground">内置</span>
            ) : null}
            {row.turbo ? (
              <span className="shrink-0 font-mono text-ui-2xs text-muted-foreground">Turbo</span>
            ) : null}
            {row.enabled ? null : (
              <StatusText tone="neutral" className="shrink-0 text-ui-xs">已停用</StatusText>
            )}
          </div>
          <span className="block max-w-full truncate text-ui-xs text-muted-foreground">
            {taskModeLabel(row.mode)} · {taskTimingLabel(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'target',
      header: '目标网关',
      minWidth: 132,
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
      key: 'experiment',
      header: '协议与请求',
      minWidth: 320,
      sortValue: (row) => `${row.protocol}:${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => {
        const profileLabel = row.timingProfileName ?? '自定义节奏'
        const loadLabel = row.turbo
          ? `${row.concurrency} 起 · 每级 ${row.requestsPerStage} 次`
          : `${row.concurrency} 并发 · ${row.requestsPerStage} 次`
        const summary = `${row.cassetteName ?? '通用 Prompt'} · ${profileLabel} · ${loadLabel}`
        return (
          <div className="flex min-w-0 max-w-[360px] flex-col items-start gap-0.5">
            <ExperimentReference
              ariaLabel={`查看 ${row.name} 的协议与请求配置`}
              protocol={row.protocol}
              model={row.model}
              path={row.path}
              streaming={row.streaming}
              cassetteName={row.cassetteName}
              prompt={row.prompt}
              profileName={row.timingProfileName}
              concurrency={row.concurrency}
              requestsPerStage={row.requestsPerStage}
              turbo={row.turbo}
              baselineRequests={row.baselineRequests}
              warmupRequests={row.warmupRequests}
            />
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={summary}
            >
              {summary}
            </span>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: '最近状态',
      minWidth: 96,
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
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 112,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={`更多任务操作：${row.name}`}
          primary={{
            icon: <PlayIcon />,
            label: runningTaskId === row.id ? '运行中' : '运行',
            disabled: runningTaskId === row.id,
            onClick: () => onRun(row),
          }}
          actions={[
            {
              key: 'copy',
              icon: <CopyIcon />,
              label: '复制',
              onClick: () => onCopy(row),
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
      storageKey="test-tasks"
      filterMode="external"
      columns={columns}
      rows={tasks}
      rowKey={(row) => row.id}
      mobile={{
        label: '测试任务列表',
        renderItem: (task) => (
          <TaskMobileItem
            task={task}
            runningTaskId={runningTaskId}
            onRun={onRun}
            onCopy={onCopy}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      }}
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
