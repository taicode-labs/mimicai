import { NetworkIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { GatewayReference, ProtocolReference } from '@root/base/reference'
import { Empty, IdCell } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate } from '@root/format'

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
          {row.builtIn ? <Badge variant="info" className="shrink-0">内置</Badge> : null}
        </div>
      ),
    },
    {
      key: 'endpoints',
      header: '支持的协议',
      minWidth: 340,
      sortValue: (row) => row.endpoints.map((item) => item.protocol).join(','),
      cell: (row) => (
        <div className="flex max-w-[430px] flex-col items-start gap-1.5">
          {[...row.endpoints]
            .sort((left, right) => (
              (protocolOrder.get(left.protocol) ?? Number.MAX_SAFE_INTEGER)
              - (protocolOrder.get(right.protocol) ?? Number.MAX_SAFE_INTEGER)
            ))
            .map((endpoint) => (
              <ProtocolReference
                key={endpoint.protocol}
                protocol={endpoint.protocol}
                fields={[{ label: '请求地址', value: endpoint.baseUrl, mono: true }]}
              />
            ))}
        </div>
      ),
    },
    {
      key: 'model',
      header: '默认模型',
      minWidth: 170,
      sortValue: (row) => row.defaultModel ?? '',
      cell: (row) => row.defaultModel === null ? (
        <Badge variant="outline">未配置</Badge>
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
        <Badge variant={row.apiKeySet ? 'success' : 'default'}>
          {row.apiKeySet ? '已配置' : '未配置'}
        </Badge>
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
