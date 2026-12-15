import { GaugeIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProfileReference } from '@root/base/reference'
import { Empty, IdCell } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { formatDate } from '@taicode/common-base/datetime'
import { formatMs, formatPercent } from '@taicode/common-base/format'

import type { TimingProfile } from '@root/services/mimicai'

interface ProfileTableProps {
  readonly profiles: readonly TimingProfile[]
  readonly totalCount: number
  readonly loading: boolean
  readonly onEdit: (profile: TimingProfile) => void
  readonly onDelete: (profile: TimingProfile) => void
  readonly onCreate: () => void
}

interface ProfileMobileItemProps {
  readonly profile: TimingProfile
  readonly onEdit: (profile: TimingProfile) => void
  readonly onDelete: (profile: TimingProfile) => void
}

function ProfileMobileItem(props: ProfileMobileItemProps) {
  const { profile } = props
  return (
    <article className="min-w-0 space-y-3">
      <div className="min-w-0">
        <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
          {profile.name}
        </h3>
        {profile.description === null || profile.description.trim() === '' ? null : (
          <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
            {profile.description}
          </p>
        )}
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="延迟"
          value={formatMs(profile.latencyMs)}
          detail={`抖动 ${formatPercent(profile.latencyJitter)}`}
          mono
        />
        <MobileMetric
          label="生成速度"
          value={profile.generationSpeed.toFixed(1)}
          detail={`协议单位 · 抖动 ${formatPercent(profile.generationSpeedJitter)}`}
          mono
        />
        <MobileMetric
          label="适用协议"
          value="由目标协议决定"
          detail="延迟与速度单位随请求协议解析"
          wide
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          更新于 {formatDate(profile.updatedTime)}
        </span>
        <ListActions>
          <ListAction
            icon={<PencilIcon />}
            label="编辑"
            onClick={() => props.onEdit(profile)}
          />
          <ListAction
            icon={<Trash2Icon />}
            label="删除"
            tone="danger"
            onClick={() => props.onDelete(profile)}
          />
        </ListActions>
      </MobileListFooter>
    </article>
  )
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
            { label: '生成速度', value: row.generationSpeed.toFixed(1) },
            { label: '实际单位', value: '由目标协议决定' },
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
        <TableMetricCell
          value={formatMs(row.latencyMs)}
          detail={`抖动 ${formatPercent(row.latencyJitter)}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 126,
      sortValue: (row) => row.generationSpeed,
      cell: (row) => (
        <TableMetricCell
          value={row.generationSpeed.toFixed(1)}
          detail={`协议单位 · 抖动 ${formatPercent(row.generationSpeedJitter)}`}
        />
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
      mobile={{
        label: '时延预设列表',
        renderItem: (profile) => (
          <ProfileMobileItem
            profile={profile}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      }}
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
