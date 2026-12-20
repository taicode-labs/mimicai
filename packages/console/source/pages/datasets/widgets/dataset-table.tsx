import { ArrowRightIcon, DatabaseIcon, DownloadIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetricList,
  type DataTableColumn,
} from '@root/base/data-table'
import { DatasetReference, ProtocolReference } from '@root/base/reference'
import { TableRowActions } from '@root/base/table-row-actions'
import { Empty, IdCell, StatusText } from '@taicode/common-web/components'
import { formatBytes } from '@taicode/common-base/format'

import { formatOptionalDate, MISSING_VALUE } from '@root/format'

import type { DatasetProtocol, DatasetView } from '@root/services/mimicai'
import { joinList, translate } from '@root/locale'

interface DatasetTableProps {
  readonly datasets: readonly DatasetView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly totalCount: number
  readonly loading: boolean
  readonly filtering: boolean
  readonly onClearFilters: () => void
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

interface DatasetMobileItemProps {
  readonly dataset: DatasetView
  readonly protocol: DatasetProtocol | undefined
  readonly busyDatasetId: string | null
  readonly onInstall: (dataset: DatasetView) => void
  readonly onDelete: (dataset: DatasetView) => void
}

type LoadRange = NonNullable<DatasetView['loadShape']>['requestBytes']

function sourceLabel(source: DatasetView['source']): string {
  if (source === 'official') return translate("官方")
  if (source === 'upload') return translate("上传")
  return translate("内置")
}

function datasetEntryCount(dataset: DatasetView): number | null {
  return dataset.installed
    ? dataset.installedEntryCount ?? dataset.entryCount
    : dataset.entryCount
}

function datasetVersionLabel(dataset: DatasetView): string {
  if (!dataset.installed) return `v${dataset.version}`
  if (!dataset.updateAvailable) return `v${dataset.installedVersion ?? dataset.version}`
  if (dataset.installedVersion !== null && dataset.installedVersion !== dataset.version) {
    return `v${dataset.installedVersion} → v${dataset.version}`
  }
  return translate("v{value0} · 内容更新", { value0: (dataset.version) })
}

function datasetActionLabel(dataset: DatasetView, busy: boolean): string {
  if (busy) return translate("处理中")
  if (dataset.updateAvailable) return translate("更新")
  if (dataset.installed) return translate("重新安装")
  return translate("安装")
}

function rangeLabel(range: LoadRange, format: (value: number) => string): string {
  if (range.sampleCount === 0 || range.min === null || range.max === null) return MISSING_VALUE
  if (range.min === range.max) return format(range.min)
  return `${format(range.min)}–${format(range.max)}`
}

function numberRangeLabel(range: LoadRange): string {
  return rangeLabel(range, (value) => `${Math.round(value)}`)
}

function bytesRangeLabel(range: LoadRange): string {
  return rangeLabel(range, formatBytes)
}

function loadShapeSummary(dataset: DatasetView, protocol: DatasetProtocol | undefined): string {
  const shape = dataset.loadShape
  if (shape === null) return translate("暂无结构化负载特征")
  const unit = protocol?.measurement.usageLabel ?? translate("计量")
  return translate("输入 {value0} {value1} · 输出 {value2} {value3}", { value0: (numberRangeLabel(shape.inputUnits)), value1: (unit), value2: (numberRangeLabel(shape.outputUnits)), value3: (unit) })
}

function responseModeSummary(dataset: DatasetView): string {
  const shape = dataset.loadShape
  if (shape === null) return translate("响应模式未知")
  const modes = [
    shape.responseModes.streaming > 0 ? translate("流式 {value0}", { value0: (shape.responseModes.streaming) }) : null,
    shape.responseModes.nonStreaming > 0 ? translate("非流式 {value0}", { value0: (shape.responseModes.nonStreaming) }) : null,
  ].filter((mode): mode is string => mode !== null)
  return modes.length === 0 ? translate("响应模式未知") : modes.join(' · ')
}

function datasetReferenceFields(dataset: DatasetView, protocol: DatasetProtocol | undefined) {
  const shape = dataset.loadShape
  const unit = protocol?.measurement.usageLabel ?? translate("计量")
  return [
    { label: translate("协议"), value: dataset.protocolTitle || protocol?.title || dataset.protocol },
    { label: translate("来源"), value: sourceLabel(dataset.source) },
    { label: translate("版本"), value: datasetVersionLabel(dataset) },
    { label: translate("模型"), value: dataset.models.length === 0 ? MISSING_VALUE : joinList(dataset.models) },
    { label: translate("标签"), value: dataset.tags.length === 0 ? MISSING_VALUE : joinList(dataset.tags) },
    { label: translate("文件"), value: dataset.file === '' ? translate("本地上传") : dataset.file, mono: true },
    { label: 'SHA-256', value: dataset.installedSha256 ?? dataset.sha256, mono: true },
    ...(shape === null
      ? []
      : [
          {
            label: translate("输入计量范围"),
            value: `${numberRangeLabel(shape.inputUnits)} ${unit}`,
            mono: true,
          },
          {
            label: translate("输出计量范围"),
            value: `${numberRangeLabel(shape.outputUnits)} ${unit}`,
            mono: true,
          },
          {
            label: translate("流式事件范围"),
            value: numberRangeLabel(shape.streamEvents),
            mono: true,
          },
        ]),
    { label: translate("安装时间"), value: formatOptionalDate(dataset.installedCreatedTime) },
  ]
}

function DatasetMobileItem(props: DatasetMobileItemProps) {
  const { dataset, protocol, busyDatasetId } = props
  const busy = busyDatasetId === dataset.id
  const entryCount = datasetEntryCount(dataset)
  const shape = dataset.loadShape

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <DatasetReference
            name={dataset.name}
            label={dataset.title}
            description={dataset.description ?? translate("用于 MimicAI 回放测试的请求与响应样本。")}
            fields={datasetReferenceFields(dataset, protocol)}
          />
          {dataset.description === null || dataset.description.trim() === '' ? null : (
            <p className="mt-1 line-clamp-2 text-ui-xs leading-5 text-muted-foreground">
              {dataset.description}
            </p>
          )}
        </div>
        {dataset.installed
          ? dataset.updateAvailable
            ? <StatusText tone="warning" className="shrink-0 text-ui-xs">{translate("可更新")}</StatusText>
            : <StatusText tone="success" className="shrink-0 text-ui-xs">{translate("已安装")}</StatusText>
          : <StatusText tone="neutral" className="shrink-0 text-ui-xs">{translate("未安装")}</StatusText>}
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <ProtocolReference
          protocol={dataset.protocol}
          label={dataset.protocolTitle || protocol?.title}
          iconKey={protocol?.iconKey}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-ui-2xs text-muted-foreground">
          {dataset.name}
        </span>
      </div>

      <MobileMetricList
        items={[
          {
            key: 'payload-size',
            label: translate("请求 / 响应"),
            value: shape === null
              ? MISSING_VALUE
              : `${bytesRangeLabel(shape.requestBytes)} → ${bytesRangeLabel(shape.responseBytes)}`,
            detail: translate("结构化大小范围"),
            mono: true,
          },
          {
            key: 'units',
            label: translate("输入 / 输出"),
            value: shape === null
              ? MISSING_VALUE
              : `${numberRangeLabel(shape.inputUnits)} / ${numberRangeLabel(shape.outputUnits)}`,
            detail: protocol?.measurement.usageLabel ?? translate("协议计量"),
            mono: true,
          },
          {
            key: 'entries',
            label: translate("条目"),
            value: entryCount === null ? MISSING_VALUE : translate("{value0} 条", { value0: (entryCount) }),
            detail: responseModeSummary(dataset),
            mono: true,
          },
          {
            key: 'source-version',
            label: translate("来源与版本"),
            value: sourceLabel(dataset.source),
            detail: datasetVersionLabel(dataset),
          },
        ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {dataset.installed
            ? translate("安装于 {value0}", { value0: (formatOptionalDate(dataset.installedCreatedTime)) })
            : dataset.file === ''
              ? translate("本地上传")
              : dataset.file}
        </span>
        <TableRowActions
          menuLabel={translate("更多测试数据操作：{value0}", { value0: (dataset.title) })}
          primary={{
            icon: dataset.installed ? <RefreshCwIcon /> : <DownloadIcon />,
            label: datasetActionLabel(dataset, busy),
            disabled: busy,
            onClick: () => props.onInstall(dataset),
          }}
          actions={dataset.installed ? [
            {
              key: 'delete',
              icon: <Trash2Icon />,
              label: translate("删除"),
              tone: 'danger',
              disabled: busy,
              onClick: () => props.onDelete(dataset),
            },
          ] : []}
        />
      </MobileListFooter>
    </article>
  )
}

export function DatasetTable(props: DatasetTableProps) {
  const {
    datasets,
    protocols,
    totalCount,
    loading,
    filtering,
    onClearFilters,
    busyDatasetId,
    onInstall,
    onDelete,
  } = props
  const protocolById = new Map(protocols.map((protocol) => [protocol.id, protocol]))

  function installAction(row: DatasetView) {
    return {
      icon: row.installed ? <RefreshCwIcon /> : <DownloadIcon />,
      label: datasetActionLabel(row, busyDatasetId === row.id),
      disabled: busyDatasetId === row.id,
      onClick: () => onInstall(row),
    } as const
  }

  function deleteActions(row: DatasetView) {
    if (!row.installed) return []
    return [{
      key: 'delete',
      icon: <Trash2Icon />,
      label: translate("删除"),
      tone: 'danger' as const,
      disabled: busyDatasetId === row.id,
      onClick: () => onDelete(row),
    }]
  }

  const columns: readonly DataTableColumn<DatasetView>[] = [
    {
      key: 'dataset',
      header: translate("数据集"),
      minWidth: 230,
      sortValue: (row) => row.title,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <div className="flex min-w-0 max-w-[250px] flex-col items-start gap-0.5" title={row.title}>
            <DatasetReference
              name={row.name}
              label={row.title}
              description={row.description ?? translate("用于 MimicAI 回放测试的请求与响应样本。")}
              fields={datasetReferenceFields(row, protocol)}
            />
            <span
              className="block max-w-full truncate text-ui-2xs text-muted-foreground"
              title={row.description ?? undefined}
            >
              {row.description ?? translate("用于 MimicAI 回放测试的请求与响应样本。")}
            </span>
          </div>
        )
      },
    },
    {
      key: 'protocol',
      header: translate("协议"),
      minWidth: 168,
      sortValue: (row) => protocolById.get(row.protocol)?.title ?? row.protocol,
      cell: (row) => {
        const protocol = protocolById.get(row.protocol)
        return (
          <ProtocolReference
            protocol={row.protocol}
            label={row.protocolTitle || protocol?.title}
            iconKey={protocol?.iconKey}
            fields={[
              {
                label: translate("入口"),
                value: protocol?.requestPaths.length
                  ? protocol.requestPaths.join(', ')
                  : MISSING_VALUE,
                mono: true,
              },
              ...(protocol?.description ? [{ label: translate("说明"), value: protocol.description }] : []),
            ]}
          />
        )
      },
    },
    {
      key: 'loadShape',
      header: translate("负载特征"),
      minWidth: 190,
      cell: (row) => {
        const shape = row.loadShape
        const protocol = protocolById.get(row.protocol)
        const requestBytes = shape === null ? MISSING_VALUE : bytesRangeLabel(shape.requestBytes)
        const responseBytes = shape === null ? MISSING_VALUE : bytesRangeLabel(shape.responseBytes)
        const payloadTitle = `${requestBytes} → ${responseBytes}`
        return (
          <div className="flex min-w-0 max-w-[210px] flex-col gap-0.5 whitespace-nowrap">
            <span
              className="inline-flex items-center gap-1.5 font-mono text-ui-xs tabular-nums"
              title={payloadTitle}
            >
              <span>{requestBytes}</span>
              <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{responseBytes}</span>
            </span>
            <span
              className="truncate text-ui-2xs text-muted-foreground"
              title={loadShapeSummary(row, protocol)}
            >
              {loadShapeSummary(row, protocol)}
            </span>
            <span
              className="truncate text-ui-2xs text-muted-foreground"
              title={responseModeSummary(row)}
            >
              {responseModeSummary(row)}
            </span>
          </div>
        )
      },
    },
    {
      key: 'entries',
      header: translate("条目"),
      align: 'right',
      minWidth: 72,
      defaultHidden: true,
      sortValue: (row) => datasetEntryCount(row) ?? 0,
      cell: (row) => (
        <span className="font-mono text-ui-xs tabular-nums">
          {datasetEntryCount(row) ?? MISSING_VALUE}
        </span>
      ),
    },
    {
      key: 'status',
      header: translate("安装状态"),
      minWidth: 88,
      sortValue: (row) => row.installed ? (row.updateAvailable ? '2' : '1') : '0',
      cell: (row) => row.installed
        ? row.updateAvailable
          ? <StatusText tone="warning">{translate("可更新")}</StatusText>
          : <StatusText tone="success">{translate("已安装")}</StatusText>
        : <StatusText tone="neutral">{translate("未安装")}</StatusText>,
    },
    {
      key: 'source',
      header: translate("来源与版本"),
      minWidth: 96,
      sortValue: (row) => `${row.source}:${datasetVersionLabel(row)}`,
      cell: (row) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ui-xs text-foreground">{sourceLabel(row.source)}</span>
          <span
            className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground"
            title={datasetVersionLabel(row)}
          >
            {datasetVersionLabel(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'installed',
      header: translate("安装时间"),
      minWidth: 132,
      defaultHidden: true,
      sortValue: (row) => row.installedCreatedTime ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatOptionalDate(row.installedCreatedTime)}
        </span>
      ),
    },
    {
      key: 'description',
      header: translate("描述"),
      minWidth: 220,
      defaultHidden: true,
      cell: (row) => (
        <span
          className="block max-w-[280px] truncate text-ui-sm text-muted-foreground"
          title={row.description ?? undefined}
        >
          {row.description ?? MISSING_VALUE}
        </span>
      ),
    },
    {
      key: 'models',
      header: translate("模型"),
      minWidth: 180,
      defaultHidden: true,
      sortValue: (row) => row.models.join(', '),
      cell: (row) => (
        <span
          className="block max-w-[260px] truncate font-mono text-ui-xs"
          title={row.models.join(', ')}
        >
          {row.models.length === 0 ? MISSING_VALUE : row.models.join(', ')}
        </span>
      ),
    },
    {
      key: 'tags',
      header: translate("标签"),
      minWidth: 170,
      defaultHidden: true,
      sortValue: (row) => row.tags.join(', '),
      cell: (row) => row.tags.length === 0
        ? <span className="text-muted-foreground">{MISSING_VALUE}</span>
        : (
            <span
              className="block max-w-[200px] truncate text-ui-xs"
              title={joinList(row.tags)}
            >
              {joinList(row.tags)}
            </span>
          ),
    },
    {
      key: 'file',
      header: translate("文件"),
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.file,
      cell: (row) => (
        <span className="block max-w-[280px] truncate font-mono text-ui-xs" title={row.file}>
          {row.file === '' ? translate("本地上传") : row.file}
        </span>
      ),
    },
    {
      key: 'sha256',
      header: 'SHA-256',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.installedSha256 ?? row.sha256,
      cell: (row) => <IdCell value={row.installedSha256 ?? row.sha256} />,
    },
    {
      key: 'id',
      header: translate("数据集标识"),
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.id,
      cell: (row) => <IdCell value={row.id} />,
    },
    {
      key: 'actions',
      header: translate("操作"),
      align: 'right',
      minWidth: 100,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: (row) => (
        <TableRowActions
          menuLabel={translate("更多测试数据操作：{value0}", { value0: (row.title) })}
          primary={installAction(row)}
          actions={deleteActions(row)}
        />
      ),
    },
  ]

  return (
    <DataTable
      storageKey="datasets-v5"
      filterMode="external"
      columns={columns}
      rows={datasets}
      rowKey={(row) => `${row.source}:${row.id}`}
      mobile={{
        label: translate("测试数据列表"),
        renderItem: (dataset) => (
          <DatasetMobileItem
            dataset={dataset}
            protocol={protocolById.get(dataset.protocol)}
            busyDatasetId={busyDatasetId}
            onInstall={onInstall}
            onDelete={onDelete}
          />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={filtering && totalCount > 0 ? (
        <FilteredEmpty entity={translate("测试数据")} onClearFilters={onClearFilters} />
      ) : (
        <Empty
          icon={<DatabaseIcon />}
          title={translate("没有可用的测试数据")}
          description={translate("可以刷新官方仓库，或直接上传自己的数据集 JSON 文件。")}
        />
      )}
    />
  )
}
