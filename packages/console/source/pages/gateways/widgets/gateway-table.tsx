import { NetworkIcon, PencilIcon, Trash2Icon } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@root/base/data-table'
import { GatewayReference, ProtocolReference } from '@root/base/reference'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { Badge } from '@taicode/common-web/ui'

import { formatDate } from '@root/format'

import type { GatewayView } from '@root/services/mimicai'

interface GatewayTableProps {
  readonly gateways: readonly GatewayView[]
  readonly totalCount: number
  readonly loading: boolean
  readonly onEdit: (gateway: GatewayView) => void
  readonly onDelete: (gateway: GatewayView) => void
  readonly onCreate: () => void
}

export function GatewayTable(props: GatewayTableProps) {
  const { gateways, totalCount, loading, onEdit, onDelete, onCreate } = props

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
              { label: '协议数量', value: `${row.endpoints.length} 个` },
              { label: 'API Key', value: row.apiKeySet ? '已配置（不可读取）' : '未配置' },
              { label: '引用任务', value: `${row.taskCount} 个` },
            ]}
          />
          {row.builtIn ? <Badge variant="info" className="shrink-0">内置</Badge> : null}
        </div>
      ),
    },
    {
      key: 'endpoints',
      header: '协议入口',
      minWidth: 260,
      sortValue: (row) => row.endpoints.map((item) => item.protocol).join(','),
      cell: (row) => (
        <div className="flex max-w-[360px] flex-wrap gap-1.5">
          {row.endpoints.map((endpoint) => (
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
      key: 'status',
      header: '接入状态',
      minWidth: 150,
      sortValue: (row) => `${row.apiKeySet ? '1' : '0'}:${row.taskCount}`,
      cell: (row) => (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          <StatusText tone={row.apiKeySet ? 'success' : 'neutral'}>
            API Key {row.apiKeySet ? '已配置' : '未配置'}
          </StatusText>
          <span className="text-ui-xs text-muted-foreground">
            {row.taskCount} 个任务引用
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
