import { ArrowRightIcon, DatabaseIcon, DownloadIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { DatasetReference, ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatBytes } from '@taicode/common-base/format'

import { formatOptionalDate, MISSING_VALUE } from '@root/format'

import type { DatasetProtocol, DatasetView } from '@root/services/mimicai'

interface DatasetTableProps {
  readonly datasets: readonly DatasetView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

function originLabel(origin: DatasetView['origin']): string {
  if (origin === 'official') return '官方'
  if (origin === 'upload') return '上传'
  return '内置'
}

function datasetEntryCount(dataset: DatasetView): number | null {
  return dataset.installed
    ? dataset.installedEntryCount ?? dataset.entryCount
    : dataset.entryCount
}

function datasetVersionLabel(dataset: DatasetView): string {
  if (!dataset.installed) return `v${dataset.version}`
  if (!dataset.updateAvailable) return `v${dataset.installedVersion ?? dataset.version}`
  if (dataset.installedVersion !== null && dataset.installedVersion !== dataset.version) {
    return `v${dataset.installedVersion} → v${dataset.version}`
  }
  return `v${dataset.version} · 内容更新`
}

function datasetActionLabel(dataset: DatasetView, busy: boolean): string {
  if (busy) return '处理中'
  if (dataset.updateAvailable) return '更新'
  if (dataset.installed) return '重新安装'
  return '安装'
}

interface DatasetMobileItemProps {
  readonly dataset: DatasetView
  readonly protocols: readonly DatasetProtocol[]
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

function DatasetMobileItem(props: DatasetMobileItemProps) {
  const { dataset, protocols, busyDatasetId } = props
  const protocol = protocols.find((item) => item.id === dataset.protocol)
  const busy = busyDatasetId === dataset.id
  const entryCount = datasetEntryCount(dataset)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <DatasetReference
            name={dataset.name}
            label={dataset.title}
            description={dataset.description ?? '用于 MimicAI 回放测试的请求与响应样本。'}
            fields={[
              { label: '数据集标识', value: dataset.name, mono: true },
              { label: '协议', value: dataset.protocolTitle || protocol?.title || dataset.protocol },
              { label: '来源', value: originLabel(dataset.origin) },
              { label: '版本', value: datasetVersionLabel(dataset) },
              { label: '条目数', value: entryCount === null ? MISSING_VALUE : `${entryCount} 条`, mono: true },
              {
                label: '请求 / 响应大小',
                value: `${formatBytes(dataset.requestBytes)} → ${formatBytes(dataset.responseBytes)}`,
                mono: true,
              },
              { label: '文件', value: dataset.file === '' ? '本地上传' : dataset.file, mono: true },
            ]}
          />
          {dataset.description === null || dataset.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {dataset.description}
            </p>
          )}
        </div>
        {dataset.installed
          ? dataset.updateAvailable
            ? <StatusText tone="warning" className="shrink-0 text-ui-xs">可更新</StatusText>
            : <StatusText tone="success" className="shrink-0 text-ui-xs">已安装</StatusText>
          : <StatusText tone="neutral" className="shrink-0 text-ui-xs">未安装</StatusText>}
      </div>

      <p
        className="min-w-0 truncate text-ui-2xs text-muted-foreground"
        title={`${dataset.protocolTitle || protocol?.title || dataset.protocol} · ${dataset.name}`}
      >
        <span>{dataset.protocolTitle || protocol?.title || dataset.protocol}</span>
        <span> · </span>
        <span className="font-mono">{dataset.name}</span>
      </p>

      <MobileMetricGrid>
        <MobileMetric
          label="请求 / 响应大小"
          value={`${formatBytes(dataset.requestBytes)} → ${formatBytes(dataset.responseBytes)}`}
          detail="单条平均流量"
          mono
        />
        <MobileMetric
          label="条目"
          value={entryCount === null ? MISSING_VALUE : `${entryCount} 条`}
          detail={dataset.installed ? '本机安装条目' : '仓库条目'}
          mono
        />
        <MobileMetric
          label="来源与版本"
          value={originLabel(dataset.origin)}
          detail={datasetVersionLabel(dataset)}
        />
        <MobileMetric
          label="适用模型"
          value={dataset.models.length === 0 ? '通用' : dataset.models.join('、')}
          mono={dataset.models.length > 0}
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {dataset.installed
            ? `安装于 ${formatOptionalDate(dataset.installedUpdatedTime)}`
            : dataset.file === ''
              ? '本地上传'
              : dataset.file}
        </span>
        <TableRowActions
          menuLabel={`更多测试数据操作：${dataset.title}`}
          primary={{
            icon: dataset.installed ? <RefreshCwIcon /> : <DownloadIcon />,
            label: datasetActionLabel(dataset, busy),
            disabled: busy,
            onClick: () => props.onInstall(dataset),
          }}
          actions={dataset.installed ? [
            {
              key: 'delete',
              icon: <Trash2Icon />,
              label: '删除',
              tone: 'danger',
              disabled: busy,
              onClick: () => props.onDelete(dataset),
            },
          ] : []}
        />
      </MobileListFooter>
    </article>
  )
}

export function DatasetTable(props: DatasetTableProps) {
  const {
    datasets,
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    busyDatasetId,
    onInstall,
    onDelete,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  function installAction(row: DatasetView) {
    return {
      icon: row.installed ? <RefreshCwIcon /> : <DownloadIcon />,
      label: datasetActionLabel(row, busyDatasetId === row.id),
      disabled: busyDatasetId === row.id,
      onClick: () => onInstall(row),
    } as const
  }

  function deleteActions(row: DatasetView) {
    if (!row.installed) return []
    return [{
      key: 'delete',
      icon: <Trash2Icon />,
      label: '删除',
      tone: 'danger' as const,
      disabled: busyDatasetId === row.id,
      onClick: () => onDelete(row),
    }]
  }

  const columns: readonly DataTableColumn<DatasetView>[] = [
    {
      key: 'dataset',
      header: '测试数据',
      minWidth: 330,
      sortValue: (row) => row.title,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        const entryCount = datasetEntryCount(row)
        const protocolTitle = row.protocolTitle || protocol?.title || row.protocol
        return (
          <div className="flex min-w-0 max-w-[330px] flex-col items-start gap-0.5" title={row.title}>
            <DatasetReference
              name={row.name}
              label={row.title}
              description={row.description ?? '用于 MimicAI 回放测试的请求与响应样本。'}
              fields={[
                { label: '协议', value: row.protocolTitle || protocol?.title || row.protocol },
                { label: '来源', value: originLabel(row.origin) },
                { label: '版本', value: datasetVersionLabel(row) },
                { label: '模型', value: row.models.length === 0 ? MISSING_VALUE : row.models.join('、') },
                { label: '条目数', value: entryCount === null ? MISSING_VALUE : `${entryCount} 条`, mono: true },
                {
                  label: '请求 / 响应大小',
                  value: `${formatBytes(row.requestBytes)} → ${formatBytes(row.responseBytes)}`,
                  mono: true,
                },
                { label: '文件', value: row.file === '' ? '本地上传' : row.file, mono: true },
              ]}
            />
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={`${protocolTitle} · ${row.name}`}
            >
              <span>{protocolTitle}</span>
              <span> · </span>
              <span className="font-mono">{row.name}</span>
            </span>
          </div>
        )
      },
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 176,
      defaultHidden: true,
      sortValue: (row) => row.protocol,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <ProtocolReference
            protocol={row.protocol}
            label={row.protocolTitle || protocol?.title}
            fields={[
              { label: '名称', value: protocol?.title ?? row.protocolTitle },
              {
                label: '入口',
                value: protocol?.requestPaths.length
                  ? protocol.requestPaths.join(', ')
                  : MISSING_VALUE,
                mono: true,
              },
              ...(protocol?.description ? [{ label: '说明', value: protocol.description }] : []),
            ]}
          />
        )
      },
    },
    {
      key: 'entries',
      header: '条目',
      align: 'right',
      minWidth: 64,
      sortValue: (row) => datasetEntryCount(row) ?? 0,
      cell: (row) => (
        <TableMetricCell
          value={datasetEntryCount(row) ?? MISSING_VALUE}
        />
      ),
    },
    {
      key: 'traffic',
      header: '请求 / 响应大小',
      align: 'right',
      minWidth: 136,
      sortValue: (row) => row.requestBytes + row.responseBytes,
      cell: (row) => (
        <span
          className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap font-mono text-ui-xs tabular-nums"
          aria-label={`请求 ${formatBytes(row.requestBytes)}，响应 ${formatBytes(row.responseBytes)}`}
        >
          <span>{formatBytes(row.requestBytes)}</span>
          <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{formatBytes(row.responseBytes)}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: '安装状态',
      minWidth: 88,
      sortValue: (row) => row.installed ? (row.updateAvailable ? '2' : '1') : '0',
      cell: (row) => row.installed
        ? row.updateAvailable
          ? <StatusText tone="warning">可更新</StatusText>
          : <StatusText tone="success">已安装</StatusText>
        : <StatusText tone="neutral">未安装</StatusText>,
    },
    {
      key: 'source',
      header: '来源与版本',
      minWidth: 108,
      sortValue: (row) => `${row.origin}:${datasetVersionLabel(row)}`,
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ui-xs text-foreground">{originLabel(row.origin)}</span>
          <span
            className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground"
            title={datasetVersionLabel(row)}
          >
            {datasetVersionLabel(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'updated',
      header: '安装时间',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.installedUpdatedTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDate(row.installedUpdatedTime)}
        </span>
      ),
    },
    {
      key: 'description',
      header: '描述',
      minWidth: 220,
      defaultHidden: true,
      cell: (row) => (
        <span
          className="block max-w-[280px] truncate text-ui-sm text-muted-foreground"
          title={row.description ?? undefined}
        >
          {row.description ?? MISSING_VALUE}
        </span>
      ),
    },
    {
      key: 'id',
      header: '数据集标识',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'models',
      header: '模型',
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => row.models.join(', '),
      cell: (row) => (
        <span
          className="block max-w-[260px] truncate font-mono text-ui-xs"
          title={row.models.join(', ')}
        >
          {row.models.length === 0 ? MISSING_VALUE : row.models.join(', ')}
        </span>
      ),
    },
    {
      key: 'tags',
      header: '标签',
      minWidth: 170,
      defaultHidden: true,
      sortValue: (row) => row.tags.join(', '),
      cell: (row) => row.tags.length === 0
        ? <span className="text-muted-foreground">{MISSING_VALUE}</span>
        : (
            <span
              className="block max-w-[200px] truncate text-ui-xs"
              title={row.tags.join('、')}
            >
              {row.tags.join('、')}
            </span>
          ),
    },
    {
      key: 'file',
      header: '文件',
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.file,
      cell: (row) => (
        <span className="block max-w-[280px] truncate font-mono text-ui-xs" title={row.file}>
          {row.file === '' ? '本地上传' : row.file}
        </span>
      ),
    },
    {
      key: 'sha256',
      header: 'SHA-256',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.installedSha256 ?? row.sha256,
      cell: (row) => <IdCell value={row.installedSha256 ?? row.sha256} />,
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 110,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={`更多测试数据操作：${row.title}`}
          primary={installAction(row)}
          actions={deleteActions(row)}
        />
      ),
    },
  ]

  return (
    <DataTable
      storageKey="datasets-v3"
      filterMode="external"
      columns={columns}
      rows={datasets}
      rowKey={(row) => `${row.origin}:${row.id}`}
      mobile={{
        label: '测试数据列表',
        renderItem: (dataset) => (
          <DatasetMobileItem
            dataset={dataset}
            protocols={protocols}
            busyDatasetId={busyDatasetId}
            onInstall={onInstall}
            onDelete={onDelete}
          />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity="测试数据" onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<DatabaseIcon />}
          title="没有可用的测试数据"
          description="可以刷新官方仓库，或直接上传自己的 cassette JSON 文件。"
        />
      )}
    />
  )
}
