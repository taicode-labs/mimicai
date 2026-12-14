import { GaugeIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { ProfileReference } from '@root/base/reference'
import { Empty, IdCell } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'

import { formatDate, formatMs, formatPercent, formatSpeed } from '@root/format'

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
      header: '时延预设',
      minWidth: 190,
      sortValue: (row) => row.name,
      cell: (row) => (
        <ProfileReference
          name={row.name}
          description={row.description ?? '固定延迟与生成速度预设'}
          fields={[
            ...(row.description ? [{ label: '说明', value: row.description }] : []),
            { label: '延迟', value: formatMs(row.latencyMs) },
            { label: '生成速度', value: formatSpeed(row.generationSpeed) },
            { label: '延迟抖动', value: formatPercent(row.latencyJitter) },
            { label: '速度抖动', value: formatPercent(row.generationSpeedJitter) },
            { label: '更新时间', value: formatDate(row.updatedTime) },
          ]}
        />
      ),
    },
    {
      key: 'latency',
      header: '延迟',
      align: 'right',
      minWidth: 116,
      sortValue: (row) => row.latencyMs,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5">
          <span className="font-mono">{formatMs(row.latencyMs)}</span>
          <span className="text-ui-xs text-muted-foreground">
            抖动 {formatPercent(row.latencyJitter)}
          </span>
        </div>
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 142,
      sortValue: (row) => row.generationSpeed,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5">
          <span className="font-mono">{formatSpeed(row.generationSpeed)}</span>
          <span className="text-ui-xs text-muted-foreground">
            抖动 {formatPercent(row.generationSpeedJitter)}
          </span>
        </div>
      ),
    },
    {
      key: 'updated',
      header: '更新时间',
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => new Date(row.updatedTime).getTime(),
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.updatedTime)}
        </span>
      ),
    },
    {
      key: 'id',
      header: '预设 ID',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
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
          title="还没有时延预设"
          description="新建一组固定的延迟与速度，便于在测试任务中重复使用。"
          action={{ label: '新建时延预设', onClick: onCreate }}
        />
      )}
    />
  )
}
