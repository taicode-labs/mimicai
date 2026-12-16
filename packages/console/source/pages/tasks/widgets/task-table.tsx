import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProtocolReference, RequestDefinitionReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import { formatDuration } from '@taicode/common-base/format'

import {
  formatOptionalDate,
  isRunActive,
  MISSING_VALUE,
  runStatusLabel,
  taskModeLabel,
} from '@root/format'
import {
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  trustedPrimaryUnit,
  turboStopReasonLabel,
  validityLabel,
  validityTone,
} from '@root/measurement'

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
  readonly protocolIconKey: string | null
  readonly runningTaskId: string | null
  readonly onRun: (task: TestTaskView) => void
  readonly onCopy: (task: TestTaskView) => void
  readonly onEdit: (task: TestTaskView) => void
  readonly onDelete: (task: TestTaskView) => void
}

interface TaskConclusionProps {
  readonly task: TestTaskView
}

function taskTimingLabel(task: TestTaskView): string {
  if (task.nextRunTime !== null) return `下次运行 ${formatDate(task.nextRunTime)}`
  if (task.mode === 'manual') return '手动运行'
  if (task.mode === 'once') return '单次运行已完成'
  return `Cron ${task.cronExpression ?? MISSING_VALUE}`
}

function taskLoadLabel(task: TestTaskView): string {
  const execution = task.experimentSpecification.executionConfiguration
  return execution.turbo
    ? `${execution.concurrency} 起并发阶梯翻倍 · 每级 ${execution.requestsPerStage} 次`
    : `${execution.concurrency} 并发 · 共 ${execution.requestsPerStage} 次`
}

function taskScheduleLabel(task: TestTaskView): string {
  if (task.mode === 'cron') return task.cronExpression ?? 'Cron'
  if (task.mode === 'once') return '执行一次'
  return '按需运行'
}

function TaskConclusion(props: TaskConclusionProps) {
  const run = props.task.lastRun
  if (run === null) {
    return <StatusText tone="neutral">尚未运行</StatusText>
  }

  const pending = isRunActive(run.status) && run.conclusion.formal.total === 0
  const unit = trustedPrimaryUnit(run.conclusion)
  const reason = conclusionReasonText(run.conclusion)
  const formal = run.conclusion.formal

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <StatusText tone={pending ? 'info' : validityTone(run.conclusion.validity)}>
          {pending ? '测量中' : validityLabel(run.conclusion.validity)}
        </StatusText>
        <span className="truncate text-ui-2xs text-muted-foreground">
          {runStatusLabel(run.status)}
        </span>
      </div>

      {unit === null ? (
        <span
          className="line-clamp-2 text-ui-2xs leading-4 text-muted-foreground"
          title={reason ?? undefined}
        >
          {pending
            ? `已写入 ${run.requestCount} 条请求，等待正式样本`
            : reason ?? '没有可信的网关损耗结论'}
        </span>
      ) : (
        <div className="grid min-w-0 grid-cols-3 gap-2 font-mono text-ui-2xs tabular-nums">
          <span className="min-w-0">
            <span className="block text-muted-foreground">延迟</span>
            <span className="block truncate font-medium text-foreground">
              {formatSignedMilliseconds(unit.gatewayLatency?.estimateMilliseconds)}
            </span>
          </span>
          <span className="min-w-0">
            <span className="block text-muted-foreground">生成</span>
            <span className="block truncate font-medium text-foreground">
              {formatSignedRatio(unit.generationSpeedLoss?.estimate)}
            </span>
          </span>
          <span className="min-w-0">
            <span className="block text-muted-foreground">吞吐</span>
            <span className="block truncate font-medium text-foreground">
              {formatSignedRatio(unit.throughputSpeedLoss?.estimate)}
            </span>
          </span>
        </div>
      )}

      <div className="flex min-w-0 items-center gap-2 truncate text-ui-2xs text-muted-foreground">
        <span>
          {formal.total === 0
            ? '正式样本 0'
            : `${formal.failed}/${formal.total} 失败`}
        </span>
        {run.turbo === null ? null : (
          <>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              Turbo 稳定 {run.turbo.maxStableConcurrency ?? '—'}
              {' · '}
              {turboStopReasonLabel(run.turbo.stopReason)}
            </span>
          </>
        )}
      </div>
    </div>
  )
}

