import { useEffect, useMemo, useState } from 'react'
import { RefreshCwIcon, UploadIcon, XIcon } from 'lucide-react'

import {
  useCore,
  useServiceState,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  FilterBar,
  createSelectFilterField,
  createSwitchFilterField,
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { ConfirmDialog } from '@taicode/common-web/features/confirm-dialog'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import { getErrorMessage } from '@taicode/common-base/error'

import { ManageContent } from '@root/base/layout/manage/layout'
import type { DatasetsListSearch } from '@root/base/route-search'
import { useServices } from '@root/services/core'

import { DatasetTable } from './widgets/dataset-table'
import { DatasetUploadDialog } from './widgets/dataset-upload-dialog'

import type { DatasetView, UploadDatasetInput } from '@root/services/mimicai'
import { translate } from '@root/locale'

const EMPTY_DATASETS = [] as const
const EMPTY_PROTOCOLS = [] as const

type SourceFilter = NonNullable<DatasetsListSearch['source']>

export function DatasetsPage(props: WebRouteComponentProps<'datasets', DatasetsListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { datasets } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const source = search.source
  const protocol = search.protocol
  const installedOnly = search.installed
  const [refreshing, setRefreshing] = useState(false)
  const [busyDatasetId, setBusyDatasetId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<DatasetView | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    void mimicaiService.loadDatasets().catch(() => {})
  }, [mimicaiService])

  const data = datasets.data
  const rows = data?.list ?? EMPTY_DATASETS

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return rows.filter((dataset) => {
      if (source !== undefined && dataset.source !== source) return false
      if (protocol !== undefined && dataset.protocol !== protocol) return false
      if (installedOnly && !dataset.installed) return false
      if (needle === '') return true
      return [
        dataset.title,
        dataset.name,
        dataset.description ?? '',
        dataset.file,
        dataset.protocol,
        dataset.protocolTitle,
        dataset.version,
        dataset.installedVersion ?? '',
        ...dataset.tags,
        ...dataset.models,
      ].some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [installedOnly, keyword, protocol, rows, source])

  const filtering = keyword.trim() !== '' || source !== undefined || protocol !== undefined || installedOnly
  const clearFilters = () => {
    updateSearch({
      source: undefined,
      protocol: undefined,
      keyword: '',
      installed: false,
    }, { replace: true })
  }

  async function refreshOfficial() {
    setRefreshing(true)
    try {
      const result = await mimicaiService.refreshOfficialDatasets()
      if (!result.officialConfigured) {
        toaster.info(translate("官方数据集仓库未配置，当前继续使用仓库内置数据"))
      } else if (result.error !== null) {
        toaster.error(translate("官方仓库刷新失败：{value0}", { value0: (result.error) }))
      } else {
        toaster.success(translate("已刷新官方仓库，共 {value0} 个数据集", { value0: (result.count) }))
      }
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setRefreshing(false)
    }
  }

  async function install(dataset: DatasetView) {
    setBusyDatasetId(dataset.id)
    try {
      await mimicaiService.installDataset(dataset.id, dataset.installed)
      toaster.success(
        dataset.updateAvailable
          ? translate("测试数据已更新")
          : dataset.installed
            ? translate("测试数据已重新安装")
            : translate("测试数据已安装"),
      )
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setBusyDatasetId(null)
    }
  }

  async function remove() {
    if (deleting === null) return
    setDeleteLoading(true)
    try {
      await mimicaiService.deleteInstalledDataset(deleting.name)
      toaster.success(translate("已删除已安装的测试数据"))
      setDeleting(null)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setDeleteLoading(false)
    }
  }

  async function upload(body: UploadDatasetInput) {
    setUploading(true)
    try {
      await mimicaiService.uploadDataset(body)
      toaster.success(translate("测试数据已上传并安装"))
      setUploadOpen(false)
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setUploading(false)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'source',
      label: translate("数据来源"),
      value: source,
      options: [
        { value: 'builtin', label: translate("内置") },
        { value: 'official', label: translate("官方") },
        { value: 'upload', label: translate("上传") },
      ],
      onChange: (value) => {
        updateSearch({ source: value as SourceFilter | undefined }, { replace: true })
      },
      allLabel: translate("全部来源"),
      defaultActive: true,
      editorWidth: 220,
    }),
    createSelectFilterField({
      key: 'protocol',
      label: translate("协议"),
      value: protocol,
      options: (data?.protocols ?? []).map((item) => ({
        value: item.id,
        label: item.title,
      })),
      onChange: (value) => {
        updateSearch({ protocol: value as string | undefined }, { replace: true })
      },
      allLabel: translate("全部协议"),
      defaultActive: true,
      editorWidth: 240,
    }),
    createTextFilterField({
      key: 'keyword',
      label: translate("关键词"),
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: translate("搜索名称、协议、版本、文件或模型"),
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
    createSwitchFilterField({
      key: 'installed',
      label: translate("安装状态"),
      checked: installedOnly,
      onChange: (checked) => {
        updateSearch({ installed: checked }, { replace: true })
      },
      summaryOn: translate("仅已安装"),
      switchLabel: translate("仅显示已安装的数据"),
    }),
  ]

  const description = data?.officialConfigured === true
    ? translate("管理内置、上传与官方测试数据。官方仓库最近刷新：{value0}。", { value0: (formatDate(data.remoteFetchedTime)) })
    : translate("管理内置、上传与官方测试数据。官方仓库未配置，当前使用仓库内置数据。")

  return (
    <ManageContent
      title={translate("测试数据")}
      description={description}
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
          <ResponsiveActionButton
            type="button"
            variant="outline"
            icon={<RefreshCwIcon className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />}
            label={translate("刷新官方")}
            disabled={refreshing}
            onClick={() => { void refreshOfficial() }}
          />
          <ResponsiveActionButton
            type="button"
            icon={<UploadIcon />}
            label={translate("上传数据")}
            onClick={() => setUploadOpen(true)}
          />
        </div>
      )}
    >
      {data !== null && !data.officialConfigured ? (
        <Alert variant="muted">
          <AlertTitle>{translate("官方仓库未配置")}</AlertTitle>
          <AlertDescription>
            {' '}{translate("配置 MIMICAI_OFFICIAL_DATASET_URL 后即可从官方 index.json 刷新和安装数据集；仓库内置与手动上传仍可正常使用。")}{' '}</AlertDescription>
        </Alert>
      ) : null}

      {data?.remoteError === null || data?.remoteError === undefined ? null : (
        <Alert variant="destructive">
          <AlertTitle>{translate("官方仓库刷新失败")}</AlertTitle>
          <AlertDescription>
            {data.remoteError}{translate("。当前继续展示已缓存或内置的数据集，可以稍后重试。")}{' '}</AlertDescription>
        </Alert>
      )}

      {datasets.error === null ? null : (
        <ErrorDetails
          error={datasets.error}
          title={translate("测试数据加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadDatasets().catch(() => {}) }}>
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      )}

      <DatasetTable
        datasets={filtered}
        protocols={data?.protocols ?? EMPTY_PROTOCOLS}
        totalCount={rows.length}
        loading={datasets.loading}
        filtering={filtering}
        onClearFilters={clearFilters}
        busyDatasetId={busyDatasetId}
        onInstall={(dataset) => { void install(dataset) }}
        onDelete={setDeleting}
      />

      <DatasetUploadDialog
        open={uploadOpen}
        saving={uploading}
        onOpenChange={setUploadOpen}
        protocols={data?.protocols ?? EMPTY_PROTOCOLS}
        onSubmit={upload}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={translate("删除已安装数据集")}
        description={translate("确认删除「{value0}」的本地安装？", { value0: (deleting?.title ?? deleting?.name ?? '') })}
        confirmText={translate("删除")}
        variant="destructive"
        loading={deleteLoading}
        impact={<span>{translate("已创建的测试规格保留不可变版本快照；删除本地数据后，新建或编辑任务时不能再选择该版本。")}</span>}
        onConfirm={remove}
      />
    </ManageContent>
  )
}
