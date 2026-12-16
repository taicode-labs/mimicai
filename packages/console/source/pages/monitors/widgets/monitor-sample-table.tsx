import { ListTreeIcon } from 'lucide-react'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
} from '@root/base/data-table'
import {
  JsonPayloadReference,
  ObservedRequestReference,
  ProtocolReference,
} from '@root/base/reference'
import { Empty, StatusText } from '@taicode/common-web/components'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@taicode/common-web/ui'
import { formatDateTime } from '@taicode/common-base/datetime'
import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import type { MeasurementLabels } from '@root/measurement'

import type { MonitorDetail, MonitorSample } from '@root/services/mimicai'

const SAMPLE_PREVIEW_LIMIT = 20

function kindLabel(kind: MonitorSample['kind']): string {
  return kind === 'baseline' ? '基础探测' : '正式样本'
}

function sampleResultCode(sample: MonitorSample): string {
  if (sample.ok) return `HTTP ${sample.statusCode ?? '—'}`
  return sample.errorCode ?? `HTTP ${sample.statusCode ?? '—'}`
}

function sampleGatewayLatency(sample: MonitorSample): number | null {
  return sample.attribution?.gatewayLatencyMs ?? null
}

function sampleBaselineMean(sample: MonitorSample): number | null {
  return sample.attribution?.baselineMeanMs ?? null
}

function samplePlannedGenerationSpeed(sample: MonitorSample): number | null {
  return sample.attribution?.plannedGenerationSpeed ?? null
}

function samplePlannedLatency(sample: MonitorSample): number | null {
  return sample.attribution?.plannedLatencyMs ?? null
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
  readonly protocolTitle?: string | null
}

