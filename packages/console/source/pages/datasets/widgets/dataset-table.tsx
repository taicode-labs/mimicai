import { DatabaseIcon, DownloadIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate } from '@root/format'

import type { DatasetView } from '@root/services/mimicai'

interface DatasetTableProps {
  readonly datasets: readonly DatasetView[]
  readonly totalCount: number
  readonly loading: boolean
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

export function DatasetTable(props: DatasetTableProps) {
  const { datasets, totalCount, loading, busyDatasetId, onInstall, onDelete } = props

  const columns: readonly DataTableColumn<DatasetView>[] = [
    {
      key: 'dataset',
      header: '数据集',
      minWidth: 260,
      sortValue: (row) => row.title,
      cell: (row) => (
        <div className="min-w-0 max-w-[260px]">
          <div className="truncate font-medium">{row.title}</div>
          <div className="truncate font-mono text-ui-xs text-muted-foreground">{row.name}</div>
          {row.description === null ? null : (
            <div className="mt-0.5 line-clamp-2 text-ui-xs text-muted-foreground">{row.description}</div>
          )}
        </div>
      ),
    },
    {
      key: 'source',
      header: '来源',
      minWidth: 112,
      sortValue: (row) => row.origin,
      cell: (row) => (
        <div className="flex items-center gap-2 whitespace-nowrap">
          <Badge variant={row.origin === 'official' ? 'info' : 'secondary'}>
            {row.origin === 'official' ? '官方' : '内置'}
          </Badge>
          {row.installed
            ? <StatusText tone="success">已安装</StatusText>
            : <span className="text-ui-xs text-muted-foreground">未安装</span>}
        </div>
      ),
    },
    {
      key: 'entries',
      header: '条目',
      align: 'right',
      minWidth: 76,
      sortValue: (row) => row.installed ? row.installedEntryCount ?? row.entryCount : row.entryCount,
      cell: (row) => (
        <div className="font-mono text-ui-xs">
          <div>{row.installed ? (row.installedEntryCount ?? '-') : (row.entryCount ?? '-')}</div>
          <div className="text-muted-foreground">
            {row.installed && row.entryCount !== null ? `清单 ${row.entryCount}` : '条'}
          </div>
        </div>
      ),
    },
    {
      key: 'file',
      header: '文件',
      minWidth: 160,
      sortValue: (row) => row.file,
      cell: (row) => (
        <div className="min-w-0 max-w-[160px]">
          <div className="truncate font-mono text-ui-xs" title={row.file}>{row.file}</div>
          {row.models.length === 0 ? null : (
            <div className="truncate text-ui-xs text-muted-foreground" title={row.models.join(', ')}>
              {row.models.join(', ')}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'tags',
      header: '标签',
      minWidth: 128,
      cell: (row) => row.tags.length === 0
        ? <span className="text-muted-foreground">—</span>
        : (
            <div className="flex max-w-[144px] flex-wrap gap-1">
              {row.tags.map((tag) => <Badge key={tag} variant="outline">{tag}</Badge>)}
            </div>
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
            label={busyDatasetId === row.id ? '处理中' : row.installed ? '更新' : '安装'}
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
