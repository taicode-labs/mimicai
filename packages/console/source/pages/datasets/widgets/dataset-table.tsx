import { ArrowRightIcon, DatabaseIcon, DownloadIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { DatasetReference, ProtocolReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'
import { formatDate } from '@taicode/common-base/datetime'
import { formatBytes } from '@taicode/common-base/format'

import type { DatasetProtocol, DatasetView } from '@root/services/mimicai'

interface DatasetTableProps {
  readonly datasets: readonly DatasetView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

function originLabel(origin: DatasetView['origin']): string {
  if (origin === 'official') return '官方'
  if (origin === 'upload') return '上传'
  return '内置'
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
  const currentVersion = dataset.installed
    ? dataset.installedVersion ?? dataset.version
    : dataset.version
  const versionLabel = dataset.installed && dataset.updateAvailable
    ? dataset.installedVersion !== null && dataset.installedVersion !== dataset.version
      ? `v${dataset.installedVersion} → v${dataset.version}`
      : `v${dataset.version} · 内容更新`
    : `v${currentVersion}`
  const actionLabel = busyDatasetId === dataset.id
    ? '处理中'
    : dataset.updateAvailable
      ? '更新'
      : dataset.installed
        ? '重新安装'
        : '安装'

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
            {dataset.title}
          </h3>
          {dataset.description === null || dataset.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {dataset.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {dataset.installed
            ? dataset.updateAvailable
              ? <StatusText tone="warning" className="text-ui-xs">可更新</StatusText>
              : <StatusText tone="success" className="text-ui-xs">已安装</StatusText>
            : <StatusText tone="neutral" className="text-ui-xs">未安装</StatusText>}
          <span className="whitespace-nowrap text-ui-2xs text-muted-foreground">
            {originLabel(dataset.origin)} · {versionLabel}
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <ProtocolReference
          protocol={dataset.protocol}
          label={dataset.protocolTitle || protocol?.title}
          fields={[
            { label: '名称', value: protocol?.title ?? dataset.protocolTitle },
            {
              label: '入口',
              value: protocol?.requestPaths.length ? protocol.requestPaths.join(', ') : '-',
              mono: true,
            },
            ...(protocol?.description ? [{ label: '说明', value: protocol.description }] : []),
          ]}
        />
        <DatasetReference
          name={dataset.name}
          label={dataset.name}
          description={dataset.description ?? '用于 MimicAI 回放测试的请求与响应样本。'}
          fields={[
            { label: '协议', value: dataset.protocolTitle || protocol?.title || dataset.protocol },
            { label: '版本', value: `v${dataset.version}` },
            { label: '模型', value: dataset.models.length === 0 ? '—' : dataset.models.join('、') },
            {
              label: '请求 / 响应',
              value: `${formatBytes(dataset.requestBytes)} → ${formatBytes(dataset.responseBytes)}`,
              mono: true,
            },
            { label: '文件', value: dataset.file === '' ? '本地上传' : dataset.file, mono: true },
          ]}
        />
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="测试条目"
          value={(dataset.installed
            ? dataset.installedEntryCount ?? dataset.entryCount
            : dataset.entryCount) ?? '—'}
          detail={dataset.installed ? '已安装条目' : '仓库条目'}
          mono
        />
        <MobileMetric
          label="请求 → 响应"
          value={`${formatBytes(dataset.requestBytes)} → ${formatBytes(dataset.responseBytes)}`}
          detail="单条平均流量"
          mono
        />
        <MobileMetric
          label="适用模型"
          value={dataset.models.length === 0 ? '通用' : dataset.models.join('、')}
          mono={dataset.models.length > 0}
        />
        <MobileMetric
          label={dataset.installed ? '安装时间' : '本地状态'}
          value={dataset.installed ? formatDate(dataset.installedUpdatedTime) : '尚未安装'}
          mono={dataset.installed}
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {dataset.file === '' ? '本地上传' : dataset.file}
        </span>
        <ListActions>
          <ListAction
            icon={dataset.installed ? <RefreshCwIcon /> : <DownloadIcon />}
            label={actionLabel}
            disabled={busyDatasetId === dataset.id}
            onClick={() => props.onInstall(dataset)}
          />
          {dataset.installed ? (
            <ListAction
              icon={<Trash2Icon />}
              label="删除"
              tone="danger"
              disabled={busyDatasetId === dataset.id}
              onClick={() => props.onDelete(dataset)}
            />
          ) : null}
        </ListActions>
      </MobileListFooter>
    </article>
  )
}

export function DatasetTable(props: DatasetTableProps) {
  const { datasets, protocols, totalCount, loading, busyDatasetId, onInstall, onDelete } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<DatasetView>[] = [
    {
      key: 'dataset',
      header: '测试数据',
      minWidth: 270,
      sortValue: (row) => row.title,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            <DatasetReference
              name={row.name}
              label={row.title}
              description={row.description ?? '用于 MimicAI 回放测试的请求与响应样本。'}
              fields={[
                { label: '协议', value: row.protocolTitle || protocol?.title || row.protocol },
                { label: '版本', value: `v${row.version}` },
                { label: '模型', value: row.models.length === 0 ? '—' : row.models.join('、') },
                { label: '条目数', value: row.installed ? row.installedEntryCount ?? row.entryCount ?? '—' : row.entryCount ?? '—' },
                {
                  label: '请求 / 响应',
                  value: `${formatBytes(row.requestBytes)} → ${formatBytes(row.responseBytes)}`,
                  mono: true,
                },
                { label: '文件', value: row.file === '' ? '本地上传' : row.file, mono: true },
              ]}
            />
            {row.title === row.name ? null : (
              <span
                className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground"
                title={row.name}
              >
                {row.name}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 184,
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
                value: protocol?.requestPaths.length ? protocol.requestPaths.join(', ') : '-',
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
      minWidth: 70,
      sortValue: (row) => row.installed ? row.installedEntryCount ?? row.entryCount ?? 0 : row.entryCount ?? 0,
      cell: (row) => (
        <TableMetricCell
          value={(row.installed ? row.installedEntryCount ?? row.entryCount : row.entryCount) ?? '—'}
        />
      ),
    },
    {
      key: 'traffic',
      header: '请求 → 响应',
      align: 'right',
      minWidth: 138,
      sortValue: (row) => row.requestBytes + row.responseBytes,
      cell: (row) => (
        <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap font-mono text-ui-xs tabular-nums">
          <span title="请求大小">{formatBytes(row.requestBytes)}</span>
          <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span title="响应大小">{formatBytes(row.responseBytes)}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 160,
      sortValue: (row) => row.installed ? (row.updateAvailable ? '2' : '1') : '0',
      cell: (row) => {
        const currentVersion = row.installed ? row.installedVersion ?? row.version : row.version
        const versionLabel = row.installed && row.updateAvailable
          ? row.installedVersion !== null && row.installedVersion !== row.version
            ? `v${row.installedVersion} → v${row.version}`
            : `v${row.version} · 内容更新`
          : `v${currentVersion}`
        const meta = `${originLabel(row.origin)} · ${versionLabel}`
        return (
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            {row.installed
              ? row.updateAvailable
                ? <StatusText tone="warning">可更新</StatusText>
                : <StatusText tone="success">已安装</StatusText>
              : <StatusText tone="neutral">未安装</StatusText>}
            <span
              className="block max-w-full truncate text-ui-xs text-muted-foreground"
              title={meta}
            >
              {meta}
            </span>
          </div>
        )
      },
    },
    {
      key: 'updated',
      header: '安装时间',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.installedUpdatedTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.installedUpdatedTime)}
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
          {row.description ?? '—'}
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
          {row.models.length === 0 ? '—' : row.models.join(', ')}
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
        ? <span className="text-muted-foreground">—</span>
        : (
            <div className="flex max-w-[200px] flex-wrap gap-1">
              {row.tags.map((tag) => <Badge key={tag} variant="outline">{tag}</Badge>)}
            </div>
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
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <ListActions>
          <ListAction
            icon={row.installed ? <RefreshCwIcon /> : <DownloadIcon />}
            label={
              busyDatasetId === row.id
                ? '处理中'
                : row.updateAvailable
                  ? '更新'
                  : row.installed
                    ? '重新安装'
                    : '安装'
            }
            disabled={busyDatasetId === row.id}
            onClick={() => onInstall(row)}
          />
          {row.installed ? (
            <ListAction
              icon={<Trash2Icon />}
              label="删除"
              tone="danger"
              disabled={busyDatasetId === row.id}
              onClick={() => onDelete(row)}
            />
          ) : null}
        </ListActions>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="datasets"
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
      empty={(
        <Empty
          icon={<DatabaseIcon />}
          title="没有可用的测试数据"
          description="可以刷新官方仓库，或直接上传自己的 cassette JSON 文件。"
        />
      )}
    />
  )
}
