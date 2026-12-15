import { NetworkIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  GatewayProtocolsReference,
  GatewayReference,
} from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { formatDate } from '@taicode/common-base/datetime'

import type { DatasetProtocol, GatewayView } from '@root/services/mimicai'

interface GatewayTableProps {
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly onEdit: (gateway: GatewayView) => void
  readonly onDelete: (gateway: GatewayView) => void
  readonly onCreate: () => void
}

interface GatewayMobileItemProps {
  readonly gateway: GatewayView
  readonly protocols: readonly DatasetProtocol[]
  readonly protocolOrder: ReadonlyMap<string, number>
  readonly onEdit: (gateway: GatewayView) => void
  readonly onDelete: (gateway: GatewayView) => void
}

function GatewayMobileItem(props: GatewayMobileItemProps) {
  const { gateway, protocols, protocolOrder } = props
  const endpoints = [...gateway.endpoints].sort((left, right) => (
    (protocolOrder.get(left.protocol) ?? Number.MAX_SAFE_INTEGER)
    - (protocolOrder.get(right.protocol) ?? Number.MAX_SAFE_INTEGER)
  ))

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 break-words text-ui-sm font-semibold text-foreground">
              {gateway.name}
            </h3>
            {gateway.builtIn ? (
              <span className="text-ui-2xs text-muted-foreground">内置</span>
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
        <GatewayProtocolsReference protocols={protocols} endpoints={endpoints} />
      </div>

      <MobileMetricGrid>
        <MobileMetric
          label="默认模型"
          value={gateway.defaultModel ?? '未配置'}
          mono={gateway.defaultModel !== null}
        />
        <MobileMetric
          label="MimicAI 上游"
          value={gateway.mimicaiBaseUrl ?? '未配置'}
          mono={gateway.mimicaiBaseUrl !== null}
        />
        <MobileMetric
          label="关联任务"
          value={`${gateway.taskCount} 个`}
          mono
        />
        <MobileMetric
          label="实时监控"
          value={`${gateway.monitorCount} 个`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          更新于 {formatDate(gateway.updatedTime)}
        </span>
        {gateway.builtIn ? (
          <span className="shrink-0 text-ui-xs text-muted-foreground">系统保护</span>
        ) : (
          <ListActions>
            <ListAction
              icon={<PencilIcon />}
              label="编辑"
              onClick={() => props.onEdit(gateway)}
            />
            <ListAction
              icon={<Trash2Icon />}
              label="删除"
              tone="danger"
              onClick={() => props.onDelete(gateway)}
            />
          </ListActions>
        )}
      </MobileListFooter>
    </article>
  )
}

export function GatewayTable(props: GatewayTableProps) {
  const { gateways, protocols, totalCount, loading, onEdit, onDelete, onCreate } = props
  const protocolOrder = new Map(protocols.map((protocol, index) => [protocol.id, index]))

  const columns: readonly DataTableColumn<GatewayView>[] = [
    {
      key: 'name',
      header: '网关',
      minWidth: 210,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[280px] items-center gap-1.5">
          <GatewayReference
            name={row.name}
            description={row.description ?? '目标网关引用'}
            fields={[
              { label: '网关标识', value: row.id, mono: true },
              {
                label: 'MimicAI 上游',
                value: row.mimicaiBaseUrl ?? '未配置',
                mono: row.mimicaiBaseUrl !== null,
              },
            ]}
          />
          {row.builtIn ? (
            <span className="shrink-0 text-ui-2xs text-muted-foreground">内置</span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'endpoints',
      header: '支持的协议',
      minWidth: 230,
      sortValue: (row) => row.endpoints.map((item) => item.protocol).join(','),
      cell: (row) => (
        <GatewayProtocolsReference
          protocols={protocols}
          endpoints={[...row.endpoints]
            .sort((left, right) => (
              (protocolOrder.get(left.protocol) ?? Number.MAX_SAFE_INTEGER)
              - (protocolOrder.get(right.protocol) ?? Number.MAX_SAFE_INTEGER)
            ))}
        />
      ),
    },
    {
      key: 'model',
      header: '默认模型',
      minWidth: 170,
      sortValue: (row) => row.defaultModel ?? '',
      cell: (row) => row.defaultModel === null ? (
        <span className="text-ui-xs text-muted-foreground">未配置</span>
      ) : (
        <span
          className="block max-w-[180px] truncate font-mono text-ui-xs text-foreground/80"
          title={row.defaultModel}
        >
          {row.defaultModel}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'API Key',
      minWidth: 108,
      sortValue: (row) => row.apiKeySet ? '1' : '0',
      cell: (row) => (
        <StatusText tone={row.apiKeySet ? 'success' : 'neutral'}>
          {row.apiKeySet ? '已配置' : '未配置'}
        </StatusText>
      ),
    },
    {
      key: 'upstream',
      header: 'MimicAI 上游',
      minWidth: 210,
      defaultHidden: true,
      sortValue: (row) => row.mimicaiBaseUrl ?? '',
      cell: (row) => (
        <span
          className="block max-w-[220px] truncate font-mono text-ui-xs text-muted-foreground"
          title={row.mimicaiBaseUrl ?? undefined}
        >
          {row.mimicaiBaseUrl ?? '未配置'}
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
          {formatDate(row.updatedTime)}
        </span>
      ),
    },
    {
      key: 'description',
      header: '描述',
      minWidth: 220,
      defaultHidden: true,
      cell: (row) => (
        <span className="block max-w-[300px] truncate text-muted-foreground" title={row.description ?? undefined}>
          {row.description ?? '—'}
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
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => row.builtIn ? (
        <span className="text-ui-xs text-muted-foreground">系统保护</span>
      ) : (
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
      storageKey="gateways"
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
            protocolOrder={protocolOrder}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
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
