import { DatabaseIcon, DownloadIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatBytes, formatDate } from '@root/format'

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

function originVariant(origin: DatasetView['origin']): 'info' | 'warning' | 'secondary' {
  if (origin === 'official') return 'info'
  if (origin === 'upload') return 'warning'
  return 'secondary'
}

export function DatasetTable(props: DatasetTableProps) {
  const { datasets, protocols, totalCount, loading, busyDatasetId, onInstall, onDelete } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  const columns: readonly DataTableColumn<DatasetView>[] = [
    {
      key: 'dataset',
      header: '数据集',
      minWidth: 210,
      sortValue: (row) => row.title,
      cell: (row) => (
        <div className="min-w-0 max-w-[240px]">
          <div className="truncate font-medium" title={row.title}>{row.title}</div>
          <div className="truncate font-mono text-ui-xs text-muted-foreground" title={row.name}>{row.name}</div>
        </div>
      ),
    },
    {
      key: 'description',
      header: '描述',
      minWidth: 220,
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
      key: 'protocol',
      header: '协议',
      minWidth: 200,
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
      key: 'version',
      header: '版本',
      minWidth: 104,
      sortValue: (row) => row.version,
      cell: (row) => (
        <div className="font-mono text-ui-xs">
          <div>v{row.version}</div>
          {row.installed && row.installedVersion !== null && row.installedVersion !== row.version ? (
            <div className="text-muted-foreground">已安装 v{row.installedVersion}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'traffic',
      header: '请求 / 响应',
      minWidth: 132,
      sortValue: (row) => row.requestBytes + row.responseBytes,
      cell: (row) => (
        <div className="font-mono text-ui-xs leading-5">
          <div>请求 {formatBytes(row.requestBytes)}</div>
          <div className="text-muted-foreground">响应 {formatBytes(row.responseBytes)}</div>
        </div>
      ),
    },
    {
      key: 'source',
      header: '来源',
      minWidth: 88,
      sortValue: (row) => row.origin,
      cell: (row) => (
        <Badge variant={originVariant(row.origin)}>{originLabel(row.origin)}</Badge>
      ),
    },
    {
      key: 'status',
      header: '状态',
      minWidth: 96,
      sortValue: (row) => row.installed ? (row.updateAvailable ? '2' : '1') : '0',
      cell: (row) => (row.installed
        ? row.updateAvailable
          ? <StatusText tone="warning">可更新</StatusText>
          : <StatusText tone="success">已安装</StatusText>
        : <StatusText tone="neutral">未安装</StatusText>),
    },
    {
      key: 'entries',
      header: '条目数',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => row.installed ? row.installedEntryCount ?? row.entryCount : row.entryCount,
      cell: (row) => (
        <span className="font-mono">
          {row.installed ? (row.installedEntryCount ?? '-') : (row.entryCount ?? '-')}
        </span>
      ),
    },
    {
      key: 'updated',
      header: '安装时间',
      minWidth: 132,
      sortValue: (row) => row.installedUpdatedTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.installedUpdatedTime)}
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
