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
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatBytes,
  formatMs,
  formatNumber,
  formatPercent,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import { gatewayTotalLossMs, speedLossRatio } from '@root/gateway-loss'
import type { MeasurementLabels } from '@root/measurement'

import type { RunSample } from '@root/services/mimicai'

interface ReportRequestTableProps {
  readonly requests: readonly RunSample[]
  readonly totalCount: number
  readonly loading: boolean
  readonly labels: MeasurementLabels
}

function phaseLabel(phase: RunSample['phase']): string {
  if (phase === 'baseline') return '基础探测'
  if (phase === 'warmup') return '预热'
  return '正式'
}

function phaseTone(phase: RunSample['phase']): 'info' | 'warning' | 'neutral' {
  if (phase === 'baseline') return 'info'
  if (phase === 'warmup') return 'warning'
  return 'neutral'
}

interface RequestMobileItemProps {
  readonly request: RunSample
  readonly labels: MeasurementLabels
}

function RequestMobileItem(props: RequestMobileItemProps) {
  const { request, labels } = props
  const speedLoss = speedLossRatio(request.generationSpeed, request.expectedGenerationSpeed)
  const totalLoss = gatewayTotalLossMs(request)
  const resultCode = request.ok
    ? `HTTP ${request.statusCode ?? '—'}`
    : request.errorCode ?? `HTTP ${request.statusCode ?? '—'}`

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{request.sequence + 1}
            </span>
            <StatusText tone={phaseTone(request.phase)} className="text-ui-xs">
              {phaseLabel(request.phase)}
            </StatusText>
          </div>
          <p className="mt-1 truncate font-mono text-ui-xs text-muted-foreground">
            {request.model ?? '未知模型'}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusText tone={request.ok ? 'success' : 'danger'} className="text-ui-xs">
            {request.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`max-w-36 truncate font-mono text-ui-2xs ${
              request.ok ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={resultCode}
          >
            {resultCode}
          </span>
        </div>
      </div>

      {request.protocol === null ? null : (
        <ProtocolReference
          protocol={request.protocol}
          fields={[
            { label: '请求路径', value: request.path, mono: true },
            { label: '响应方式', value: request.streaming ? 'SSE 流式' : 'JSON 非流式' },
          ]}
        />
      )}

      <MobileMetricGrid>
        {request.phase === 'baseline' ? (
          <MobileMetric
            label="基础延迟"
            value={formatMs(request.latencyMs)}
            detail={`总耗时 ${formatMs(request.totalMs)}`}
            mono
          />
        ) : (
          <MobileMetric
            label="网关额外延迟"
            value={formatMs(request.gatewayLatencyMs)}
            detail={`实测 ${formatMs(request.latencyMs)} · 基础 ${formatMs(request.baselineLatencyMs)}`}
            mono
          />
        )}
        {request.phase === 'baseline' ? (
          <MobileMetric
            label="生成速度"
            value={formatSpeed(request.generationSpeed, labels.speedUnit)}
            mono
          />
        ) : (
          <MobileMetric
            label="速度折损"
            value={speedLoss === null ? '—' : formatPercent(speedLoss)}
            detail={speedLoss === null
              ? `生成速度 ${labels.speedUnit}`
              : `${formatNumber(request.generationSpeed, 1)} / ${formatNumber(request.expectedGenerationSpeed, 1)} ${labels.speedUnit}`}
            mono
          />
        )}
        <MobileMetric
          label={request.phase === 'baseline' ? '总耗时' : '额外总耗时'}
          value={request.phase === 'baseline'
            ? formatMs(request.totalMs)
            : totalLoss === null
              ? '—'
              : formatMs(totalLoss)}
          detail={request.phase === 'baseline' || totalLoss === null
            ? undefined
            : `总耗时 ${formatMs(request.totalMs)}`}
          mono
        />
        <MobileMetric
          label="请求 → 响应"
          value={`${formatBytes(request.requestBytes)} → ${formatBytes(request.responseBytes)}`}
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {formatDate(request.startedTime)}
        </span>
        {request.details === null ? (
          <span className="text-ui-2xs text-muted-foreground">无附加详情</span>
        ) : (
          <div className="w-24 max-w-24">
            <JsonValueTag
              value={request.details}
              label="请求详情"
              description="该条测试请求的完整附加信息"
              maxLength={16}
            />
          </div>
        )}
      </MobileListFooter>
    </article>
  )
}

export function ReportRequestTable(props: ReportRequestTableProps) {
  const { requests, totalCount, loading } = props

  const columns: readonly DataTableColumn<RunSample>[] = [
    {
      key: 'request',
      header: '请求',
      minWidth: 110,
      sortValue: (row) => row.offsetMs,
      filterValue: (row) => `${phaseLabel(row.phase)} #${row.sequence + 1} ${row.method} ${row.path}`,
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
          <span className="w-6 shrink-0 text-right font-mono text-ui-xs tabular-nums text-muted-foreground">
            #{row.sequence + 1}
          </span>
          <StatusText tone={phaseTone(row.phase)}>{phaseLabel(row.phase)}</StatusText>
        </div>
      ),
    },
    {
      key: 'concurrency',
      header: '并发',
      align: 'right',
      minWidth: 64,
      defaultHidden: true,
      sortValue: (row) => row.concurrency ?? -1,
      filterValue: (row) => row.concurrency?.toString() ?? '',
      cell: (row) => row.concurrency === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <span className="font-mono text-ui-sm tabular-nums text-foreground">
              {row.concurrency}
            </span>
          ),
    },
    {
      key: 'model',
      header: '模型',
      minWidth: 168,
      defaultHidden: true,
      sortValue: (row) => row.model ?? '',
      filterValue: (row) => row.model ?? '',
      cell: (row) => (
        <span className="block max-w-[220px] truncate font-medium" title={row.model ?? undefined}>
          {row.model ?? '—'}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 184,
      defaultHidden: true,
      sortValue: (row) => row.protocol ?? '',
      filterValue: (row) => row.protocol ?? '',
      cell: (row) => row.protocol === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <ProtocolReference
              protocol={row.protocol}
              fields={[
                { label: '请求路径', value: row.path, mono: true },
                { label: '响应方式', value: row.streaming ? 'SSE 流式' : 'JSON 非流式' },
                { label: '请求大小', value: formatBytes(row.requestBytes) },
                { label: '响应大小', value: formatBytes(row.responseBytes) },
              ]}
            />
          ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 108,
      sortValue: (row) => row.ok ? '1' : '0',
      filterValue: (row) => `${row.ok ? '成功' : '失败'} ${row.statusCode ?? ''}`.trim(),
      cell: (row) => (
        <div className="flex min-w-0 flex-col items-start gap-0.5 whitespace-nowrap">
          <StatusText tone={row.ok ? 'success' : 'danger'}>
            {row.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`max-w-44 truncate font-mono text-ui-2xs ${
              row.ok ? 'text-muted-foreground' : 'text-(--cf-danger)'
            }`}
            title={row.ok
              ? `HTTP ${row.statusCode ?? '—'}`
              : row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`}
          >
            {row.ok
              ? `HTTP ${row.statusCode ?? '—'}`
              : row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`}
          </span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: '网关额外延迟',
      align: 'right',
      minWidth: 160,
      sortValue: (row) => row.gatewayLatencyMs,
      filterValue: (row) => [
        formatMs(row.latencyMs),
        formatMs(row.baselineLatencyMs),
        formatMs(row.gatewayLatencyMs),
      ].join(' '),
      cell: (row) => row.gatewayLatencyMs === null ? (
        <TableMetricCell
          value="—"
          detail={`实测 ${formatMs(row.latencyMs)}`}
          title={row.phase === 'baseline'
            ? '基础探测不计算网关额外延迟'
            : '该请求未获得有效的网关额外延迟'}
        />
      ) : (
        <TableMetricCell
          value={formatMs(row.gatewayLatencyMs)}
          detail={`实测 ${formatMs(row.latencyMs)}`}
          title="网关额外延迟 = 实测延迟 − 模拟耗时 − 基础探测"
          detailTitle={`实测${props.labels.latencyLabel}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '速度折损',
      align: 'right',
      minWidth: 208,
      sortValue: (row) => speedLossRatio(row.generationSpeed, row.expectedGenerationSpeed),
      filterValue: (row) => [
        formatSpeed(row.generationSpeed, props.labels.speedUnit),
        formatSpeed(row.expectedGenerationSpeed, props.labels.speedUnit),
        formatSpeed(row.throughputSpeed, props.labels.speedUnit),
      ].join(' '),
      cell: (row) => {
        const speedLoss = speedLossRatio(
          row.generationSpeed,
          row.expectedGenerationSpeed,
        )
        if (speedLoss === null) {
          return <TableMetricCell value="—" />
        }
        return (
          <TableMetricCell
            value={formatPercent(speedLoss)}
            detail={`${formatNumber(row.generationSpeed, 1)} / ${formatNumber(row.expectedGenerationSpeed, 1)} ${props.labels.speedUnit}`}
            title="根据模拟基准速度与实测生成速度计算"
            detailTitle={`实测 ${formatSpeed(row.generationSpeed, props.labels.speedUnit)} · 模拟基准 ${formatSpeed(row.expectedGenerationSpeed, props.labels.speedUnit)}`}
          />
        )
      },
    },
    {
      key: 'total',
      header: '额外总耗时',
      align: 'right',
      minWidth: 120,
      sortValue: (row) => gatewayTotalLossMs(row),
      filterValue: (row) => `${formatMs(row.totalMs)} ${formatMs(gatewayTotalLossMs(row))}`,
      cell: (row) => {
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
                label="请求详情"
                description="该条测试请求的完整附加信息"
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
      key: 'size',
      header: '请求 / 响应大小',
      align: 'right',
      minWidth: 136,
      defaultHidden: true,
      sortValue: (row) => row.requestBytes + row.responseBytes,
      filterValue: (row) => `${formatBytes(row.requestBytes)} ${formatBytes(row.responseBytes)}`,
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-ui-xs">
          {formatBytes(row.requestBytes)} / {formatBytes(row.responseBytes)}
        </span>
      ),
    },
    {
      key: 'inputUnits',
      header: props.labels.inputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputUnits,
      cell: (row) => <span className="font-mono">{row.inputUnits ?? '-'}</span>,
    },
    {
      key: 'outputUnits',
      header: props.labels.outputLabel,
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
          <span>{formatSpeed(row.expectedGenerationSpeed, props.labels.speedUnit)}</span>
        </div>
      ),
    },
    {
      key: 'time',
      header: '开始时间',
      minWidth: 136,
      defaultHidden: true,
      sortValue: (row) => row.startedTime,
      cell: (row) => (
        <span className="font-mono text-ui-xs text-muted-foreground">
          {formatDate(row.startedTime)}
        </span>
      ),
    },
    {
      key: 'error',
      header: '错误码',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.errorCode ?? '',
      filterValue: (row) => row.errorCode ?? '',
      cell: (row) => row.errorCode === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <span
              className="block max-w-[220px] truncate font-mono text-ui-xs text-destructive"
              title={row.errorCode}
            >
              {row.errorCode}
            </span>
          ),
    },
  ]

  return (
    <DataTable
      storageKey="report-requests-v2"
      title="请求明细"
      description={`共 ${totalCount} 条请求；正式样本重点展示网关额外延迟、速度折损与额外总耗时`}
      columns={columns}
      rows={requests}
      rowKey={(row) => row.id}
      mobile={{
        label: '请求明细',
        renderItem: (request) => (
          <RequestMobileItem request={request} labels={props.labels} />
        ),
      }}
      loading={loading}
      summaryTotal={totalCount}
      empty={(
        <Empty
          icon={<ListTreeIcon />}
          title="还没有请求记录"
          description="任务开始后会先执行基础延迟探测，随后逐条写入预热与正式请求。"
        />
      )}
    />
  )
}
