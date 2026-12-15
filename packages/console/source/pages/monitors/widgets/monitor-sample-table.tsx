import { ListTreeIcon } from 'lucide-react'

import { DataTable, TableMetricCell, type DataTableColumn } from '@root/base/data-table'
import { StatusText } from '@root/base/status-text'
import { Empty, JsonValueTag } from '@taicode/common-web/components'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@taicode/common-web/ui'

import {
  formatDate,
  formatMs,
  formatSpeed,
} from '@root/format'

import type { MonitorDetail, MonitorSample } from '@root/services/mimicai'

function kindLabel(kind: MonitorSample['kind']): string {
  return kind === 'baseline' ? '基础探测' : '正式样本'
}

function sampleColumns(baselineMode: boolean): readonly DataTableColumn<MonitorSample>[] {
  return [
    {
      key: 'sample',
      header: '样本',
      minWidth: 156,
      sortValue: (row) => row.sequence,
      filterValue: (row) => `${kindLabel(row.kind)} #${row.sequence + 1} ${row.path}`,
      cell: (row) => (
        <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
          #{row.sequence + 1}
        </span>
      ),
    },
    {
      key: 'time',
      header: '采样时间',
      minWidth: 136,
      sortValue: (row) => row.startedTime,
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startedTime)}
        </span>
      ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 180,
      sortValue: (row) => row.ok ? `1:${row.statusCode ?? ''}` : `0:${row.errorCode ?? ''}`,
      filterValue: (row) => [
        row.ok ? '成功' : '失败',
        row.statusCode ?? '',
        row.errorCode ?? '',
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[220px] flex-col items-start gap-0.5">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <StatusText tone={row.ok ? 'success' : 'danger'}>
              {row.ok ? '成功' : '失败'}
            </StatusText>
            <span className="font-mono text-ui-xs text-muted-foreground">
              {row.statusCode === null ? '无状态码' : `HTTP ${row.statusCode}`}
            </span>
          </div>
          {row.errorCode === null ? null : (
            <span
              className="block max-w-full truncate font-mono text-ui-xs text-destructive"
              title={row.errorCode}
            >
              {row.errorCode}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'latency',
      header: baselineMode ? '基础延迟' : '网关延迟',
      align: 'right',
      minWidth: 184,
      sortValue: (row) => row.gatewayLatencyMs ?? row.latencyMs ?? row.totalMs,
      filterValue: (row) => [
        formatMs(row.latencyMs),
        formatMs(row.gatewayLatencyMs),
        formatMs(row.baselineLatencyMs),
      ].join(' '),
      cell: (row) => row.kind === 'baseline' ? (
        <TableMetricCell
          value={formatMs(row.latencyMs)}
          detail={`总耗时 ${formatMs(row.totalMs)}`}
        />
      ) : (
        <TableMetricCell
          value={formatMs(row.gatewayLatencyMs)}
          detail={`原始 ${formatMs(row.latencyMs)} · 基础 ${formatMs(row.baselineLatencyMs)}`}
          title="网关延迟 = 原始延迟 - 模拟耗时 - 基础延迟"
          detailTitle="原始延迟 / 基础延迟"
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.generationSpeed,
      filterValue: (row) => [
        formatSpeed(row.generationSpeed),
        formatSpeed(row.throughputSpeed),
      ].join(' '),
      cell: (row) => row.kind === 'baseline' ? (
        <span className="text-ui-xs text-muted-foreground">—</span>
      ) : (
        <TableMetricCell
          value={formatSpeed(row.generationSpeed)}
          detail={`吞吐 ${formatSpeed(row.throughputSpeed)}`}
          title="生成速度按输出 Tokens 计算"
          detailTitle="吞吐速度按输入 + 输出 Tokens 与生成阶段耗时计算"
        />
      ),
    },
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 84,
      sortValue: (row) => row.totalMs,
      cell: (row) => <TableMetricCell value={formatMs(row.totalMs)} />,
    },
    {
      key: 'details',
      header: '详情',
      minWidth: 88,
      filterValue: (row) => row.details === null ? '' : JSON.stringify(row.details),
      cell: (row) => row.details === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <div className="w-24 max-w-24">
              <JsonValueTag
                value={row.details}
                label="样本详情"
                description="该次采样的附加诊断信息"
                maxLength={16}
              />
            </div>
          ),
    },
    {
      key: 'path',
      header: '请求路径',
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.path,
      filterValue: (row) => row.path,
      cell: (row) => (
        <span className="block max-w-[280px] truncate font-mono text-ui-xs" title={row.path}>
          {row.path}
        </span>
      ),
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 168,
      defaultHidden: true,
      sortValue: (row) => row.model,
      filterValue: (row) => row.model,
      cell: (row) => (
        <span className="block max-w-[220px] truncate font-medium" title={row.model}>
          {row.model}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 152,
      defaultHidden: true,
      sortValue: (row) => row.protocol,
      filterValue: (row) => row.protocol,
      cell: (row) => (
        <span className="block max-w-[200px] truncate font-mono text-ui-xs" title={row.protocol}>
          {row.protocol}
        </span>
      ),
    },
    {
      key: 'inputTokens',
      header: '输入 Tokens',
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputTokens,
      cell: (row) => <span className="font-mono">{row.inputTokens ?? '-'}</span>,
    },
    {
      key: 'outputTokens',
      header: '输出 Tokens',
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.outputTokens,
      cell: (row) => <span className="font-mono">{row.outputTokens ?? '-'}</span>,
    },
    {
      key: 'expected',
      header: '期望延迟 / 速度',
      align: 'right',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.expectedLatencyMs,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          <span>{formatMs(row.expectedLatencyMs)}</span>
          <span>{formatSpeed(row.expectedGenerationSpeed)}</span>
        </div>
      ),
    },
  ]
}

