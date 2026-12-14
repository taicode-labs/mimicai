import { GaugeIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { Empty } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate, formatMs, formatNumber, formatPercent } from '@root/format'

import type { TimingProfile } from '@root/services/mimicai'

interface ProfileTableProps {
  readonly profiles: readonly TimingProfile[]
  readonly totalCount: number
  readonly loading: boolean
  readonly onEdit: (profile: TimingProfile) => void
  readonly onDelete: (profile: TimingProfile) => void
  readonly onCreate: () => void
}

export function ProfileTable(props: ProfileTableProps) {
  const { profiles, totalCount, loading, onEdit, onDelete, onCreate } = props

  const columns: readonly DataTableColumn<TimingProfile>[] = [
    {
      key: 'name',
      header: '名称',
      minWidth: 110,
      sortValue: (row) => row.name,
      cell: (row) => <Badge variant="info">{row.name}</Badge>,
    },
    {
      key: 'description',
      header: '描述',
      minWidth: 180,
      cell: (row) => (
        <span className="block max-w-[260px] truncate text-ui-sm text-muted-foreground" title={row.description ?? undefined}>
          {row.description ?? '—'}
        </span>
      ),
    },
    {
      key: 'ttft',
      header: 'TTFT',
      align: 'right',
      minWidth: 80,
      sortValue: (row) => row.ttftMs,
      cell: (row) => <span className="font-mono">{formatMs(row.ttftMs)}</span>,
    },
    {
      key: 'tps',
      header: 'TPS',
      align: 'right',
      minWidth: 72,
      sortValue: (row) => row.tps,
      cell: (row) => <span className="font-mono">{formatNumber(row.tps)}</span>,
    },
    {
      key: 'jitter',
      header: '抖动',
      align: 'right',
      minWidth: 128,
      sortValue: (row) => row.ttftJitter + row.tpsJitter,
      cell: (row) => (
        <span className="font-mono">
          {formatPercent(row.ttftJitter)} / {formatPercent(row.tpsJitter)}
        </span>
      ),
    },
    {
      key: 'updated',
      header: '更新时间',
      minWidth: 132,
      sortValue: (row) => new Date(row.updatedTime).getTime(),
      cell: (row) => <span className="font-mono text-ui-xs text-muted-foreground">{formatDate(row.updatedTime)}</span>,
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
            icon={<PencilIcon />}
            label="编辑"
            onClick={() => onEdit(row)}
          />
          <ListAction
            icon={<Trash2Icon />}
            label="删除"
            tone="danger"
            onClick={() => onDelete(row)}
          />
        </ListActions>
      ),
    },
  ]

  return (
    <DataTable
      storageKey="timing-profiles"
      filterMode="external"
      columns={columns}
      rows={profiles}
      rowKey={(row) => row.id}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<GaugeIcon />}
          title="还没有时延配置"
          description="新建一组固定的 TTFT 与 TPS，便于在测试任务中重复使用。"
          action={{ label: '新建 Profile', onClick: onCreate }}
        />
      )}
    />
  )
}
