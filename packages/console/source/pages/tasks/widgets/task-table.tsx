import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  GatewayReference,
  ProtocolReference,
  RequestDefinitionReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import { formatDuration } from '@taicode/common-base/format'

import {
  formatOptionalDate,
  MISSING_VALUE,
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
  return `创建于 ${formatDate(task.createdTime)}`
}

function taskLoadSummary(task: TestTaskView): string {
  return task.turbo ? `Turbo · ${task.concurrency} 起` : `${task.concurrency} 并发`
}

function taskLoadDetail(task: TestTaskView): string {
  const stageLabel = task.turbo
    ? `每级 ${task.requestsPerStage} 次`
    : `共 ${task.requestsPerStage} 次`
  const warmupLabel = task.warmupRequests > 0 ? ` · 预热 ${task.warmupRequests}` : ''
  return `${stageLabel} · 基础 ${task.baselineRequests}${warmupLabel}`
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
              <StatusText tone="neutral" className="shrink-0 text-ui-2xs">
                内置
              </StatusText>
            ) : null}
            {task.enabled ? null : (
              <StatusText tone="warning" className="text-ui-xs">已停用</StatusText>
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
        <MobileMetric
          label="调度与节奏"
          value={taskModeLabel(task.mode)}
          detail={task.timingProfileName ?? '自定义节奏'}
        />
        <MobileMetric
          label="执行负载"
          value={taskLoadSummary(task)}
          detail={task.turbo
            ? `每级 ${task.requestsPerStage} 次`
            : `共 ${task.requestsPerStage} 次`}
        />
        <MobileMetric
          label="基础与预热"
          value={`基础 ${task.baselineRequests} 次`}
          detail={`预热 ${task.warmupRequests} 次`}
          mono
        />
        <MobileMetric
          label="最近运行"
          value={formatOptionalDate(task.lastRunTime)}
          mono={task.lastRunTime !== null}
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">{timing}</span>
        <TableRowActions
          menuLabel={`更多任务操作：${task.name}`}
          primary={{
            icon: <PlayIcon />,
            label: runningTaskId === task.id ? '运行中' : '运行',
            disabled: runningTaskId === task.id,
            onClick: () => props.onRun(task),
          }}
          actions={[
            {
              key: 'copy',
              icon: <CopyIcon />,
              label: '复制',
              onClick: () => props.onCopy(task),
            },
            ...(task.builtIn ? [] : [
              {
                key: 'edit',
                icon: <PencilIcon />,
                label: '编辑',
                onClick: () => props.onEdit(task),
              },
              {
                key: 'delete',
                icon: <Trash2Icon />,
                label: '删除',
                tone: 'danger' as const,
                onClick: () => props.onDelete(task),
              },
            ]),
          ]}
        />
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
      minWidth: 190,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[174px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
            {row.builtIn ? (
              <StatusText tone="neutral" className="shrink-0 text-ui-2xs">
                内置
              </StatusText>
            ) : null}
            {row.turbo ? (
              <span className="shrink-0 font-mono text-ui-2xs text-muted-foreground">Turbo</span>
            ) : null}
            {row.enabled ? null : (
              <StatusText tone="warning" className="shrink-0 text-ui-xs">已停用</StatusText>
            )}
          </div>
          <span className="block max-w-full truncate text-ui-xs text-muted-foreground">
            {taskModeLabel(row.mode)} · {row.timingProfileName ?? '自定义节奏'}
          </span>
        </div>
      ),
    },
    {
      key: 'target',
      header: '目标网关',
      minWidth: 120,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <div className="max-w-[104px]">
          <GatewayReference
            name={row.gatewayName}
            fields={[
              { label: '网关标识', value: row.gatewayId, mono: true },
            ]}
          />
        </div>
      ),
    },
    {
      key: 'request',
      header: '协议与请求',
      minWidth: 220,
      sortValue: (row) => `${row.protocol}:${row.model}:${row.cassetteName ?? ''}`,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[204px] flex-col items-start gap-0.5">
          <ProtocolReference
            protocol={row.protocol}
            fields={[
              { label: '请求路径', value: row.path, mono: true },
              { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
            ]}
          />
          <RequestDefinitionReference
            ariaLabel={`查看 ${row.name} 的请求内容`}
            model={row.model}
            streaming={row.streaming}
            path={row.path}
            prompt={row.prompt}
            cassetteName={row.cassetteName}
          />
        </div>
      ),
    },
    {
      key: 'load',
      header: '负载与探测',
      minWidth: 150,
      sortValue: (row) => row.concurrency,
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap">
          <span className="font-mono text-ui-xs font-medium tabular-nums">
            {taskLoadSummary(row)}
          </span>
          <span
            className="block max-w-[142px] truncate text-ui-2xs text-muted-foreground"
            title={taskLoadDetail(row)}
          >
            {taskLoadDetail(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'lastRun',
      header: '最近运行',
      minWidth: 124,
      sortValue: (row) => row.lastRunTime ?? '',
      cell: (row) => (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          {row.lastRunStatus === null ? (
            <StatusText tone="neutral">尚未运行</StatusText>
          ) : (
            <StatusText tone={statusTone(row.lastRunStatus)}>
              {runStatusLabel(row.lastRunStatus)}
            </StatusText>
          )}
          {row.lastRunTime === null ? null : (
            <span className="whitespace-nowrap font-mono text-ui-2xs text-muted-foreground">
              {formatOptionalDate(row.lastRunTime)}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'nextRun',
      header: '下次运行',
      minWidth: 116,
      sortValue: (row) => row.nextRunTime ?? '',
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDate(row.nextRunTime)}
        </span>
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
          {row.description ?? MISSING_VALUE}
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
      cell: (row) => (
        <span className="font-mono text-ui-xs">{row.cron ?? MISSING_VALUE}</span>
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
      storageKey="test-tasks-v2"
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
