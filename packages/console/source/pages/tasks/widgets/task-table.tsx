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
import { taskModeLabel } from '@root/base/schedule-modes'
import { TableRowActions } from '@root/base/table-row-actions'
import { EmptyView, IdCell, StatusText } from '@taicode/common-web/components'
import { formatDateTime } from '@taicode/common-base/datetime'
import { formatDuration, formatPercent } from '@taicode/common-base/format'

import {
  formatOptionalDateTime,
  isExecutionActive,
  MISSING_VALUE,
} from '@root/format'
import {
  failureRateExplanation,
  gatewayDurationLossDirection,
  gatewayDurationLossExplanation,
  gatewayDurationLossLabel,
  gatewayLatencyLossDirection,
  generationSpeedLossExplanation,
  generationSpeedLossDirection,
  generationSpeedLossLabel,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
  throughputSpeedLossLabel,
  conclusionReasonText,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLatencyLossExplanation,
  gatewayLatencyLossLabel,
  mimicaiMeasurementFailureLabel,
  trustedPrimaryUnit,
} from '@root/measurement'

import type { DatasetProtocol, TestTaskView } from '@root/services/mimicai'
import { translate } from '@root/locale'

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
  const execution = task.testSpecification.executionConfiguration
  return execution.turbo
    ? translate("{value0} 起并发阶梯翻倍 · 每级 {value1} 次", { value0: (execution.concurrency), value1: (execution.requestsPerStage) })
    : translate("{value0} 并发 · 共 {value1} 次", { value0: (execution.concurrency), value1: (execution.requestsPerStage) })
}

function taskFooterTimeLabel(task: TestTaskView): string | null {
  if (task.nextRunTime !== null) {
    return translate("下次运行 {value0}", { value0: (formatDateTime(task.nextRunTime)) })
  }
  const lastExecutionTime = task.lastExecution?.finishedTime ?? task.lastExecution?.startedTime ?? null
  return lastExecutionTime === null ? null : translate("最近运行 {value0}", { value0: (formatDateTime(lastExecutionTime)) })
}

function taskState(task: TestTaskView): TaskStateView {
  const run = task.lastExecution
  if (run !== null && isExecutionActive(run.status)) {
    return { label: translate("运行中"), tone: 'info' }
  }
  if (!task.enabled) {
    return { label: translate("已停用"), tone: 'warning' }
  }
  if (run === null) {
    return { label: translate("待运行"), tone: 'neutral' }
  }
  const mimicaiFailure = mimicaiMeasurementFailureLabel(run.conclusion)
  if (mimicaiFailure !== null) {
    return { label: mimicaiFailure, tone: 'danger' }
  }
  if (run.conclusion.validity === 'valid') {
    return { label: translate("已启用"), tone: 'success' }
  }
  if (run.conclusion.validity === 'degraded') {
    return { label: translate("最近测量降级"), tone: 'warning' }
  }
  return { label: translate("最近测量异常"), tone: 'danger' }
}

function taskLossUnavailableTitle(task: TestTaskView, metricLabel: string): string {
  const run = task.lastExecution
  if (run === null) return translate("任务尚未运行，暂无{value0}", { value0: (metricLabel) })
  if (isExecutionActive(run.status)) {
    return translate("最近一次运行尚未完成，暂无{value0}", { value0: (metricLabel) })
  }
  const reason = conclusionReasonText(run.conclusion)
  return reason === null
    ? translate("最近一次测量暂无{value0}", { value0: (metricLabel) })
    : translate("最近一次测量异常：{value0}", { value0: (reason) })
}

