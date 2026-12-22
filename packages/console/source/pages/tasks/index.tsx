import { useEffect, useMemo, useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'

import {
  useCore,
  useServiceState,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  FilterBar,
  createSelectFilterField,
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { ConfirmDialog } from '@taicode/common-web/features/confirm-dialog'
import { getErrorMessage } from '@taicode/common-base/error'
import { Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import type { TasksListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { TaskFormDialog, type TaskSubmitPayload } from './widgets/task-form-dialog'
import { TaskTable } from './widgets/task-table'

import type { TestTaskView } from '@root/services/mimicai'
import { translate, useLocaleNavigate } from '@root/locale'

type TaskModeFilter = NonNullable<TasksListSearch['mode']>

export function TasksPage(props: WebRouteComponentProps<'tasks', TasksListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const navigate = useLocaleNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks, gateways } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const mode = search.mode
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TestTaskView | null>(null)
  const [template, setTemplate] = useState<TestTaskView | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<TestTaskView | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null)

  useEffect(() => {
    void Promise.all([
      mimicaiService.loadTasks(),
      mimicaiService.loadGateways(),
    ]).catch(() => {})
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return tasks.tasks.filter((task) => {
      if (mode !== undefined && task.mode !== mode) return false
      if (needle === '') return true
      const specification = task.testSpecification
      const endpoint = specification.gatewayEndpoint
      const protocolTitle = tasks.protocols.find((protocol) => protocol.id === endpoint.protocol)?.title ?? ''
      return [
        task.name,
        task.description ?? '',
        endpoint.gatewayName,
        specification.resolvedPath,
        endpoint.protocol,
        protocolTitle,
        specification.requestConfiguration.model,
        specification.requestDatasetRevision?.datasetName ?? '',
        specification.responseSample?.datasetName ?? '',
        specification.responseSource === 'generated' ? translate("自动生成响应") : translate("指定响应样本"),
        specification.measurementConfiguration.timingPresetName ?? '',
      ].some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [keyword, mode, tasks.protocols, tasks.tasks])

  const filtering = keyword.trim() !== '' || mode !== undefined
  const clearFilters = () => {
    updateSearch({ mode: undefined, keyword: '' }, { replace: true })
  }

  function openCreate() {
    setEditing(null)
    setTemplate(null)
    setFormOpen(true)
  }

  function openEdit(task: TestTaskView) {
    setEditing(task)
    setTemplate(null)
    setFormOpen(true)
  }

  function openCopy(task: TestTaskView) {
    setEditing(null)
    setTemplate(task)
    setFormOpen(true)
  }

  async function save(payload: TaskSubmitPayload) {
    setSaving(true)
    try {
      if (editing === null) {
        await mimicaiService.createTask(payload.create)
        toaster.success(translate("测试任务已创建"))
      } else {
        await mimicaiService.updateTask(editing.id, payload.update)
        toaster.success(translate("测试任务已更新"))
      }
      setFormOpen(false)
      setEditing(null)
      setTemplate(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function executeTask(task: TestTaskView) {
    setRunningTaskId(task.id)
    try {
      const result = await mimicaiService.executeTask(task.id)
      toaster.success(translate("任务已开始运行，正在打开测试报告"))
      navigate({
        to: '/reports/:executionId',
        params: { executionId: result.executionId },
      })
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setRunningTaskId(null)
    }
  }

  async function removeTask() {
    if (deleting === null) return
    setDeleteLoading(true)
    try {
      await mimicaiService.deleteTask(deleting.id)
      toaster.success(translate("测试任务已删除"))
      setDeleting(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setDeleteLoading(false)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'mode',
      label: translate("触发方式"),
      value: mode,
      options: [
        { value: 'manual', label: translate("手动") },
        { value: 'once', label: translate("单次") },
        { value: 'cron', label: translate("Cron 定时") },
      ],
      onChange: (value) => {
        updateSearch({ mode: value as TaskModeFilter | undefined }, { replace: true })
      },
      allLabel: translate("全部触发方式"),
      defaultActive: true,
      editorWidth: 220,
    }),
    createTextFilterField({
      key: 'keyword',
      label: translate("关键词"),
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: translate("搜索任务、目标网关、协议或配置"),
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title={translate("测试任务")}
      description={translate("需要单次、定时或 Turbo 压测时运行任务，优先查看延迟损失、耗时损失与速度损失。")}
      filters={(
        <FilterBar
          fields={fields}
          actions={filtering ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={clearFilters}
            >
              <XIcon />
              {' '}{translate("清除筛选")}{' '}</Button>
          ) : undefined}
        />
      )}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <RefreshButton
            label={translate("刷新")}
            loading={tasks.loading}
            onClick={() => {
              void Promise.all([
                mimicaiService.loadTasks(),
                mimicaiService.loadGateways(),
              ]).catch(() => {})
            }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<PlusIcon />}
            label={translate("新建任务")}
            onClick={openCreate}
          />
        </div>
      )}
    >
      {tasks.error === null ? null : (
        <ErrorDetails
          error={tasks.error}
          title={translate("测试任务加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadTasks().catch(() => {}) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      )}

      <TaskTable
        tasks={filtered}
        protocols={tasks.protocols}
        totalCount={tasks.tasks.length}
        loading={tasks.loading}
        filtering={filtering}
        onClearFilters={clearFilters}
        runningTaskId={runningTaskId}
        onRun={(task) => { void executeTask(task) }}
        onCopy={openCopy}
        onEdit={openEdit}
        onDelete={setDeleting}
        onCreate={openCreate}
      />

      <TaskFormDialog
        open={formOpen}
        task={editing}
        template={template}
        gateways={gateways.gateways}
        datasetRevisions={tasks.datasetRevisions}
        responseSamples={tasks.responseSamples}
        timingPresets={tasks.timingPresets}
        protocols={tasks.protocols}
        saving={saving}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) {
            setEditing(null)
            setTemplate(null)
          }
        }}
        onSubmit={save}
        onManageGateways={() => {
          setFormOpen(false)
          setEditing(null)
          setTemplate(null)
          navigate({ to: '/gateways' })
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={translate("删除测试任务")}
        description={translate("确认删除「{value0}」？", { value0: (deleting?.name ?? '') })}
        confirmText={translate("删除")}
        variant="destructive"
        loading={deleteLoading}
        impact={<span>{translate("已生成的历史测试报告会保留，但之后不能再从该任务发起运行。")}</span>}
        onConfirm={removeTask}
      />
    </ManageContent>
  )
}
