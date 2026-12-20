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
import type { GatewaysListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { GatewayFormDialog, type GatewaySubmitPayload } from './widgets/gateway-form-dialog'
import { GatewayTable } from './widgets/gateway-table'

import type { GatewayView } from '@root/services/mimicai'
import { translate } from '@root/locale'

export function GatewaysPage(props: WebRouteComponentProps<'gateways', GatewaysListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { gateways } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<GatewayView | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<GatewayView | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  useEffect(() => {
    void mimicaiService.loadGateways().catch(() => {})
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    if (needle === '') return gateways.gateways
    const protocolTitleById = new Map(
      gateways.protocols.map((protocol) => [protocol.id, protocol.title]),
    )
    return gateways.gateways.filter((gateway) => [
      gateway.name,
      gateway.description ?? '',
      gateway.mimicaiBaseUrl ?? '',
      gateway.defaultModel ?? '',
      ...gateway.endpoints.flatMap((endpoint) => [
        endpoint.protocol,
        protocolTitleById.get(endpoint.protocol) ?? '',
        endpoint.baseUrl,
      ]),
    ].some((value) => value.toLocaleLowerCase().includes(needle)))
  }, [gateways.gateways, gateways.protocols, keyword])
  const clearFilters = () => updateSearch({ keyword: '' }, { replace: true })

  function openCreate() {
    setEditing(null)
    setFormOpen(true)
  }

  function openEdit(gateway: GatewayView) {
    if (gateway.builtIn) {
      toaster.error(translate("内置网关不可编辑"))
      return
    }
    setEditing(gateway)
    setFormOpen(true)
  }

  async function save(payload: GatewaySubmitPayload) {
    setSaving(true)
    try {
      if (editing === null) {
        await mimicaiService.createGateway(payload.create)
        toaster.success(translate("目标网关已接入"))
      } else {
        await mimicaiService.updateGateway(editing.id, payload.update)
        toaster.success(translate("目标网关接入已更新"))
      }
      setFormOpen(false)
      setEditing(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
      throw cause
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (deleting === null) return
    setDeleteLoading(true)
    try {
      await mimicaiService.deleteGateway(deleting.id)
      toaster.success(translate("目标网关已删除"))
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
      label: translate("网关或地址"),
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: translate("搜索网关名称、协议或地址"),
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title={translate("网关管理")}
      description={translate("维护被测网关、协议入口、默认模型与 API Key；创建任务时直接选择已有网关。")}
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
            loading={gateways.loading}
            onClick={() => { void mimicaiService.loadGateways().catch(() => {}) }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<PlusIcon />}
            label={translate("接入目标网关")}
            onClick={openCreate}
          />
        </div>
      )}
    >
      {gateways.error === null ? null : (
        <ErrorDetails
          error={gateways.error}
          title={translate("目标网关加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadGateways().catch(() => {}) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      )}

      <GatewayTable
        gateways={filtered}
        protocols={gateways.protocols}
        totalCount={gateways.gateways.length}
        loading={gateways.loading}
        filtering={keyword.trim() !== ''}
        onClearFilters={clearFilters}
        onEdit={openEdit}
        onDelete={setDeleting}
        onCreate={openCreate}
      />

      <GatewayFormDialog
        open={formOpen}
        gateway={editing}
        protocols={gateways.protocols}
        defaultMimicaiBaseUrl={gateways.defaultMimicaiBaseUrl}
        saving={saving}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        onSubmit={save}
        onTestConnection={(input) => mimicaiService.testGatewayConnection(input)}
        onTestMimicai={(input) => mimicaiService.testGatewayMimicai(input)}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={translate("删除目标网关")}
        description={translate("确认删除「{value0}」？", { value0: (deleting?.name ?? '') })}
        confirmText={translate("删除")}
        variant="destructive"
        loading={deleteLoading}
        impact={<span>{translate("历史测试报告会保留网关名称快照；仍有任务引用时无法删除。")}</span>}
        onConfirm={remove}
      />
    </ManageContent>
  )
}