function TaskMobileItem(props: TaskMobileItemProps) {
  const { task, runningTaskId } = props
  const specification = task.testSpecification
  const endpoint = specification.gatewayEndpoint
  const state = taskState(task)
  const unit = task.lastExecution === null ? null : trustedPrimaryUnit(task.lastExecution.conclusion)
  const latency = unit?.gatewayLatency ?? null
  const duration = unit?.gatewayDuration ?? null
  const generationSpeedLoss = unit?.generationSpeedLoss ?? null
  const throughputSpeedLoss = unit?.throughputSpeedLoss ?? null
  const failureRate = task.lastExecution?.conclusion.formal.failureRate ?? null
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
              <span className="text-ui-2xs text-muted-foreground">{translate("内置")}</span>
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
          ariaLabel={translate("查看任务 {value0} 使用的协议：{value1}", { value0: (task.name), value1: (protocolLabel) })}
          protocol={endpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
        />
      </div>

      <MobileMetricList
        items={[
          {
            key: 'latency-loss',
            label: translate("延迟损失"),
            value: latency === null
              ? '—'
              : formatSignedMilliseconds(latency.estimateMilliseconds),
            tooltip: {
              title: gatewayLatencyLossLabel(endpoint.gatewayName),
              description: gatewayLatencyLossExplanation(endpoint.gatewayName),
              direction: gatewayLatencyLossDirection(),
              color: 'var(--chart-cat-1)',
            },
            mono: true,
          },
          {
            key: 'duration-loss',
            label: gatewayDurationLossLabel(),
            value: duration === null
              ? '—'
              : formatSignedMilliseconds(duration.estimateMilliseconds),
            tooltip: {
              title: gatewayDurationLossLabel(endpoint.gatewayName),
              description: gatewayDurationLossExplanation(endpoint.gatewayName),
              direction: gatewayDurationLossDirection(),
              color: 'var(--chart-cat-5)',
            },
            mono: true,
          },
          {
            key: 'generation-speed-loss',
            label: generationSpeedLossLabel(),
            value: formatSignedRatio(generationSpeedLoss?.estimate),
            tooltip: {
              title: generationSpeedLossLabel(),
              description: generationSpeedLossExplanation(),
              direction: generationSpeedLossDirection(),
              color: 'var(--chart-cat-1)',
            },
            mono: true,
          },
          {
            key: 'throughput-speed-loss',
            label: throughputSpeedLossLabel(),
            value: formatSignedRatio(throughputSpeedLoss?.estimate),
            tooltip: {
              title: throughputSpeedLossLabel(),
              description: throughputSpeedLossExplanation(),
              direction: throughputSpeedLossDirection(),
              color: 'var(--chart-cat-5)',
            },
            mono: true,
          },
          {
            key: 'failure-rate',
            label: translate("失败率"),
            value: formatPercent(failureRate),
            tooltip: {
              title: translate("失败率"),
              description: failureRateExplanation(),
              color: 'var(--destructive)',
            },
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {timingLabel ?? ''}
        </span>
        <TableRowActions
          menuLabel={translate("更多任务操作：{value0}", { value0: (task.name) })}
          primary={{
            icon: <PlayIcon />,
            label: runningTaskId === task.id ? translate("运行中") : translate("运行"),
            disabled: runningTaskId === task.id,
            onClick: () => props.onRun(task),
          }}
          actions={[
            {
              key: 'copy',
              icon: <CopyIcon />,
              label: translate("复制"),
              onClick: () => props.onCopy(task),
            },
            ...(task.builtIn ? [] : [
              {
                key: 'edit',
                icon: <PencilIcon />,
                label: translate("编辑"),
                onClick: () => props.onEdit(task),
              },
              {
                key: 'delete',
                icon: <Trash2Icon />,
                label: translate("删除"),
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
      header: translate("任务"),
      minWidth: 144,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[180px] items-center gap-1.5">
          <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>
          {row.builtIn ? (
            <span className="shrink-0 text-ui-2xs text-muted-foreground">{translate("内置")}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'gateway',
      header: translate("网关"),
      minWidth: 130,
      sortValue: (row) => row.testSpecification.gatewayEndpoint.gatewayName,
      cell: (row) => {
        const endpoint = row.testSpecification.gatewayEndpoint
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
      header: translate("协议"),
      minWidth: 68,
      sortValue: (row) => (
        protocolById.get(row.testSpecification.gatewayEndpoint.protocol)?.title
          ?? row.testSpecification.gatewayEndpoint.protocol
      ),
      cell: (row) => {
        const endpoint = row.testSpecification.gatewayEndpoint
        const protocol = protocolById.get(endpoint.protocol)
        const protocolLabel = protocol?.title ?? endpoint.protocol
        return (
          <ProtocolReference
            iconOnly
            ariaLabel={translate("查看任务 {value0} 使用的协议：{value1}", { value0: (row.name), value1: (protocolLabel) })}
            protocol={endpoint.protocol}
            label={protocol?.title}
            iconKey={protocol?.iconKey}
          />
        )
      },
    },
    {
      key: 'state',
      header: translate("状态"),
      minWidth: 84,
      sortValue: (row) => taskState(row).label,
      cell: (row) => {
        const state = taskState(row)
        const reason = row.lastExecution === null
          ? null
          : conclusionReasonText(row.lastExecution.conclusion)
        return (
          <div title={reason ?? undefined}>
            <StatusText tone={state.tone} size="xs">{state.label}</StatusText>
          </div>
        )
      },
    },
    {
      key: 'trigger',
      header: translate("触发"),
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
      header: translate("延迟损失"),
      align: 'right',
      minWidth: 84,
      sortValue: (row) => (
        row.lastExecution === null
          ? null
          : trustedPrimaryUnit(row.lastExecution.conclusion)?.gatewayLatency?.estimateMilliseconds ?? null
      ),
      cell: (row) => {
        const unit = row.lastExecution === null ? null : trustedPrimaryUnit(row.lastExecution.conclusion)
        const latency = unit?.gatewayLatency ?? null
        const value = latency === null
          ? '—'
          : formatSignedMilliseconds(latency.estimateMilliseconds)
        const gatewayName = row.testSpecification.gatewayEndpoint.gatewayName
        const unavailable = taskLossUnavailableTitle(row, translate("延迟损失"))
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: gatewayLatencyLossLabel(gatewayName),
              description: gatewayLatencyLossExplanation(gatewayName),
              direction: gatewayLatencyLossDirection(),
              color: 'var(--chart-cat-1)',
            }}
          />
        )
      },
    },
    {
      key: 'durationLoss',
      header: gatewayDurationLossLabel(),
      align: 'right',
      minWidth: 96,
      sortValue: (row) => (
        row.lastExecution === null
          ? null
          : trustedPrimaryUnit(row.lastExecution.conclusion)?.gatewayDuration?.estimateMilliseconds ?? null
      ),
      cell: (row) => {
        const unit = row.lastExecution === null ? null : trustedPrimaryUnit(row.lastExecution.conclusion)
        const duration = unit?.gatewayDuration ?? null
        const value = duration === null
          ? '—'
          : formatSignedMilliseconds(duration.estimateMilliseconds)
        const gatewayName = row.testSpecification.gatewayEndpoint.gatewayName
        const unavailable = taskLossUnavailableTitle(row, gatewayDurationLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: gatewayDurationLossLabel(gatewayName),
              description: gatewayDurationLossExplanation(gatewayName),
              direction: gatewayDurationLossDirection(),
              color: 'var(--chart-cat-5)',
            }}
          />
        )
      },
    },
    {
      key: 'generationSpeedLoss',
      header: generationSpeedLossLabel(),
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        row.lastExecution === null
          ? null
          : trustedPrimaryUnit(row.lastExecution.conclusion)?.generationSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = row.lastExecution === null ? null : trustedPrimaryUnit(row.lastExecution.conclusion)
        const generation = unit?.generationSpeedLoss ?? null
        const value = formatSignedRatio(generation?.estimate)
        const unavailable = taskLossUnavailableTitle(row, generationSpeedLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: generationSpeedLossLabel(),
              description: generationSpeedLossExplanation(),
              direction: generationSpeedLossDirection(),
              color: 'var(--chart-cat-1)',
            }}
          />
        )
      },
    },
    {
      key: 'throughputSpeedLoss',
      header: throughputSpeedLossLabel(),
      align: 'right',
      minWidth: 108,
      sortValue: (row) => (
        row.lastExecution === null
          ? null
          : trustedPrimaryUnit(row.lastExecution.conclusion)?.throughputSpeedLoss?.estimate ?? null
      ),
      cell: (row) => {
        const unit = row.lastExecution === null ? null : trustedPrimaryUnit(row.lastExecution.conclusion)
        const throughput = unit?.throughputSpeedLoss ?? null
        const value = formatSignedRatio(throughput?.estimate)
        const unavailable = taskLossUnavailableTitle(row, throughputSpeedLossLabel())
        return (
          <TableMetricCell
            value={value}
            title={unavailable}
            tooltip={{
              title: throughputSpeedLossLabel(),
              description: throughputSpeedLossExplanation(),
              direction: throughputSpeedLossDirection(),
              color: 'var(--chart-cat-5)',
            }}
          />
        )
      },
    },
    {
      key: 'nextRun',
      header: translate("下次运行"),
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
      header: translate("请求定义"),
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => (
        row.testSpecification.requestDatasetRevision?.datasetName ?? translate("使用协议默认请求")
      ),
      cell: (row) => {
        const specification = row.testSpecification
        const endpoint = specification.gatewayEndpoint
        const request = specification.requestConfiguration
        const measurement = specification.measurementConfiguration
        const protocol = protocolById.get(endpoint.protocol)
        const responseSourceLabel = specification.responseSource === 'generated'
          ? translate("自动生成")
          : translate("指定响应样本 · {value0}", {
              value0: (
                specification.responseSample === null
                  ? '-'
                  : `${specification.responseSample.datasetName} #${specification.responseSample.sequence}`
              ),
            })
        return (
          <RequestDefinitionReference
            ariaLabel={translate("查看任务 {value0} 的完整请求定义", { value0: (row.name) })}
            gatewayName={endpoint.gatewayName}
            gatewayId={endpoint.gatewayId}
            protocol={endpoint.protocol}
            protocolTitle={protocol?.title}
            model={request.model}
            streaming
            path={specification.resolvedPath}
            prompt={request.prompt}
            requestDatasetRevisionName={specification.requestDatasetRevision?.datasetName ?? null}
            responseSourceLabel={responseSourceLabel}
            timingPresetName={measurement.timingPresetName}
            loadLabel={taskLoadLabel(row)}
            startupComparisonGroupCount={measurement.startupComparisonGroupCount}
          />
        )
      },
    },
    {
      key: 'load',
      header: translate("负载与探测"),
      minWidth: 190,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.executionConfiguration.concurrency,
      cell: (row) => {
        const measurement = row.testSpecification.measurementConfiguration
        return (
          <div className="flex min-w-0 max-w-[240px] flex-col gap-0.5 text-ui-xs">
            <span className="truncate">{taskLoadLabel(row)}</span>
            <span className="truncate text-ui-2xs text-muted-foreground">
              {' '}{translate("每批双探测 · 启动预检")}{' '}{measurement.startupComparisonGroupCount} {' '}{translate("组")}{' '}</span>
          </div>
        )
      },
    },
    {
      key: 'id',
      header: translate("任务 ID"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'gatewayId',
      header: translate("网关标识"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.gatewayEndpoint.gatewayId,
      cell: (row) => <IdCell value={row.testSpecification.gatewayEndpoint.gatewayId} />,
    },
    {
      key: 'model',
      header: translate("模型"),
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.requestConfiguration.model,
      cell: (row) => {
        const model = row.testSpecification.requestConfiguration.model
        return (
          <span className="block max-w-[200px] truncate font-mono text-ui-xs" title={model}>
            {model}
          </span>
        )
      },
    },
    {
      key: 'path',
      header: translate("请求路径"),
      minWidth: 200,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.resolvedPath,
      cell: (row) => {
        const path = row.testSpecification.resolvedPath
        return (
          <span className="block max-w-[240px] truncate font-mono text-ui-xs" title={path}>
            {path}
          </span>
        )
      },
    },
    {
      key: 'timeout',
      header: translate("超时"),
      align: 'right',
      minWidth: 84,
      defaultHidden: true,
      sortValue: (row) => row.testSpecification.executionConfiguration.timeoutMilliseconds,
      cell: (row) => (
        <span className="font-mono">
          {formatDuration(row.testSpecification.executionConfiguration.timeoutMilliseconds)}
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
      header: translate("操作"),
      align: 'right',
      minWidth: 88,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={translate("更多任务操作：{value0}", { value0: (row.name) })}
          primary={{
            icon: <PlayIcon />,
            label: runningTaskId === row.id ? translate("运行中") : translate("运行"),
            disabled: runningTaskId === row.id,
            onClick: () => onRun(row),
          }}
          actions={[
            {
              key: 'copy',
              icon: <CopyIcon />,
              label: translate("复制"),
              onClick: () => onCopy(row),
            },
            ...(row.builtIn
              ? []
              : [
                  {
                    key: 'edit',
                    icon: <PencilIcon />,
                    label: translate("编辑"),
                    onClick: () => onEdit(row),
                  },
                  {
                    key: 'delete',
                    icon: <Trash2Icon />,
                    label: translate("删除"),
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
      storageKey="test-tasks-v10"
      filterMode="external"
      columns={columns}
      rows={tasks}
      rowKey={(row) => row.id}
      mobile={{
        label: translate("测试任务列表"),
        renderItem: (task) => {
          const protocol = protocolById.get(
            task.testSpecification.gatewayEndpoint.protocol,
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
        <FilteredEmpty entity={translate("测试任务")} onClearFilters={onClearFilters} />
      ) : (
        <EmptyView
          icon={<ListChecksIcon />}
          title={translate("还没有测试任务")}
          description={translate("添加任务后，按设定延迟和速度发起测试。")}
          action={{ label: translate("新建任务"), onClick: onCreate }}
        />
      )}
    />
  )
}
