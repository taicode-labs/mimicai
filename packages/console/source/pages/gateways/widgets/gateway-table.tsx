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
import { translate } from '@root/locale'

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

function gatewayUpstreamWarning(gateway: GatewayView): string | undefined {
  return gateway.mimicaiBaseUrl === null ? translate("MimicAI 上游未配置") : undefined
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
              description={gateway.description?.trim() || translate("未填写网关说明")}
              fields={[
                { label: translate("网关标识"), value: gateway.id, mono: true },
                { label: translate("更新时间"), value: formatOptionalDate(gateway.updatedTime) },
              ]}
            />
            {gateway.builtIn ? (
              <span className="text-ui-2xs text-muted-foreground">{translate("系统内置")}</span>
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
          API Key {gateway.apiKeySet ? translate("已配置") : translate("未配置")}
        </StatusText>
      </div>

      <div className="flex min-w-0">
        <GatewayProtocolsReference protocols={props.protocols} endpoints={gateway.endpoints} />
      </div>

      <MobileMetricList
        items={[
          {
            key: 'default-model',
            label: translate("默认模型"),
            value: gateway.defaultModel ?? translate("未配置"),
            detail: gatewayUpstreamWarning(gateway),
            mono: gateway.defaultModel !== null,
          },
          {
            key: 'last-used',
            label: translate("最近使用"),
            value: gateway.lastUsedTime === null
              ? translate("从未使用")
              : formatRelativeTime(gateway.lastUsedTime),
            detail: formatOptionalDate(gateway.lastUsedTime),
            mono: gateway.lastUsedTime !== null,
          },
          {
            key: 'endpoints',
            label: translate("协议入口"),
            value: translate("{value0} 个", { value0: (gateway.endpoints.length) }),
            mono: true,
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {' '}{translate("更新于")}{' '}{formatOptionalDate(gateway.updatedTime)}
        </span>
        {gateway.builtIn ? (
          <span className="shrink-0 text-ui-xs text-muted-foreground">{translate("系统保护")}</span>
        ) : (
          <TableRowActions
            menuLabel={translate("更多网关操作：{value0}", { value0: (gateway.name) })}
            primary={{
              icon: <PencilIcon />,
              label: translate("编辑"),
              onClick: () => props.onEdit(gateway),
            }}
            actions={[
              {
                key: 'delete',
                icon: <Trash2Icon />,
                label: translate("删除"),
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
      header: translate("网关"),
      minWidth: 230,
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[250px] flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <GatewayReference
              name={row.name}
              description={row.description?.trim() || translate("未填写网关说明")}
              fields={[
                { label: translate("网关标识"), value: row.id, mono: true },
                { label: translate("更新时间"), value: formatOptionalDate(row.updatedTime) },
              ]}
            />
            {row.builtIn ? (
              <span className="shrink-0 text-ui-2xs text-muted-foreground">{translate("系统内置")}</span>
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
      header: translate("协议入口"),
      minWidth: 130,
      sortValue: (row) => row.endpoints.length,
      cell: (row) => (
        <div className="min-w-0 max-w-[150px]">
          <GatewayProtocolsReference protocols={protocols} endpoints={row.endpoints} />
        </div>
      ),
    },
    {
      key: 'defaultModel',
      header: translate("默认模型"),
      minWidth: 180,
      sortValue: (row) => row.defaultModel ?? '',
      cell: (row) => (
        <div className="flex min-w-0 max-w-[220px] flex-col gap-0.5">
          <span
            className={`block truncate font-mono text-ui-xs ${
              row.defaultModel === null ? 'text-muted-foreground' : 'text-foreground'
            }`}
            title={row.defaultModel ?? undefined}
          >
            {row.defaultModel ?? translate("未配置默认模型")}
          </span>
          {row.mimicaiBaseUrl === null ? (
            <span className="block truncate text-ui-2xs text-destructive">
              {' '}{translate("MimicAI 上游未配置")}{' '}</span>
          ) : null}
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
          {row.apiKeySet ? translate("已配置") : translate("未配置")}
        </StatusText>
      ),
    },
    {
      key: 'lastUsed',
      header: translate("最近使用"),
      minWidth: 136,
      sortValue: (row) => row.lastUsedTime ?? '',
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap">
          <span className="text-ui-xs text-foreground">
            {row.lastUsedTime === null ? translate("从未使用") : formatRelativeTime(row.lastUsedTime)}
          </span>
          <span className="font-mono text-ui-2xs text-muted-foreground">
            {formatOptionalDate(row.lastUsedTime)}
          </span>
        </div>
      ),
    },
    {
      key: 'resources',
      header: translate("关联资源"),
      minWidth: 108,
      defaultHidden: true,
      sortValue: (row) => row.taskCount * 10_000 + row.monitorCount,
      cell: (row) => (
        <span className="whitespace-nowrap text-ui-xs text-muted-foreground">
          <span className="font-mono tabular-nums text-foreground">{row.taskCount}</span> {' '}{translate("任务")}{' '}{' · '}
          <span className="font-mono tabular-nums text-foreground">{row.monitorCount}</span> {' '}{translate("监控")}{' '}</span>
      ),
    },
    {
      key: 'updated',
      header: translate("更新时间"),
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
      header: translate("网关 ID"),
      minWidth: 170,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'actions',
      header: translate("操作"),
      align: 'right',
      minWidth: 80,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => row.builtIn ? (
        <span className="text-ui-xs text-muted-foreground">{translate("系统保护")}</span>
      ) : (
        <TableRowActions
          menuLabel={translate("更多网关操作：{value0}", { value0: (row.name) })}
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
      storageKey="gateways-v5"
      filterMode="external"
      columns={columns}
      rows={gateways}
      rowKey={(row) => row.id}
      mobile={{
        label: translate("目标网关列表"),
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
        <FilteredEmpty entity={translate("目标网关")} onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<NetworkIcon />}
          title={translate("还没有目标网关")}
          description={translate("先添加被测网关及其协议入口，创建测试任务时即可直接选择。")}
          action={{ label: translate("新建网关"), onClick: onCreate }}
        />
      )}
    />
  )
}
