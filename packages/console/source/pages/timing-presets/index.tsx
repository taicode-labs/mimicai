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
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { ConfirmDialog } from '@taicode/common-web/features/confirm-dialog'
import { getErrorMessage } from '@taicode/common-base/error'
import { Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import type { TimingPresetsListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { TimingPresetFormDialog } from './widgets/timing-preset-form-dialog'
import { TimingPresetTable } from './widgets/timing-preset-table'

import type { TimingPreset, UpsertTimingPresetInput } from '@root/services/mimicai'
import { translate } from '@root/locale'

export function TimingPresetsPage(
  props: WebRouteComponentProps<'timing-presets', TimingPresetsListSearch>,
) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { timingPresets } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TimingPreset | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<TimingPreset | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  useEffect(() => {
    void mimicaiService.loadTimingPresets().catch(() => {})
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    if (needle === '') return timingPresets.timingPresets
    return timingPresets.timingPresets.filter((timingPreset) => (
      [timingPreset.name, timingPreset.description ?? '']
        .some((value) => value.toLocaleLowerCase().includes(needle))
    ))
  }, [keyword, timingPresets.timingPresets])
  const clearFilters = () => updateSearch({ keyword: '' }, { replace: true })

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (timingPreset: TimingPreset) => {
    setEditing(timingPreset)
    setFormOpen(true)
  }

  async function save(body: UpsertTimingPresetInput) {
    setSaving(true)
    try {
      await mimicaiService.saveTimingPreset(body)
      toaster.success(translate("时延预设已保存"))
      setFormOpen(false)
      setEditing(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (deleting === null) return
    setDeleteLoading(true)
    try {
      await mimicaiService.removeTimingPreset(deleting.name)
      toaster.success(translate("时延预设已删除"))
      setDeleting(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setDeleteLoading(false)
    }
  }

  const fields = [
    createTextFilterField({
      key: 'keyword',
      label: translate("名称或描述"),
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: translate("搜索时延预设"),
      defaultActive: true,
      editorWidth: 300,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title={translate("时延预设")}
      description={translate("保存可复用的模拟基准延迟与生成速度组合，在测试任务、实时监控和网关测试中引用。")}
      filters={(
        <FilterBar
          fields={fields}
          actions={keyword.trim() === '' ? undefined : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={clearFilters}
            >
              <XIcon />
              {' '}{translate("清除筛选")}{' '}</Button>
          )}
        />
      )}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <RefreshButton
            label={translate("刷新")}
            loading={timingPresets.loading}
            onClick={() => { void mimicaiService.loadTimingPresets().catch(() => {}) }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<PlusIcon />}
            label={translate("新建预设")}
            onClick={openCreate}
          />
        </div>
      )}
    >
      {timingPresets.error === null ? null : (
        <ErrorDetails
          error={timingPresets.error}
          title={translate("时延预设加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadTimingPresets().catch(() => {}) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      )}

      <TimingPresetTable
        timingPresets={filtered}
        totalCount={timingPresets.timingPresets.length}
        loading={timingPresets.loading}
        filtering={keyword.trim() !== ''}
        onClearFilters={clearFilters}
        onEdit={openEdit}
        onDelete={setDeleting}
        onCreate={openCreate}
      />

      <TimingPresetFormDialog
        open={formOpen}
        timingPreset={editing}
        saving={saving}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        onSubmit={save}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={translate("删除时延预设")}
        description={translate("确认删除「{value0}」？", { value0: (deleting?.name ?? '') })}
        confirmText={translate("删除")}
        variant="destructive"
        loading={deleteLoading}
        impact={<span>{translate("已保存的任务和监控保留其规格快照；后续编辑时需要重新选择时延预设。")}</span>}
        onConfirm={remove}
      />
    </ManageContent>
  )
}
