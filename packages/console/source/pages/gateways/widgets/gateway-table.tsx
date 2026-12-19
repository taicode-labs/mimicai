import { NetworkIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetricList,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  GatewayProtocolsReference,
  GatewayReference,
} from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatRelativeTime } from '@taicode/common-base/datetime'

import { formatOptionalDate } from '@root/format'

import type { DatasetProtocol, GatewayView } from '@root/services/mimicai'

interface GatewayTableProps {
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly onEdit: (gateway: GatewayView) => void
  readonly onDelete: (gateway: GatewayView) => void
  readonly onCreate: () => void
}

interface GatewayMobileItemProps {
  readonly gateway: GatewayView
  readonly protocols: readonly DatasetProtocol[]
  readonly onEdit: (gateway: GatewayView) => void
  readonly onDelete: (gateway: GatewayView) => void
}

function gatewayReadiness(gateway: GatewayView): string {
  if (gateway.mimicaiBaseUrl === null && gateway.defaultModel === null) {
    return '等待配置 MimicAI 上游与默认模型'
  }
  if (gateway.mimicaiBaseUrl === null) return '等待配置 MimicAI 上游'
  if (gateway.defaultModel === null) return '等待配置默认模型'
  return '接入配置完整'
}

function GatewayMobileItem(props: GatewayMobileItemProps) {
  const { gateway } = props

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <GatewayReference
              name={gateway.name}
              description={gateway.description?.trim() || '未填写网关说明'}
              fields={[
                { label: '网关标识', value: gateway.id, mono: true },
                { label: '更新时间', value: formatOptionalDate(gateway.updatedTime) },
              ]}
            />
            {gateway.builtIn ? (
              <span className="text-ui-2xs text-muted-foreground">系统内置</span>
            ) : null}
          </div>
          {gateway.description === null || gateway.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {gateway.description}
            </p>
          )}
        </div>
        <StatusText
          tone={gateway.apiKeySet ? 'success' : 'neutral'}
          className="shrink-0 text-ui-xs"
        >
          API Key {gateway.apiKeySet ? '已配置' : '未配置'}
        </StatusText>
      </div>

      <div className="flex min-w-0">
        <GatewayProtocolsReference protocols={props.protocols} endpoints={gateway.endpoints} />
      </div>

      <MobileMetricList
        items={[
          {
            key: 'mimicai-upstream',
            label: 'MimicAI 上游',
            value: gateway.mimicaiBaseUrl ?? '未配置',
            mono: gateway.mimicaiBaseUrl !== null,
          },
          {
            key: 'default-model',
            label: '默认模型',
            value: gateway.defaultModel ?? '未配置',
            detail: gatewayReadiness(gateway),
            mono: gateway.defaultModel !== null,
          },
          {
            key: 'last-used',
            label: '最近使用',
            value: gateway.lastUsedTime === null
              ? '从未使用'
              : formatRelativeTime(gateway.lastUsedTime),
            detail: formatOptionalDate(gateway.lastUsedTime),
            mono: gateway.lastUsedTime !== null,
          },
          {
            key: 'endpoints',
            label: '协议入口',
            value: `${gateway.endpoints.length} 个`,
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          更新于 {formatOptionalDate(gateway.updatedTime)}
        </span>
        {gateway.builtIn ? (
          <span className="shrink-0 text-ui-xs text-muted-foreground">系统保护</span>
        ) : (
          <TableRowActions
            menuLabel={`更多网关操作：${gateway.name}`}
            primary={{
              icon: <PencilIcon />,
              label: '编辑',
              onClick: () => props.onEdit(gateway),
            }}
            actions={[
              {
                key: 'delete',
                icon: <Trash2Icon />,
                label: '删除',
                tone: 'danger',
                onClick: () => props.onDelete(gateway),
              },
            ]}
          />
        )}
      </MobileListFooter>
    </article>
  )
}

export function GatewayTable(props: GatewayTableProps) {
  const {
    gateways,
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    onEdit,
    onDelete,
    onCreate,
  } = props

  const columns: readonly DataTableColumn<GatewayView>[] = [
    {
      key: 'gateway',
      header: '网关',
      minWidth: 230,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[250px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <GatewayReference
              name={row.name}
              description={row.description?.trim() || '未填写网关说明'}
              fields={[
                { label: '网关标识', value: row.id, mono: true },
                { label: '更新时间', value: formatOptionalDate(row.updatedTime) },
              ]}
            />
            {row.builtIn ? (
              <span className="shrink-0 text-ui-2xs text-muted-foreground">系统内置</span>
            ) : null}
          </div>
          {row.description === null || row.description.trim() === '' ? null : (
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={row.description}
            >
              {row.description}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'endpoints',
      header: '协议入口',
      minWidth: 130,
      sortValue: (row) => row.endpoints.length,
      cell: (row) => (
        <div className="min-w-0 max-w-[150px]">
          <GatewayProtocolsReference protocols={protocols} endpoints={row.endpoints} />
        </div>
      ),
    },
    {
      key: 'access',
      header: '接入配置',
      minWidth: 240,
      sortValue: (row) => `${row.mimicaiBaseUrl ?? ''}:${row.defaultModel ?? ''}`,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[270px] flex-col gap-0.5">
          <span
            className={`block truncate font-mono text-ui-xs ${
              row.mimicaiBaseUrl === null ? 'text-muted-foreground' : 'text-foreground'
            }`}
            title={row.mimicaiBaseUrl ?? undefined}
          >
            {row.mimicaiBaseUrl ?? 'MimicAI 上游未配置'}
          </span>
          <span
            className={`block truncate text-ui-2xs ${
              row.defaultModel === null ? 'text-muted-foreground' : 'text-foreground'
            }`}
            title={row.defaultModel ?? undefined}
          >
            默认模型 {row.defaultModel ?? '未配置'}
          </span>
        </div>
      ),
    },
    {
      key: 'apiKey',
      header: 'API Key',
      minWidth: 96,
      sortValue: (row) => row.apiKeySet ? '1' : '0',
      cell: (row) => (
        <StatusText tone={row.apiKeySet ? 'success' : 'neutral'}>
          {row.apiKeySet ? '已配置' : '未配置'}
        </StatusText>
      ),
    },
    {
      key: 'lastUsed',
      header: '最近使用',
      minWidth: 136,
      sortValue: (row) => row.lastUsedTime ?? '',
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap">
          <span className="text-ui-xs text-foreground">
            {row.lastUsedTime === null ? '从未使用' : formatRelativeTime(row.lastUsedTime)}
          </span>
          <span className="font-mono text-ui-2xs text-muted-foreground">
            {formatOptionalDate(row.lastUsedTime)}
          </span>
        </div>
      ),
    },
    {
      key: 'resources',
      header: '关联资源',
      minWidth: 108,
      defaultHidden: true,
      sortValue: (row) => row.taskCount * 10_000 + row.monitorCount,
      cell: (row) => (
        <span className="whitespace-nowrap text-ui-xs text-muted-foreground">
          <span className="font-mono tabular-nums text-foreground">{row.taskCount}</span> 任务
          {' · '}
          <span className="font-mono tabular-nums text-foreground">{row.monitorCount}</span> 监控
        </span>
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
          {formatOptionalDate(row.updatedTime)}
        </span>
      ),
    },
    {
      key: 'id',
      header: '网关 ID',
      minWidth: 170,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      minWidth: 80,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => row.builtIn ? (
        <span className="text-ui-xs text-muted-foreground">系统保护</span>
      ) : (
        <TableRowActions
          menuLabel={`更多网关操作：${row.name}`}
          primary={{
            icon: <PencilIcon />,
            label: '编辑',
            onClick: () => onEdit(row),
          }}
          actions={[
            {
              key: 'delete',
              icon: <Trash2Icon />,
              label: '删除',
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
      storageKey="gateways-v4"
      filterMode="external"
      columns={columns}
      rows={gateways}
      rowKey={(row) => row.id}
      mobile={{
        label: '目标网关列表',
        renderItem: (gateway) => (
          <GatewayMobileItem
            gateway={gateway}
            protocols={protocols}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity="目标网关" onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<NetworkIcon />}
          title="还没有目标网关"
          description="先添加被测网关及其协议入口，创建测试任务时即可直接选择。"
          action={{ label: '新建网关', onClick: onCreate }}
        />
      )}
    />
  )
}