function SampleTable(props: {
  readonly rows: readonly MonitorSample[]
  readonly totalCount: number
  readonly storageKey: string
  readonly loading: boolean
  readonly baselineMode: boolean
  readonly emptyDescription: string
}) {
  const columns = sampleColumns(props.baselineMode)
  return (
    <DataTable
      storageKey={props.storageKey}
      columns={columns}
      rows={props.rows}
      rowKey={(row) => row.id}
      loading={props.loading}
      summaryTotal={props.totalCount}
      empty={(
        <Empty
          icon={<ListTreeIcon />}
          title="还没有样本记录"
          description={props.emptyDescription}
        />
      )}
    />
  )
}

export function MonitorSampleTable(props: {
  readonly detail: MonitorDetail
  readonly refreshing: boolean
}) {
  const { detail, refreshing } = props
  const formal = detail.samples.filter((sample) => sample.kind === 'test')
  const baseline = [...detail.baselineSamples].reverse()

  return (
    <Tabs defaultValue="test" className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-ui-sm font-semibold text-foreground">样本明细</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            预览最近 200 条样本；启用的监控每 2 秒自动刷新最新记录。
          </p>
        </div>
        <TabsList>
          <TabsTrigger value="test">
            正式样本
            <span className="font-mono text-ui-xs text-muted-foreground">{detail.summary.total}</span>
          </TabsTrigger>
          <TabsTrigger value="baseline">
            基础探测
            <span className="font-mono text-ui-xs text-muted-foreground">{detail.summary.baselineCount}</span>
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="test">
        <SampleTable
          rows={formal}
          totalCount={detail.summary.total}
          storageKey="monitor-samples-test"
          loading={refreshing}
          baselineMode={false}
          emptyDescription="监控启用后会按固定间隔写入正式样本，网关延迟会自动扣除基础延迟。"
        />
      </TabsContent>
      <TabsContent value="baseline">
        <SampleTable
          rows={baseline}
          totalCount={detail.summary.baselineCount}
          storageKey="monitor-samples-baseline"
          loading={refreshing}
          baselineMode
          emptyDescription="启用监控后先执行同协议基础探测，并按照刷新样本数周期性重新测量。"
        />
      </TabsContent>
    </Tabs>
  )
}
