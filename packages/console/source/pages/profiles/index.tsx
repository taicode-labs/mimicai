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
import type { ProfilesListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { ProfileFormDialog } from './widgets/profile-form-dialog'
import { ProfileTable } from './widgets/profile-table'

import type { TimingProfile, UpsertTimingProfileInput } from '@root/services/mimicai'

export function ProfilesPage(props: WebRouteComponentProps<'profiles', ProfilesListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { profiles } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TimingProfile | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<TimingProfile | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  useEffect(() => {
    void mimicaiService.loadProfiles().catch(() => {})
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    if (needle === '') return profiles.profiles
    return profiles.profiles.filter((profile) => (
      [profile.name, profile.description ?? '']
        .some((value) => value.toLocaleLowerCase().includes(needle))
    ))
  }, [keyword, profiles.profiles])
  const clearFilters = () => updateSearch({ keyword: '' }, { replace: true })

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (profile: TimingProfile) => {
    setEditing(profile)
    setFormOpen(true)
  }

  async function save(body: UpsertTimingProfileInput) {
    setSaving(true)
    try {
      await mimicaiService.saveProfile(body)
      toaster.success('时延预设已保存')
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
      await mimicaiService.deleteProfile(deleting.name)
      toaster.success('时延预设已删除')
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
      label: '名称或描述',
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: '搜索时延预设',
      defaultActive: true,
      editorWidth: 300,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title="时延预设"
      description="保存可复用的模拟基准延迟与生成速度组合；回放时可用请求头指定，也可在测试任务中引用。"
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
              清除筛选
            </Button>
          )}
        />
      )}
      toolbar={(
        <div className="flex shrink-0 items-center gap-2">
          <RefreshButton
            label="刷新"
            loading={profiles.loading}
            onClick={() => { void mimicaiService.loadProfiles().catch(() => {}) }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<PlusIcon />}
            label="新建预设"
            onClick={openCreate}
          />
        </div>
      )}
    >
      {profiles.error === null ? null : (
        <ErrorDetails
          error={profiles.error}
          title="时延预设加载失败"
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadProfiles().catch(() => {}) }}>
              重试
            </Button>
          )}
        />
      )}

      <ProfileTable
        profiles={filtered}
        totalCount={profiles.profiles.length}
        loading={profiles.loading}
        filtering={keyword.trim() !== ''}
        onClearFilters={clearFilters}
        onEdit={openEdit}
        onDelete={setDeleting}
        onCreate={openCreate}
      />

      <ProfileFormDialog
        open={formOpen}
        profile={editing}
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
        title="删除时延预设"
        description={`确认删除「${deleting?.name ?? ''}」？`}
        confirmText="删除"
        variant="destructive"
        loading={deleteLoading}
        impact={<span>引用它的测试任务需要重新选择时延预设。</span>}
        onConfirm={remove}
      />
    </ManageContent>
  )
}