function SampleMobileItem(props: SampleMobileItemProps) {
  const { sample, baselineMode, labels, protocolTitle } = props
  const resultCode = sampleResultCode(sample)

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
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusText tone={sample.ok ? 'success' : 'danger'} className="text-ui-xs">
            {sample.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`max-w-36 truncate font-mono text-ui-2xs ${
              sample.ok ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={resultCode}
          >
            {resultCode}
          </span>
        </div>
      </div>

      <div className="flex min-w-0">
        <ObservedRequestReference
          ariaLabel={`查看${kindLabel(sample.kind)}第 ${sample.sequence + 1} 条样本的请求配置`}
          protocol={sample.protocol}
          protocolTitle={protocolTitle}
          method={sample.method}
          path={sample.path}
          streaming={sample.streaming}
          requestBytes={sample.requestBytes}
          responseBytes={sample.responseBytes}
        />
      </div>

      <MobileMetricGrid>
        {baselineMode ? (
          <>
            <MobileMetric
              label="基础延迟"
              value={formatMs(sample.latencyMs)}
              mono
            />
            <MobileMetric
              label="总耗时"
              value={formatMs(sample.totalDurationMs)}
              mono
            />
            <MobileMetric
              label="请求 → 响应"
              value={`${formatBytes(sample.requestBytes)} → ${formatBytes(sample.responseBytes)}`}
              wide
              mono
            />
          </>
        ) : (
          <>
            <MobileMetric
              label="网关额外延迟"
              value={formatMs(sampleGatewayLatency(sample))}
              detail={`${labels.latencyLabel} ${formatMs(sample.latencyMs)} · 基础 ${formatMs(sampleBaselineMean(sample))}`}
              mono
            />
            <MobileMetric
              label="生成速度"
              value={formatSpeed(sample.generationSpeed, labels.speedUnit)}
              detail={samplePlannedGenerationSpeed(sample) === null
                ? undefined
                : `模拟基准 ${formatSpeed(samplePlannedGenerationSpeed(sample), labels.speedUnit)}`}
              mono
            />
            <MobileMetric
              label="吞吐速度"
              value={formatSpeed(sample.throughputSpeed, labels.speedUnit)}
              mono
            />
            <MobileMetric
              label="总耗时"
              value={formatMs(sample.totalDurationMs)}
              mono
            />
            <MobileMetric
              label="请求 → 响应"
              value={`${formatBytes(sample.requestBytes)} → ${formatBytes(sample.responseBytes)}`}
              wide
              mono
            />
          </>
        )}
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {formatDateTime(sample.startedTime)}
        </span>
        {sample.details === null ? (
          <span className="text-ui-2xs text-muted-foreground">无附加详情</span>
        ) : (
          <div className="w-24 max-w-24">
            <JsonPayloadReference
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

function sampleColumns(baselineMode: boolean, labels: MeasurementLabels, protocolTitle?: string | null): readonly DataTableColumn<MonitorSample>[] {
  const columns: DataTableColumn<MonitorSample>[] = [
    {
      key: 'sample',
      header: '样本',
      minWidth: 176,
      sortValue: (row) => row.sequence,
      filterValue: (row) => `${kindLabel(row.kind)} #${row.sequence + 1} ${formatDateTime(row.startedTime)} ${row.path}`,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[176px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 max-w-full items-center gap-2 whitespace-nowrap">
            <span className="shrink-0 font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{row.sequence + 1}
            </span>
            <ObservedRequestReference
              ariaLabel={`查看${kindLabel(row.kind)}第 ${row.sequence + 1} 条样本的请求配置`}
              protocol={row.protocol}
              protocolTitle={protocolTitle}
              method={row.method}
              path={row.path}
              streaming={row.streaming}
              requestBytes={row.requestBytes}
              responseBytes={row.responseBytes}
            />
          </div>
          <span className="font-mono text-ui-2xs text-muted-foreground">
            {formatDateTime(row.startedTime)}
          </span>
        </div>
      ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 116,
      sortValue: (row) => row.ok ? `1:${row.statusCode ?? ''}` : `0:${row.errorCode ?? ''}`,
      filterValue: (row) => [
        row.ok ? '成功' : '失败',
        row.statusCode ?? '',
        row.errorCode ?? '',
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[112px] flex-col items-start gap-0.5 whitespace-nowrap">
          <StatusText tone={row.ok ? 'success' : 'danger'}>
            {row.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`block max-w-full truncate font-mono text-ui-2xs ${
              row.ok ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={sampleResultCode(row)}
          >
            {sampleResultCode(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: baselineMode ? '基础延迟' : '网关额外延迟',
      align: 'right',
      minWidth: baselineMode ? 132 : 156,
      sortValue: (row) => baselineMode
        ? row.latencyMs ?? row.totalDurationMs
        : sampleGatewayLatency(row) ?? row.latencyMs ?? row.totalDurationMs,
      filterValue: (row) => [
        formatMs(row.latencyMs),
        formatMs(sampleGatewayLatency(row)),
        formatMs(sampleBaselineMean(row)),
      ].join(' '),
      cell: (row) => row.kind === 'baseline' ? (
        <TableMetricCell
          value={formatMs(row.latencyMs)}
          title="基础探测的实际响应延迟"
        />
      ) : (
        <TableMetricCell
          value={formatMs(sampleGatewayLatency(row))}
          detail={`${labels.latencyLabel} ${formatMs(row.latencyMs)}`}
          title="服务端返回的网关额外延迟；已扣除模拟耗时与基础探测"
          detailTitle={`实测${labels.latencyLabel}`}
        />
      ),
    },
  ]

  if (!baselineMode) {
    columns.push(
      {
        key: 'generationSpeed',
        header: '生成速度',
        align: 'right',
        minWidth: 150,
        sortValue: (row) => row.generationSpeed,
        filterValue: (row) => [
          formatSpeed(row.generationSpeed, labels.speedUnit),
          formatSpeed(samplePlannedGenerationSpeed(row), labels.speedUnit),
        ].join(' '),
        cell: (row) => (
          <TableMetricCell
            value={formatSpeed(row.generationSpeed, labels.speedUnit)}
            detail={samplePlannedGenerationSpeed(row) === null
              ? undefined
              : `基准 ${formatSpeed(samplePlannedGenerationSpeed(row), labels.speedUnit)}`}
            title="本次请求的实测生成速度"
            detailTitle="模拟基准生成速度"
          />
        ),
      },
      {
        key: 'throughputSpeed',
        header: '吞吐速度',
        align: 'right',
        minWidth: 124,
        sortValue: (row) => row.throughputSpeed,
        filterValue: (row) => formatSpeed(row.throughputSpeed, labels.speedUnit),
        cell: (row) => (
          <TableMetricCell
            value={formatSpeed(row.throughputSpeed, labels.speedUnit)}
            title="本次请求的实测吞吐速度"
          />
        ),
      },
    )
  }

  columns.push(
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 100,
      sortValue: (row) => row.totalDurationMs,
      filterValue: (row) => formatMs(row.totalDurationMs),
      cell: (row) => <TableMetricCell value={formatMs(row.totalDurationMs)} />,
    },
  )

  columns.push({
    key: 'size',
    header: '请求 / 响应大小',
    align: 'right',
    minWidth: 132,
    defaultHidden: !baselineMode,
    sortValue: (row) => row.requestBytes + row.responseBytes,
    filterValue: (row) => `${formatBytes(row.requestBytes)} ${formatBytes(row.responseBytes)}`,
    cell: (row) => (
      <span className="whitespace-nowrap font-mono text-ui-xs">
        {formatBytes(row.requestBytes)} / {formatBytes(row.responseBytes)}
      </span>
    ),
  })

  columns.push(
    {
      key: 'details',
      header: '详情',
      minWidth: 80,
      filterValue: (row) => row.details === null ? '' : JSON.stringify(row.details),
      cell: (row) => row.details === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <div className="w-24 max-w-24">
              <JsonPayloadReference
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
      key: 'protocol',
      header: '协议',
      minWidth: 184,
      defaultHidden: true,
      sortValue: (row) => row.protocol,
      filterValue: (row) => [row.protocol, protocolTitle ?? ''].join(' '),
      cell: (row) => (
        <ProtocolReference
          protocol={row.protocol}
          label={protocolTitle}
          fields={[
            { label: '请求路径', value: row.path, mono: true },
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
      header: '模拟基准延迟 / 速度',
      align: 'right',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => samplePlannedLatency(row),
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          <span>{formatMs(samplePlannedLatency(row))}</span>
          <span>{formatSpeed(samplePlannedGenerationSpeed(row), labels.speedUnit)}</span>
        </div>
      ),
    },
  )

  return columns
}

interface SampleTableProps {
  readonly rows: readonly MonitorSample[]
  readonly totalCount: number
  readonly storageKey: string
  readonly loading: boolean
  readonly baselineMode: boolean
  readonly emptyDescription: string
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
}

function SampleTable(props: SampleTableProps) {
  const columns = sampleColumns(props.baselineMode, props.labels, props.protocolTitle)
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
            protocolTitle={props.protocolTitle}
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
  readonly protocolTitle?: string | null
}

export function MonitorSampleTable(props: MonitorSampleTableProps) {
  const { detail, labels, refreshing, protocolTitle } = props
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
          storageKey="monitor-samples-test-v3"
          loading={refreshing}
          baselineMode={false}
          labels={labels}
          protocolTitle={protocolTitle}
          emptyDescription="监控启用后会按固定间隔写入正式样本，并展示网关额外延迟、生成速度与吞吐速度。"
        />
      </TabsContent>
      <TabsContent value="baseline">
        <SampleTable
          rows={baseline}
          totalCount={detail.summary.baselineCount}
          storageKey="monitor-samples-baseline-v3"
          loading={refreshing}
          baselineMode
          labels={labels}
          protocolTitle={protocolTitle}
          emptyDescription="启用监控后，每个采样批次开始前都会执行一次同协议基础探测。"
        />
      </TabsContent>
    </Tabs>
  )
}
