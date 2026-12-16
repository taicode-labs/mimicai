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
import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'

import { formatOptionalDateTime, formatSpeed } from '@root/format'
import type { MeasurementLabels } from '@root/measurement'

import type { RunSample } from '@root/services/mimicai'

interface ReportRequestTableProps {
  readonly requests: readonly RunSample[]
  readonly totalCount: number
  readonly loading: boolean
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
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

function requestGatewayLatency(request: RunSample): number | null {
  return request.attribution?.gatewayLatencyMs ?? null
}

function requestBaselineMean(request: RunSample): number | null {
  return request.attribution?.baselineMeanMs ?? null
}

function requestPlannedGenerationSpeed(request: RunSample): number | null {
  return request.attribution?.plannedGenerationSpeed ?? null
}

function requestPlannedLatency(request: RunSample): number | null {
  return request.attribution?.plannedLatencyMs ?? null
}

interface RequestMobileItemProps {
  readonly request: RunSample
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
}

function RequestMobileItem(props: RequestMobileItemProps) {
  const { request, labels, protocolTitle } = props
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

      <div className="flex min-w-0">
        <ObservedRequestReference
          ariaLabel={`查看${phaseLabel(request.phase)}第 ${request.sequence + 1} 条请求的请求配置`}
          protocol={request.protocol}
          protocolTitle={protocolTitle}
          method={request.method}
          path={request.path}
          streaming={request.streaming}
          requestBytes={request.requestBytes}
          responseBytes={request.responseBytes}
        />
      </div>

      <MobileMetricGrid>
        {request.phase === 'baseline' ? (
          <MobileMetric
            label="基础延迟"
            value={formatMs(request.latencyMs)}
            mono
          />
        ) : (
          <MobileMetric
            label="网关额外延迟"
            value={formatMs(requestGatewayLatency(request))}
            detail={`实测 ${formatMs(request.latencyMs)} · 基础 ${formatMs(requestBaselineMean(request))}`}
            mono
          />
        )}
        <MobileMetric
          label="生成速度"
          value={formatSpeed(request.generationSpeed, labels.speedUnit)}
          detail={request.phase === 'baseline' || requestPlannedGenerationSpeed(request) === null
            ? undefined
            : `模拟基准 ${formatSpeed(requestPlannedGenerationSpeed(request), labels.speedUnit)}`}
          mono
        />
        <MobileMetric
          label="吞吐速度"
          value={formatSpeed(request.throughputSpeed, labels.speedUnit)}
          mono
        />
        <MobileMetric
          label="总耗时"
          value={formatMs(request.totalDurationMs)}
          mono
        />
        <MobileMetric
          label="请求 → 响应"
          value={`${formatBytes(request.requestBytes)} → ${formatBytes(request.responseBytes)}`}
          wide
          mono
        />
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate font-mono text-ui-2xs text-muted-foreground">
          {formatOptionalDateTime(request.startedTime)}
        </span>
        {request.details === null ? (
          <span className="text-ui-2xs text-muted-foreground">无附加详情</span>
        ) : (
          <div className="w-24 max-w-24">
            <JsonPayloadReference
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
  const { requests, totalCount, loading, protocolTitle } = props

  const columns: readonly DataTableColumn<RunSample>[] = [
    {
      key: 'request',
      header: '请求',
      minWidth: 168,
      sortValue: (row) => row.offsetMs,
      filterValue: (row) => `${phaseLabel(row.phase)} #${row.sequence + 1} ${row.method} ${row.path}`,
      cell: (row) => (
        <div className="flex min-w-0 max-w-[168px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
            <span className="w-6 shrink-0 text-right font-mono text-ui-xs tabular-nums text-muted-foreground">
              #{row.sequence + 1}
            </span>
            <StatusText tone={phaseTone(row.phase)}>{phaseLabel(row.phase)}</StatusText>
          </div>
          <ObservedRequestReference
            ariaLabel={`查看${phaseLabel(row.phase)}第 ${row.sequence + 1} 条请求的请求配置`}
            protocol={row.protocol}
            protocolTitle={row.protocol === null ? null : protocolTitle}
            method={row.method}
            path={row.path}
            streaming={row.streaming}
            requestBytes={row.requestBytes}
            responseBytes={row.responseBytes}
          />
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
      key: 'protocol',
      header: '协议',
      minWidth: 184,
      defaultHidden: true,
      sortValue: (row) => row.protocol ?? '',
      filterValue: (row) => [
        row.protocol ?? '',
        row.protocol === null ? '' : protocolTitle ?? '',
      ].join(' '),
      cell: (row) => row.protocol === null
        ? <span className="text-muted-foreground">—</span>
        : (
            <ProtocolReference
              protocol={row.protocol}
              label={protocolTitle}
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
        <div className="flex min-w-0 max-w-[108px] flex-col items-start gap-0.5 whitespace-nowrap">
          <StatusText tone={row.ok ? 'success' : 'danger'}>
            {row.ok ? '成功' : '失败'}
          </StatusText>
          <span
            className={`block max-w-full truncate font-mono text-ui-2xs ${
              row.ok ? 'text-muted-foreground' : 'text-destructive'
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
      minWidth: 152,
      sortValue: (row) => requestGatewayLatency(row),
      filterValue: (row) => [
        formatMs(row.latencyMs),
        formatMs(requestBaselineMean(row)),
        formatMs(requestGatewayLatency(row)),
      ].join(' '),
      cell: (row) => requestGatewayLatency(row) === null ? (
        <TableMetricCell
          value="—"
          detail={`实测 ${formatMs(row.latencyMs)}`}
          title={row.phase === 'baseline'
            ? '基础探测不计算网关额外延迟'
            : '该请求未获得有效的网关额外延迟'}
        />
      ) : (
        <TableMetricCell
          value={formatMs(requestGatewayLatency(row))}
          detail={`实测 ${formatMs(row.latencyMs)}`}
          title="服务端返回的网关额外延迟；已扣除模拟耗时与基础探测"
          detailTitle={`实测${props.labels.latencyLabel}`}
        />
      ),
    },
    {
      key: 'speed',
      header: '生成速度',
      align: 'right',
      minWidth: 150,
      sortValue: (row) => row.generationSpeed,
      filterValue: (row) => [
        formatSpeed(row.generationSpeed, props.labels.speedUnit),
        formatSpeed(requestPlannedGenerationSpeed(row), props.labels.speedUnit),
      ].join(' '),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.generationSpeed, props.labels.speedUnit)}
          detail={row.phase === 'baseline' || requestPlannedGenerationSpeed(row) === null
            ? undefined
            : `基准 ${formatSpeed(requestPlannedGenerationSpeed(row), props.labels.speedUnit)}`}
          title={row.phase === 'baseline'
            ? '基础探测不计算生成速度'
            : '本次请求的实测生成速度'}
          detailTitle="模拟基准生成速度"
        />
      ),
    },
    {
      key: 'throughputSpeed',
      header: '吞吐速度',
      align: 'right',
      minWidth: 126,
      sortValue: (row) => row.throughputSpeed,
      filterValue: (row) => formatSpeed(row.throughputSpeed, props.labels.speedUnit),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.throughputSpeed, props.labels.speedUnit)}
          title={row.phase === 'baseline'
            ? '基础探测不计算吞吐速度'
            : '本次请求的实测吞吐速度'}
        />
      ),
    },
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 100,
      sortValue: (row) => row.totalDurationMs,
      filterValue: (row) => formatMs(row.totalDurationMs),
      cell: (row) => <TableMetricCell value={formatMs(row.totalDurationMs)} />,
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
              <JsonPayloadReference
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
      header: '模拟基准延迟 / 速度',
      align: 'right',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => requestPlannedLatency(row),
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          <span>{formatMs(requestPlannedLatency(row))}</span>
          <span>{formatSpeed(requestPlannedGenerationSpeed(row), props.labels.speedUnit)}</span>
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
          {formatOptionalDateTime(row.startedTime)}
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
      storageKey="report-requests-v4"
      title="请求明细"
      description={`共 ${totalCount} 条请求；展示阶段、结果、网关额外延迟、生成与吞吐速度及总耗时`}
      columns={columns}
      rows={requests}
      rowKey={(row) => row.id}
      mobile={{
        label: '请求明细',
        renderItem: (request) => (
          <RequestMobileItem
            request={request}
            labels={props.labels}
            protocolTitle={request.protocol === null ? null : protocolTitle}
          />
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