function TaskMobileItem(props: TaskMobileItemProps) {
  const { task, runningTaskId } = props
  const specification = task.experimentSpecification
  const execution = specification.executionConfiguration
  const measurement = specification.measurementConfiguration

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
              <StatusText tone="warning" className="text-ui-xs">已停用</StatusText>
            )}
          </div>
          <p className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {taskModeLabel(task.mode)}
            {' · '}
            {taskScheduleLabel(task)}
          </p>
          {task.description === null || task.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {task.description}
            </p>
          )}
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <ProtocolReference
          protocol={specification.gatewayEndpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
        <span
          className="min-w-0 flex-1 truncate text-ui-2xs text-muted-foreground"
          title={specification.gatewayEndpoint.gatewayName}
        >
          {specification.gatewayEndpoint.gatewayName}
        </span>
      </div>

      <TaskConclusion task={task} />

      <MobileMetricGrid>
        <MobileMetric
          label="测试数据"
          value={specification.datasetRevision?.datasetName ?? '通用 Prompt'}
          mono={specification.datasetRevision !== null}
        />
        <MobileMetric
          label="负载"
          value={execution.turbo ? `Turbo · ${execution.concurrency} 起` : `${execution.concurrency} 并发`}
          detail={execution.turbo ? `每级 ${execution.requestsPerStage} 次` : `共 ${execution.requestsPerStage} 次`}
          mono
        />
        <MobileMetric
          label="基础与预热"
          value={`启动基线 ${measurement.baselineRequests} 次`}
          detail={`每批穿插 ${measurement.probeRequestsPerBatch} 次 · 预热 ${execution.warmupRequests} 次`}
          mono
        />
        <MobileMetric
          label="下次运行"
          value={formatOptionalDate(task.nextRunTime)}
          mono={task.nextRunTime !== null}
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {taskTimingLabel(task)}
        </span>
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
      key: 'task',
      header: '任务与调度',
      minWidth: 190,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[210px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
            {row.builtIn ? (
              <span className="shrink-0 text-ui-2xs text-muted-foreground">内置</span>
            ) : null}
            {row.enabled ? null : (
              <StatusText tone="warning" className="shrink-0 text-ui-xs">已停用</StatusText>
            )}
          </div>
          <span className="truncate text-ui-2xs text-muted-foreground">
            {taskModeLabel(row.mode)}
            {' · '}
            {taskScheduleLabel(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'subject',
      header: '测量对象',
      minWidth: 160,
      sortValue: (row) => [
        row.experimentSpecification.gatewayEndpoint.gatewayName,
        protocolById.get(row.experimentSpecification.gatewayEndpoint.protocol)?.title
          ?? row.experimentSpecification.gatewayEndpoint.protocol,
      ].join(':'),
      cell: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        const protocol = protocolById.get(endpoint.protocol)
        return (
          <div className="flex min-w-0 max-w-[180px] flex-col items-start gap-0.5">
            <ProtocolReference
              protocol={endpoint.protocol}
              label={protocol?.title}
              iconKey={protocol?.iconKey}
            />
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={endpoint.gatewayName}
            >
              {endpoint.gatewayName}
            </span>
          </div>
        )
      },
    },
    {
      key: 'load',
      header: '负载',
      minWidth: 136,
      sortValue: (row) => row.experimentSpecification.executionConfiguration.concurrency,
      cell: (row) => {
        const execution = row.experimentSpecification.executionConfiguration
        return (
          <div className="flex min-w-0 max-w-[160px] flex-col gap-0.5 whitespace-nowrap">
            <span className="font-mono text-ui-xs font-medium tabular-nums">
              {execution.turbo ? `Turbo · ${execution.concurrency} 起` : `固定并发 ${execution.concurrency}`}
            </span>
            <span className="truncate text-ui-2xs text-muted-foreground">
              {execution.turbo ? `每级 ${execution.requestsPerStage} 次` : `共 ${execution.requestsPerStage} 次`}
              {' · '}
              预热 {execution.warmupRequests}
            </span>
          </div>
        )
      },
    },
    {
      key: 'request',
      header: '请求与探测',
      minWidth: 184,
      sortValue: (row) => row.experimentSpecification.datasetRevision?.datasetName ?? '',
      cell: (row) => {
        const specification = row.experimentSpecification
        const endpoint = specification.gatewayEndpoint
        const request = specification.requestConfiguration
        const measurement = specification.measurementConfiguration
        const protocol = protocolById.get(endpoint.protocol)
        return (
          <div className="flex min-w-0 max-w-[210px] flex-col items-start gap-0.5">
            <RequestDefinitionReference
              ariaLabel={`查看任务 ${row.name} 的完整请求定义`}
              gatewayName={endpoint.gatewayName}
              gatewayId={endpoint.gatewayId}
              protocol={endpoint.protocol}
              protocolTitle={protocol?.title}
              model={request.model}
              streaming={request.streaming}
              path={specification.resolvedPath}
              prompt={request.prompt}
              datasetRevisionName={specification.datasetRevision?.datasetName ?? null}
              timingPresetName={measurement.timingPresetName}
              loadLabel={taskLoadLabel(row)}
              baselineRequests={measurement.baselineRequests}
              probeRequestsPerBatch={measurement.probeRequestsPerBatch}
              warmupRequests={specification.executionConfiguration.warmupRequests}
            />
            <span className="truncate text-ui-2xs text-muted-foreground">
              启动基线 {measurement.baselineRequests} 次 · 每批 {measurement.probeRequestsPerBatch} 次
            </span>
          </div>
        )
      },
    },
    {
      key: 'lastRun',
      header: '最近结论',
      minWidth: 248,
      sortValue: (row) => row.lastRun?.startedTime ?? row.lastRun?.finishedTime ?? '',
      cell: (row) => (
        <div className="min-w-0 max-w-[280px]">
          <TaskConclusion task={row} />
        </div>
      ),
    },
    {
      key: 'nextRun',
      header: '下次运行',
      minWidth: 132,
      sortValue: (row) => row.nextRunTime ?? '',
      cell: (row) => (
        <div className="flex min-w-0 max-w-[150px] flex-col gap-0.5">
          <span className="truncate font-mono text-ui-xs text-foreground">
            {formatOptionalDate(row.nextRunTime)}
          </span>
          <span className="truncate text-ui-2xs text-muted-foreground">
            上次 {formatOptionalDate(row.lastRun?.finishedTime ?? row.lastRun?.startedTime)}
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
      key: 'gatewayId',
      header: '网关标识',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.gatewayEndpoint.gatewayId,
      cell: (row) => <IdCell value={row.experimentSpecification.gatewayEndpoint.gatewayId} />,
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.requestConfiguration.model,
      cell: (row) => {
        const model = row.experimentSpecification.requestConfiguration.model
        return (
          <span className="block max-w-[200px] truncate font-mono text-ui-xs" title={model}>
            {model}
          </span>
        )
      },
    },
    {
      key: 'path',
      header: '请求路径',
      minWidth: 200,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.resolvedPath,
      cell: (row) => {
        const path = row.experimentSpecification.resolvedPath
        return (
          <span className="block max-w-[240px] truncate font-mono text-ui-xs" title={path}>
            {path}
          </span>
        )
      },
    },
    {
      key: 'streaming',
      header: '响应方式',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.requestConfiguration.streaming ? '1' : '0',
      cell: (row) => (
        <span className="text-ui-xs">
          {row.experimentSpecification.requestConfiguration.streaming ? 'SSE 流式' : 'JSON 非流式'}
        </span>
      ),
    },
    {
      key: 'timeout',
      header: '超时',
      align: 'right',
      minWidth: 84,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.executionConfiguration.timeoutMilliseconds,
      cell: (row) => (
        <span className="font-mono">
          {formatDuration(row.experimentSpecification.executionConfiguration.timeoutMilliseconds)}
        </span>
      ),
    },
    {
      key: 'cron',
      header: 'Cron',
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.cronExpression ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs">{row.cronExpression ?? MISSING_VALUE}</span>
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
      storageKey="test-tasks-v4"
      filterMode="external"
      columns={columns}
      rows={tasks}
      rowKey={(row) => row.id}
      mobile={{
        label: '测试任务列表',
        renderItem: (task) => {
          const protocol = protocolById.get(
            task.experimentSpecification.gatewayEndpoint.protocol,
          )
          return (
            <TaskMobileItem
              task={task}
              protocolTitle={protocol?.title ?? null}
              protocolIconKey={protocol?.iconKey ?? null}
              runningTaskId={runningTaskId}
              onRun={onRun}
              onCopy={onCopy}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          )
        },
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
