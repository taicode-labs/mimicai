import { ListTreeIcon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import { ProtocolReference } from '@root/base/reference'
import { Empty, JsonValueTag, StatusText } from '@taicode/common-web/components'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@taicode/common-web/ui'
import { formatDateTime } from '@taicode/common-base/datetime'
import {
  formatBytes,
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import { gatewayTotalLossMs, speedLossRatio } from '@root/gateway-loss'
import type { MeasurementLabels } from '@root/measurement'

import type { MonitorDetail, MonitorSample } from '@root/services/mimicai'

const SAMPLE_PREVIEW_LIMIT = 20

function kindLabel(kind: MonitorSample['kind']): string {
  return kind === 'baseline' ? '基础探测' : '正式样本'
}

function latestSamples(samples: readonly MonitorSample[]): readonly MonitorSample[] {
  return [...samples]
    .sort((left, right) => (
      right.startedTime.localeCompare(left.startedTime)
      || right.sequence - left.sequence
    ))
    .slice(0, SAMPLE_PREVIEW_LIMIT)
}

interface SampleMobileItemProps {
  readonly sample: MonitorSample
  readonly baselineMode: boolean
  readonly labels: MeasurementLabels
}

function SampleMobileItem(props: SampleMobileItemProps) {
  const { sample, baselineMode, labels } = props
  const speedLoss = speedLossRatio(sample.generationSpeed, sample.expectedGenerationSpeed)
  const totalLoss = gatewayTotalLossMs(sample)
  const resultCode = sample.statusCode === null ? '无状态码' : `HTTP ${sample.statusCode}`

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{sample.sequence + 1}
            </span>
            <span className="text-ui-2xs text-muted-foreground">
              {kindLabel(sample.kind)}
            </span>
          </div>
          <p className="mt-1 truncate font-mono text-ui-xs text-muted-foreground">
            {sample.model}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusText tone={sample.ok ? 'success' : 'danger'} className="text-ui-xs">
            {sample.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`max-w-36 truncate font-mono text-ui-2xs ${
              sample.ok ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={sample.errorCode ?? resultCode}
          >
            {sample.errorCode ?? resultCode}
          </span>
        </div>
      </div>

      <ProtocolReference
        protocol={sample.protocol}
        fields={[
          { label: '请求路径', value: sample.path, mono: true },
          { label: '模型', value: sample.model, mono: true },
        ]}
      />

      <MobileMetricGrid>
        {baselineMode ? (
          <MobileMetric
            label="基础延迟"
            value={formatMs(sample.latencyMs)}
            mono
          />
        ) : (
          <MobileMetric
            label="网关额外延迟"
            value={formatMs(sample.gatewayLatencyMs)}
            detail={`${labels.latencyLabel} ${formatMs(sample.latencyMs)} · 基础 ${formatMs(sample.baselineLatencyMs)}`}
            mono
          />
        )}
        {baselineMode ? (
          <MobileMetric
            label="生成速度"
            value={formatSpeed(sample.generationSpeed, labels.speedUnit)}
            mono
          />
        ) : (
          <MobileMetric
            label="速度折损"
            value={speedLoss === null ? '—' : formatPercent(speedLoss)}
            detail={speedLoss === null
              ? `生成速度 ${labels.speedUnit}`
              : `${formatNumber(sample.generationSpeed, 1)} / ${formatNumber(sample.expectedGenerationSpeed, 1)} ${labels.speedUnit}`}
            mono
          />
        )}
        <MobileMetric
          label={baselineMode ? '总耗时' : '额外总耗时'}
          value={baselineMode
            ? formatMs(sample.totalMs)
            : totalLoss === null
              ? '—'
              : formatMs(totalLoss)}
          detail={baselineMode || totalLoss === null
            ? undefined
            : `总耗时 ${formatMs(sample.totalMs)}`}
          mono
        />
        <MobileMetric
          label="请求 → 响应"
          value={`${formatBytes(sample.requestBytes)} → ${formatBytes(sample.responseBytes)}`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {formatDateTime(sample.startedTime)}
        </span>
        {sample.details === null ? (
          <span className="text-ui-2xs text-muted-foreground">无附加详情</span>
        ) : (
          <div className="w-24 max-w-24">
            <JsonValueTag
              value={sample.details}
              label="样本详情"
              description="该次采样的附加诊断信息"
              maxLength={16}
            />
          </div>
        )}
      </MobileListFooter>
    </article>
  )
}

function sampleColumns(baselineMode: boolean, labels: MeasurementLabels): readonly DataTableColumn<MonitorSample>[] {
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
          {formatDateTime(row.startedTime)}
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
      header: baselineMode ? '基础延迟' : '网关额外延迟',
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
          detail={`${labels.latencyLabel} ${formatMs(row.latencyMs)} · 基础 ${formatMs(row.baselineLatencyMs)}`}
          title={`网关额外延迟 = ${labels.latencyLabel} − 模拟耗时 − 基础探测`}
          detailTitle={`${labels.latencyLabel} / 基础延迟`}
        />
      ),
    },
    {
      key: 'speed',
      header: baselineMode ? '速度' : '速度折损',
      align: 'right',
      minWidth: 208,
      sortValue: (row) => baselineMode
        ? row.generationSpeed
        : speedLossRatio(row.generationSpeed, row.expectedGenerationSpeed),
      filterValue: (row) => [
        formatSpeed(row.generationSpeed, labels.speedUnit),
        formatSpeed(row.expectedGenerationSpeed, labels.speedUnit),
        formatSpeed(row.throughputSpeed, labels.speedUnit),
      ].join(' '),
      cell: (row) => row.kind === 'baseline' ? (
        <span className="text-ui-xs text-muted-foreground">—</span>
      ) : (() => {
        const speedLoss = speedLossRatio(row.generationSpeed, row.expectedGenerationSpeed)
        if (speedLoss === null) return <TableMetricCell value="—" />
        return (
          <TableMetricCell
            value={formatPercent(speedLoss)}
            detail={`${formatNumber(row.generationSpeed, 1)} / ${formatNumber(row.expectedGenerationSpeed, 1)} ${labels.speedUnit}`}
            title="根据模拟基准速度与实测生成速度计算"
            detailTitle={`实测 ${formatSpeed(row.generationSpeed, labels.speedUnit)} · 模拟基准 ${formatSpeed(row.expectedGenerationSpeed, labels.speedUnit)}`}
          />
        )
      })(),
    },
    {
      key: 'total',
      header: baselineMode ? '总耗时' : '额外总耗时',
      align: 'right',
      minWidth: 120,
      sortValue: (row) => baselineMode ? row.totalMs : gatewayTotalLossMs(row),
      cell: (row) => {
        if (baselineMode) {
          return <TableMetricCell value={formatMs(row.totalMs)} />
        }
        const totalLoss = gatewayTotalLossMs(row)
        return (
          <TableMetricCell
            value={totalLoss === null ? '—' : formatMs(totalLoss)}
            detail={totalLoss === null ? undefined : `总耗时 ${formatMs(row.totalMs)}`}
            title="相对模拟上游基线的额外总耗时，已扣除基础探测"
            detailTitle="本次请求的实际总耗时"
          />
        )
      },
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
      minWidth: 184,
      defaultHidden: true,
      sortValue: (row) => row.protocol,
      filterValue: (row) => row.protocol,
      cell: (row) => (
        <ProtocolReference
          protocol={row.protocol}
          fields={[
            { label: '请求路径', value: row.path, mono: true },
            { label: '模型', value: row.model, mono: true },
          ]}
        />
      ),
    },
    {
      key: 'inputUnits',
      header: labels.inputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputUnits,
      cell: (row) => <span className="font-mono">{row.inputUnits ?? '-'}</span>,
    },
    {
      key: 'outputUnits',
      header: labels.outputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.outputUnits,
      cell: (row) => <span className="font-mono">{row.outputUnits ?? '-'}</span>,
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
          <span>{formatSpeed(row.expectedGenerationSpeed, labels.speedUnit)}</span>
        </div>
      ),
    },
  ]
}

interface SampleTableProps {
  readonly rows: readonly MonitorSample[]
  readonly totalCount: number
  readonly storageKey: string
  readonly loading: boolean
  readonly baselineMode: boolean
  readonly emptyDescription: string
  readonly labels: MeasurementLabels
}

function SampleTable(props: SampleTableProps) {
  const columns = sampleColumns(props.baselineMode, props.labels)
  return (
    <DataTable
      storageKey={props.storageKey}
      columns={columns}
      rows={props.rows}
      rowKey={(row) => row.id}
      mobile={{
        label: props.baselineMode ? '基础探测样本' : '正式样本',
        renderItem: (sample) => (
          <SampleMobileItem
            sample={sample}
            baselineMode={props.baselineMode}
            labels={props.labels}
          />
        ),
      }}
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

interface MonitorSampleTableProps {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
  readonly refreshing: boolean
}

export function MonitorSampleTable(props: MonitorSampleTableProps) {
  const { detail, labels, refreshing } = props
  const formal = latestSamples(detail.samples.filter((sample) => sample.kind === 'test'))
  const baseline = latestSamples(detail.baselineSamples)

  return (
    <Tabs defaultValue="test" className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-ui-sm font-semibold text-foreground">样本明细</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            预览最近 20 条样本；启用的监控每 2 秒自动刷新最新记录。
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
          labels={labels}
          emptyDescription="监控启用后会按固定间隔写入正式样本，并自动计算网关额外延迟与速度折损。"
        />
      </TabsContent>
      <TabsContent value="baseline">
        <SampleTable
          rows={baseline}
          totalCount={detail.summary.baselineCount}
          storageKey="monitor-samples-baseline"
          loading={refreshing}
          baselineMode
          labels={labels}
          emptyDescription="启用监控后，每个采样批次开始前都会执行一次同协议基础探测。"
        />
      </TabsContent>
    </Tabs>
  )
}
