import { useEffect, useMemo, useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'

import {
  useCore,
  useNavigate,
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
import type { MonitorsListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { MonitorFormDialog, type MonitorSubmitPayload } from './widgets/monitor-form-dialog'
import { MonitorTable } from './widgets/monitor-table'

import type { MonitorView } from '@root/services/mimicai'

export function MonitorsPage(props: WebRouteComponentProps<'monitors', MonitorsListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { monitors, gateways, tasks } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const gatewayId = search.gateway
  const status = search.status
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<MonitorView | null>(null)
  const [saving, setSaving] = useState(false)
  const [samplingId, setSamplingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<MonitorView | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  function loadAll(silent = false): Promise<unknown> {
    return Promise.allSettled([
      mimicaiService.loadMonitors(silent ? { silent: true } : {}),
      mimicaiService.loadGateways(silent ? { silent: true } : {}),
      mimicaiService.loadTasks(silent ? { silent: true } : {}),
    ])
  }

  useEffect(() => {
    void loadAll()
    // 首次进入页面加载完整的监控与配置引用。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return monitors.monitors.filter((monitor) => {
      const specification = monitor.experimentSpecification
      const endpoint = specification.gatewayEndpoint
      if (gatewayId !== undefined && endpoint.gatewayId !== gatewayId) return false
      if (status === 'enabled' && !monitor.enabled) return false
      if (status === 'disabled' && monitor.enabled) return false
      if (needle === '') return true
      const protocolTitle = tasks.protocols.find((protocol) => protocol.id === endpoint.protocol)?.title ?? ''
      return [
        monitor.name,
        monitor.description ?? '',
        endpoint.gatewayName,
        endpoint.protocol,
        protocolTitle,
        specification.resolvedPath,
        specification.requestConfiguration.model,
        specification.datasetRevision?.datasetName ?? '',
        specification.measurementConfiguration.timingPresetName ?? '',
        monitor.lastErrorCode ?? '',
      ].some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [gatewayId, keyword, monitors.monitors, status, tasks.protocols])

  const filtering = keyword.trim() !== '' || gatewayId !== undefined || status !== undefined
  const error = monitors.error ?? gateways.error ?? tasks.error
  const clearFilters = () => {
    updateSearch({
      gateway: undefined,
      status: undefined,
      keyword: '',
    }, { replace: true })
  }

  function openCreate() {
    setEditing(null)
    setFormOpen(true)
  }

  function openEdit(monitor: MonitorView) {
    setEditing(monitor)
    setFormOpen(true)
  }

  async function save(payload: MonitorSubmitPayload) {
    setSaving(true)
    try {
      if (editing === null) {
        await mimicaiService.createMonitor(payload.create)
        toaster.success('实时监控已创建')
      } else {
        await mimicaiService.updateMonitor(editing.id, payload.update)
        toaster.success('实时监控已更新')
      }
      setFormOpen(false)
      setEditing(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function sampleNow(monitor: MonitorView) {
    setSamplingId(monitor.id)
    try {
      const started = await mimicaiService.sampleMonitor(monitor.id)
      if (started) {
        toaster.success('已开始一次采样，可在监控详情查看执行结果')
      } else {
        toaster.info('该监控已有采样正在执行，请稍后刷新')
      }
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSamplingId(null)
    }
  }

  async function toggle(monitor: MonitorView, enabled: boolean) {
    setTogglingId(monitor.id)
    try {
      await mimicaiService.updateMonitor(monitor.id, { enabled })
      toaster.success(enabled ? '实时监控已启用' : '实时监控已停用')
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setTogglingId(null)
    }
  }

  async function remove() {
    if (deleting === null) return
    setDeleteLoading(true)
    try {
      await mimicaiService.deleteMonitor(deleting.id)
      toaster.success('实时监控已删除')
      setDeleting(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setDeleteLoading(false)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'gateway',
      label: '目标网关',
      value: gatewayId,
      options: gateways.gateways.map((gateway) => ({
        value: gateway.id,
        label: gateway.name,
      })),
      onChange: (value) => {
        updateSearch({ gateway: value as string | undefined }, { replace: true })
      },
      allLabel: '全部网关',
      defaultActive: true,
      editorWidth: 220,
    }),
    createSelectFilterField({
      key: 'status',
      label: '运行状态',
      value: status,
      options: [
        { value: 'enabled', label: '已启用' },
        { value: 'disabled', label: '已停用' },
      ],
      onChange: (value) => {
        updateSearch({ status: value as MonitorsListSearch['status'] }, { replace: true })
      },
      allLabel: '全部状态',
      defaultActive: true,
      editorWidth: 180,
    }),
    createTextFilterField({
      key: 'keyword',
      label: '关键词',
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: '搜索监控、网关、协议或错误码',
      defaultActive: true,
      editorWidth: 300,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title="实时监控"
      description="系统的持续观测入口：按固定间隔采样，重点跟踪延迟损失、速度损失与目标网关可用性。"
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
              清除筛选
            </Button>
          ) : undefined}
        />
      )}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <RefreshButton
            label="刷新"
            loading={monitors.loading}
            onClick={() => { void loadAll(true) }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<PlusIcon />}
            label="新建监控"
            onClick={openCreate}
          />
        </div>
      )}
    >
      {error === null ? null : (
        <ErrorDetails
          error={error}
          title="实时监控数据加载失败"
          action={(
            <Button variant="outline" size="sm" onClick={() => { void loadAll() }}>
              重试
            </Button>
          )}
        />
      )}

      <MonitorTable
        monitors={filtered}
        protocols={tasks.protocols}
        totalCount={monitors.monitors.length}
        loading={monitors.loading}
        filtering={filtering}
        onClearFilters={clearFilters}
        samplingId={samplingId}
        togglingId={togglingId}
        onView={(monitor) => navigate({
          to: '/monitors/:monitorId',
          params: { monitorId: monitor.id },
        })}
        onSample={(monitor) => { void sampleNow(monitor) }}
        onToggle={(monitor, enabled) => { void toggle(monitor, enabled) }}
        onEdit={openEdit}
        onDelete={setDeleting}
        onCreate={openCreate}
      />

      <MonitorFormDialog
        open={formOpen}
        monitor={editing}
        gateways={gateways.gateways}
        datasetRevisions={tasks.datasetRevisions}
        timingPresets={tasks.timingPresets}
        protocols={tasks.protocols}
        saving={saving}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        onSubmit={save}
        onManageGateways={() => {
          setFormOpen(false)
          setEditing(null)
          navigate({ to: '/gateways' })
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title="删除实时监控"
        description={`确认删除「${deleting?.name ?? ''}」？`}
        confirmText="删除"
        variant="destructive"
        loading={deleteLoading}
        impact={<span>该监控已采集的历史样本会一并删除，且不再继续采样。</span>}
        onConfirm={remove}
      />
    </ManageContent>
  )
}
