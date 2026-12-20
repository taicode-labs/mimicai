import { GaugeIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { TimingPresetReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell } from '@taicode/common-web/components'
import { formatDate } from '@taicode/common-base/datetime'
import { formatMs, formatPercent } from '@taicode/common-base/format'

import { neutralSpeedUnit } from '@root/measurement'

import type { TimingPreset } from '@root/services/mimicai'
import { translate } from '@root/locale'

interface TimingPresetTableProps {
  readonly timingPresets: readonly TimingPreset[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly onEdit: (timingPreset: TimingPreset) => void
  readonly onDelete: (timingPreset: TimingPreset) => void
  readonly onCreate: () => void
}

interface TimingPresetMobileItemProps {
  readonly timingPreset: TimingPreset
  readonly onEdit: (timingPreset: TimingPreset) => void
  readonly onDelete: (timingPreset: TimingPreset) => void
}

function TimingPresetMobileItem(props: TimingPresetMobileItemProps) {
  const { timingPreset } = props
  const speed = `${timingPreset.generationSpeed.toFixed(1)} ${neutralSpeedUnit()}`

  return (
    <article className="min-w-0 space-y-3">
      <div className="min-w-0">
        <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
          {timingPreset.name}
        </h3>
        {timingPreset.description === null || timingPreset.description.trim() === '' ? null : (
          <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
            {timingPreset.description}
          </p>
        )}
      </div>

      <MobileMetricList
        items={[
          {
            key: 'latency',
            label: translate("模拟基准延迟"),
            value: formatMs(timingPreset.latencyMilliseconds),
            detail: translate("抖动 {value0}", { value0: (formatPercent(timingPreset.latencyJitter)) }),
            mono: true,
          },
          {
            key: 'speed',
            label: translate("模拟基准生成速度"),
            value: speed,
            detail: translate("速度抖动 {value0}", { value0: (formatPercent(timingPreset.generationSpeedJitter)) }),
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {' '}{translate("更新于")}{' '}{formatDate(timingPreset.updatedTime)}
        </span>
        <TableRowActions
          menuLabel={translate("更多预设操作：{value0}", { value0: (timingPreset.name) })}
          primary={{
            icon: <PencilIcon />,
            label: translate("编辑"),
            onClick: () => props.onEdit(timingPreset),
          }}
          actions={[
            {
              key: 'delete',
              icon: <Trash2Icon />,
              label: translate("删除"),
              tone: 'danger',
              onClick: () => props.onDelete(timingPreset),
            },
          ]}
        />
      </MobileListFooter>
    </article>
  )
}

export function TimingPresetTable(props: TimingPresetTableProps) {
  const {
    timingPresets,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    onEdit,
    onDelete,
    onCreate,
  } = props

  const columns: readonly DataTableColumn<TimingPreset>[] = [
    {
      key: 'name',
      header: translate("时延预设"),
      minWidth: 220,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[220px] flex-col items-start gap-0.5">
          <TimingPresetReference
            name={row.name}
            description={row.description ?? translate("固定模拟基准延迟与生成速度预设")}
            fields={[
              ...(row.description ? [{ label: translate("说明"), value: row.description }] : []),
              { label: translate("模拟基准延迟"), value: formatMs(row.latencyMilliseconds) },
              { label: translate("模拟基准生成速度"), value: `${row.generationSpeed.toFixed(1)} ${neutralSpeedUnit()}`, mono: true },
              { label: translate("模拟基准延迟抖动"), value: formatPercent(row.latencyJitter) },
              { label: translate("生成速度抖动"), value: formatPercent(row.generationSpeedJitter) },
              { label: translate("更新时间"), value: formatDate(row.updatedTime) },
            ]}
          />
          {row.description === null || row.description.trim() === '' ? null : (
            <span
              className="block max-w-full truncate text-ui-xs text-muted-foreground"
              title={row.description}
            >
              {row.description}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'latency',
      header: translate("模拟基准延迟"),
      align: 'right',
      minWidth: 148,
      sortValue: (row) => row.latencyMilliseconds,
      cell: (row) => (
        <TableMetricCell
          value={formatMs(row.latencyMilliseconds)}
          detail={translate("抖动 {value0}", { value0: (formatPercent(row.latencyJitter)) })}
        />
      ),
    },
    {
      key: 'speed',
      header: translate("模拟基准生成速度"),
      align: 'right',
      minWidth: 164,
      sortValue: (row) => row.generationSpeed,
      cell: (row) => (
        <TableMetricCell
          value={`${row.generationSpeed.toFixed(1)} ${neutralSpeedUnit()}`}
          detail={translate("速度抖动 {value0}", { value0: (formatPercent(row.generationSpeedJitter)) })}
        />
      ),
    },
    {
      key: 'updated',
      header: translate("更新时间"),
      minWidth: 124,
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
      header: translate("预设 ID"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'actions',
      header: translate("操作"),
      align: 'right',
      minWidth: 88,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={translate("更多预设操作：{value0}", { value0: (row.name) })}
          primary={{
            icon: <PencilIcon />,
            label: translate("编辑"),
            onClick: () => onEdit(row),
          }}
          actions={[
            {
              key: 'delete',
              icon: <Trash2Icon />,
              label: translate("删除"),
              tone: 'danger',
              onClick: () => onDelete(row),
            },
          ]}
        />
      ),
    },
  ]

  return (
    <DataTable
      storageKey="timing-presets-v1"
      filterMode="external"
      columns={columns}
      rows={timingPresets}
      rowKey={(row) => row.id}
      mobile={{
        label: translate("时延预设列表"),
        renderItem: (timingPreset) => (
          <TimingPresetMobileItem
            timingPreset={timingPreset}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity={translate("时延预设")} onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<GaugeIcon />}
          title={translate("还没有时延预设")}
          description={translate("新建一组固定的模拟基准延迟与生成速度，便于在测试任务中重复使用。")}
          action={{ label: translate("新建时延预设"), onClick: onCreate }}
        />
      )}
    />
  )
}
