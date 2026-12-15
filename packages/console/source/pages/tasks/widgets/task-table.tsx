import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  ExperimentReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import { formatDuration } from '@taicode/common-base/format'

import {
  formatOptionalDate,
  requestSummaryLabel,
  MISSING_VALUE,
  runStatusLabel,
  statusTone,
  taskModeLabel,
} from '@root/format'

import type { DatasetProtocol, TestTaskView } from '@root/services/mimicai'

interface TaskTableProps {
  readonly tasks: readonly TestTaskView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly runningTaskId: string | null
  readonly onRun: (task: TestTaskView) => void
  readonly onCopy: (task: TestTaskView) => void
  readonly onEdit: (task: TestTaskView) => void
  readonly onDelete: (task: TestTaskView) => void
  readonly onCreate: () => void
}

interface TaskMobileItemProps {
  readonly task: TestTaskView
  readonly protocolTitle: string | null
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

function taskMetaLabel(task: TestTaskView): string {
  return [
    taskModeLabel(task.mode),
    task.timingProfileName ?? '自定义节奏',
    task.turbo ? 'Turbo' : null,
    task.builtIn ? '内置' : null,
  ].filter((value): value is string => value !== null).join(' · ')
}

function TaskMobileItem(props: TaskMobileItemProps) {
  const { task, protocolTitle, runningTaskId } = props
  const timing = taskTimingLabel(task)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {task.name}
            </h3>
            {task.enabled ? null : (
              <StatusText tone="warning" className="text-ui-xs">已停用</StatusText>
            )}
          </div>
          <p className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {taskMetaLabel(task)}
          </p>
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

      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0">
          <ExperimentReference
            ariaLabel={`查看 ${task.name} 的实验配置`}
            gatewayName={task.gatewayName}
            gatewayId={task.gatewayId}
            protocol={task.protocol}
            protocolTitle={protocolTitle}
            model={task.model}
            path={task.path}
            streaming={task.streaming}
            cassetteName={task.cassetteName}
            prompt={task.prompt}
            profileName={task.timingProfileName}
            concurrency={task.concurrency}
            requestsPerStage={task.requestsPerStage}
            turbo={task.turbo}
            baselineRequests={task.baselineRequests}
            warmupRequests={task.warmupRequests}
          />
        </div>
        <span className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground" title={task.gatewayName}>
          {task.gatewayName}
        </span>
      </div>
      <p
        className="max-w-full truncate text-ui-2xs text-muted-foreground"
        title={requestSummaryLabel(task.streaming, task.cassetteName)}
      >
        {requestSummaryLabel(task.streaming, task.cassetteName)}
      </p>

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
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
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
      header: '任务与调度',
      minWidth: 180,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[180px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
            {row.enabled ? null : (
              <StatusText tone="warning" className="shrink-0 text-ui-xs">已停用</StatusText>
            )}
          </div>
          <span
            className="block max-w-full truncate text-ui-xs text-muted-foreground"
            title={taskMetaLabel(row)}
          >
            {taskMetaLabel(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'experiment',
      header: '实验与请求',
      minWidth: 250,
      sortValue: (row) => [
        row.gatewayName,
        protocolById.get(row.protocol)?.title ?? row.protocol,
        row.model,
        row.cassetteName ?? '',
      ].join(':'),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[250px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <div className="min-w-0">
              <ExperimentReference
                ariaLabel={`查看 ${row.name} 的实验配置`}
                gatewayName={row.gatewayName}
                gatewayId={row.gatewayId}
                protocol={row.protocol}
                protocolTitle={protocolById.get(row.protocol)?.title}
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
            </div>
            <span
              className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground"
              title={row.gatewayName}
            >
              {row.gatewayName}
            </span>
          </div>
          <span
            className="block max-w-full truncate text-ui-2xs text-muted-foreground"
            title={requestSummaryLabel(row.streaming, row.cassetteName)}
          >
            {requestSummaryLabel(row.streaming, row.cassetteName)}
          </span>
        </div>
      ),
    },
    {
      key: 'load',
      header: '负载与探测',
      minWidth: 136,
      sortValue: (row) => row.concurrency,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[136px] flex-col gap-0.5 whitespace-nowrap">
          <span className="font-mono text-ui-xs font-medium tabular-nums">
            {taskLoadSummary(row)}
          </span>
          <span
            className="block max-w-full truncate text-ui-2xs text-muted-foreground"
            title={taskLoadDetail(row)}
          >
            {taskLoadDetail(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'run',
      header: '最近与下次运行',
      minWidth: 148,
      sortValue: (row) => row.lastRunTime ?? '',
      cell: (row) => (
        <div className="flex min-w-0 max-w-[148px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 max-w-full items-center gap-1.5">
            {row.lastRunStatus === null ? (
              <StatusText tone="neutral">尚未运行</StatusText>
            ) : (
              <StatusText tone={statusTone(row.lastRunStatus)}>
                {runStatusLabel(row.lastRunStatus)}
              </StatusText>
            )}
            {row.lastRunTime === null ? null : (
              <span className="min-w-0 truncate whitespace-nowrap font-mono text-ui-2xs text-muted-foreground">
                {formatOptionalDate(row.lastRunTime)}
              </span>
            )}
          </div>
          <span
            className="block max-w-full truncate whitespace-nowrap font-mono text-ui-2xs text-muted-foreground"
            title={row.nextRunTime === null ? '未设置下次运行' : formatOptionalDate(row.nextRunTime)}
          >
            {row.nextRunTime === null ? '下次 —' : `下次 ${formatOptionalDate(row.nextRunTime)}`}
          </span>
        </div>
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
      key: 'target',
      header: '目标网关',
      minWidth: 128,
      defaultHidden: true,
      sortValue: (row) => row.gatewayName,
      cell: (row) => (
        <div className="min-w-0 max-w-[128px]">
          <span className="block truncate text-ui-xs font-medium" title={row.gatewayName}>
            {row.gatewayName}
          </span>
          <span className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground" title={row.gatewayId}>
            {row.gatewayId}
          </span>
        </div>
      ),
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
      minWidth: 108,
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
      storageKey="test-tasks-v3"
      filterMode="external"
      columns={columns}
      rows={tasks}
      rowKey={(row) => row.id}
      mobile={{
        label: '测试任务列表',
        renderItem: (task) => (
          <TaskMobileItem
            task={task}
            protocolTitle={protocolById.get(task.protocol)?.title ?? null}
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
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity="测试任务" onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<ListChecksIcon />}
          title="还没有测试任务"
          description="创建任务并指定目标网关，按模拟基准延迟与生成速度发起测试请求。"
          action={{ label: '新建任务', onClick: onCreate }}
        />
      )}
    />
  )
}
