import { CopyIcon, ListChecksIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProtocolReference, RequestDefinitionReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDateTime } from '@taicode/common-base/datetime'
import { formatDuration, formatPercent } from '@taicode/common-base/format'

import {
  formatOptionalDateTime,
  isRunActive,
  MISSING_VALUE,
  taskModeLabel,
} from '@root/format'
import {
  GENERATION_SPEED_LOSS_LABEL,
  THROUGHPUT_SPEED_LOSS_LABEL,
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLossLabel,
  latencyIntervalDetail,
  speedLossEstimateTitle,
  trustedPrimaryUnit,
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

interface TaskStateView {
  readonly label: string
  readonly tone: 'success' | 'danger' | 'warning' | 'info' | 'neutral'
}

function taskLoadLabel(task: TestTaskView): string {
  const execution = task.experimentSpecification.executionConfiguration
  return execution.turbo
    ? `${execution.concurrency} 起并发阶梯翻倍 · 每级 ${execution.requestsPerStage} 次`
    : `${execution.concurrency} 并发 · 共 ${execution.requestsPerStage} 次`
}

function taskFooterTimeLabel(task: TestTaskView): string | null {
  if (task.nextRunTime !== null) {
    return `下次运行 ${formatDateTime(task.nextRunTime)}`
  }
  const lastRunTime = task.lastRun?.finishedTime ?? task.lastRun?.startedTime ?? null
  return lastRunTime === null ? null : `最近运行 ${formatDateTime(lastRunTime)}`
}

function taskState(task: TestTaskView): TaskStateView {
  const run = task.lastRun
  if (run !== null && isRunActive(run.status)) {
    return { label: '运行中', tone: 'info' }
  }
  if (!task.enabled) {
    return { label: '已停用', tone: 'warning' }
  }
  if (run === null) {
    return { label: '待运行', tone: 'neutral' }
  }
  if (run.conclusion.validity === 'valid') {
    return { label: '已启用', tone: 'success' }
  }
  if (run.conclusion.validity === 'degraded') {
    return { label: '最近测量降级', tone: 'warning' }
  }
  return { label: '最近测量异常', tone: 'danger' }
}

function taskLossUnavailableTitle(task: TestTaskView, metricLabel: string): string {
  const run = task.lastRun
  if (run === null) return `任务尚未运行，没有可用的${metricLabel}；不会回退到历史运行`
  if (isRunActive(run.status)) {
    return `最近一次运行尚未完成，等待可用的${metricLabel}；不会回退到历史运行`
  }
  const reason = conclusionReasonText(run.conclusion)
  return reason === null
    ? `最近一次测量没有形成可用的${metricLabel}；不会回退到历史运行`
    : `最近一次测量异常：${reason}；不会回退到历史运行`
}

function TaskMobileItem(props: TaskMobileItemProps) {
  const { task, runningTaskId } = props
  const specification = task.experimentSpecification
  const endpoint = specification.gatewayEndpoint
  const state = taskState(task)
  const unit = task.lastRun === null ? null : trustedPrimaryUnit(task.lastRun.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const generationSpeedLoss = unit?.generationSpeedLoss ?? null
  const throughputSpeedLoss = unit?.throughputSpeedLoss ?? null
  const failureRate = task.lastRun?.conclusion.formal.failureRate ?? null
  const timingLabel = taskFooterTimeLabel(task)
  const protocolLabel = props.protocolTitle ?? endpoint.protocol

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
          </div>
          <p className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
            {taskModeLabel(task.mode)}
            {task.mode === 'cron' && task.cronExpression !== null
              ? ` · ${task.cronExpression}`
              : ''}
          </p>
        </div>
        <StatusText tone={state.tone} size="xs" className="shrink-0">
          {state.label}
        </StatusText>
      </div>

      <div className="flex min-w-0 items-center justify-between gap-3">
        <span
          className="min-w-0 flex-1 truncate text-ui-xs text-foreground"
          title={endpoint.gatewayName}
        >
          {endpoint.gatewayName}
        </span>
        <ProtocolReference
          iconOnly
          ariaLabel={`查看任务 ${task.name} 使用的协议：${protocolLabel}`}
          protocol={endpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
      </div>

      <MobileMetricList
        items={[
          {
            key: 'latency-loss',
            label: '延迟损失',
            value: latency === null
              ? '—'
              : formatSignedMilliseconds(latency.estimateMilliseconds),
            mono: true,
          },
          {
            key: 'generation-speed-loss',
            label: GENERATION_SPEED_LOSS_LABEL,
            value: formatSignedRatio(generationSpeedLoss?.estimate),
            mono: true,
          },
          {
            key: 'throughput-speed-loss',
            label: THROUGHPUT_SPEED_LOSS_LABEL,
            value: formatSignedRatio(throughputSpeedLoss?.estimate),
            mono: true,
          },
          {
            key: 'failure-rate',
            label: '失败率',
            value: formatPercent(failureRate),
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {timingLabel ?? ''}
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
      header: '任务',
      minWidth: 144,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[180px] items-center gap-1.5">
          <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
          {row.builtIn ? (
            <span className="shrink-0 text-ui-2xs text-muted-foreground">内置</span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'gateway',
      header: '网关',
      minWidth: 130,
      sortValue: (row) => row.experimentSpecification.gatewayEndpoint.gatewayName,
      cell: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        return (
          <span
            className="block max-w-[190px] truncate text-ui-xs text-foreground"
            title={endpoint.gatewayName}
          >
            {endpoint.gatewayName}
          </span>
        )
      },
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 68,
      sortValue: (row) => (
        protocolById.get(row.experimentSpecification.gatewayEndpoint.protocol)?.title
          ?? row.experimentSpecification.gatewayEndpoint.protocol
      ),
      cell: (row) => {
        const endpoint = row.experimentSpecification.gatewayEndpoint
        const protocol = protocolById.get(endpoint.protocol)
        const protocolLabel = protocol?.title ?? endpoint.protocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={`查看任务 ${row.name} 使用的协议：${protocolLabel}`}
            protocol={endpoint.protocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'state',
      header: '状态',
      minWidth: 84,
      sortValue: (row) => taskState(row).label,
      cell: (row) => {
        const state = taskState(row)
        const reason = row.lastRun === null
          ? null
          : conclusionReasonText(row.lastRun.conclusion)
        return (
          <div title={reason ?? undefined}>
            <StatusText tone={state.tone} size="xs">{state.label}</StatusText>
          </div>
        )
      },
    },
    {
      key: 'trigger',
      header: '触发',
      minWidth: 56,
      sortValue: (row) => row.mode,
      cell: (row) => (
        <span
          className="text-ui-xs text-foreground"
          title={row.mode === 'cron' ? row.cronExpression ?? undefined : undefined}
        >
          {taskModeLabel(row.mode)}
        </span>
      ),
    },
    {
      key: 'latencyLoss',
      header: '延迟损失',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => (
        row.lastRun === null
          ? null
          : trustedPrimaryUnit(row.lastRun.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null
      ),
      cell: (row) => {
        const unit = row.lastRun === null ? null : trustedPrimaryUnit(row.lastRun.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const value = latency === null
          ? '—'
          : formatSignedMilliseconds(latency.estimateMilliseconds)
        const gatewayName = row.experimentSpecification.gatewayEndpoint.gatewayName
        const title = latency === null
          ? taskLossUnavailableTitle(row, '延迟损失')
          : `最近一次运行的${gatewayLossLabel(gatewayName)}：${value}；${latencyIntervalDetail(latency)}；${gatewayLatencyLossExplanation(gatewayName)}`
        return <TableMetricCell value={value} title={title} />
      },
    },
    {
      key: 'generationSpeedLoss',
      header: GENERATION_SPEED_LOSS_LABEL,
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        row.lastRun === null
          ? null
          : trustedPrimaryUnit(row.lastRun.conclusion)?.generationSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = row.lastRun === null ? null : trustedPrimaryUnit(row.lastRun.conclusion)
        const generation = unit?.generationSpeedLoss ?? null
        const value = formatSignedRatio(generation?.estimate)
        const title = generation === null
          ? taskLossUnavailableTitle(row, GENERATION_SPEED_LOSS_LABEL)
          : speedLossEstimateTitle(GENERATION_SPEED_LOSS_LABEL, generation)
        return <TableMetricCell value={value} title={title} />
      },
    },
    {
      key: 'throughputSpeedLoss',
      header: THROUGHPUT_SPEED_LOSS_LABEL,
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        row.lastRun === null
          ? null
          : trustedPrimaryUnit(row.lastRun.conclusion)?.throughputSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = row.lastRun === null ? null : trustedPrimaryUnit(row.lastRun.conclusion)
        const throughput = unit?.throughputSpeedLoss ?? null
        const value = formatSignedRatio(throughput?.estimate)
        const title = throughput === null
          ? taskLossUnavailableTitle(row, THROUGHPUT_SPEED_LOSS_LABEL)
          : speedLossEstimateTitle(THROUGHPUT_SPEED_LOSS_LABEL, throughput)
        return <TableMetricCell value={value} title={title} />
      },
    },
    {
      key: 'nextRun',
      header: '下次运行',
      minWidth: 132,
      sortValue: (row) => row.nextRunTime ?? '',
      cell: (row) => (
        <span
          className="block max-w-[150px] truncate font-mono text-ui-xs text-foreground"
          title={row.nextRunTime === null ? undefined : formatOptionalDateTime(row.nextRunTime)}
        >
          {formatOptionalDateTime(row.nextRunTime)}
        </span>
      ),
    },
    {
      key: 'definition',
      header: '请求定义',
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => (
        row.experimentSpecification.datasetRevision?.datasetName ?? '通用 Prompt'
      ),
      cell: (row) => {
        const specification = row.experimentSpecification
        const endpoint = specification.gatewayEndpoint
        const request = specification.requestConfiguration
        const measurement = specification.measurementConfiguration
        const protocol = protocolById.get(endpoint.protocol)
        return (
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
            startupComparisonGroupCount={measurement.startupComparisonGroupCount}
          />
        )
      },
    },
    {
      key: 'load',
      header: '负载与探测',
      minWidth: 190,
      defaultHidden: true,
      sortValue: (row) => row.experimentSpecification.executionConfiguration.concurrency,
      cell: (row) => {
        const measurement = row.experimentSpecification.measurementConfiguration
        return (
          <div className="flex min-w-0 max-w-[240px] flex-col gap-0.5 text-ui-xs">
            <span className="truncate">{taskLoadLabel(row)}</span>
            <span className="truncate text-ui-2xs text-muted-foreground">
              每批双探测 · 启动预检 {measurement.startupComparisonGroupCount} 组
            </span>
          </div>
        )
      },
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
      minWidth: 88,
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
      storageKey="test-tasks-v9"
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
