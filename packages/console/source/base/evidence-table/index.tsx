import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import {
  ChevronRightIcon,
  ListTreeIcon,
  XIcon,
} from 'lucide-react'

import {
  Empty,
  StatusText,
} from '@taicode/common-web/components'
import { JsonView } from '@taicode/common-web/components/json-view/lazy'
import {
  Button,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  TableRow,
} from '@taicode/common-web/ui'
import { formatDateTime } from '@taicode/common-base/datetime'
import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'

import {
  DataTable,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
  type DataTableRowRenderProps,
} from '@root/base/data-table'
import { ProtocolLogo } from '@root/base/protocol-logo'
import { formatSpeed } from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  validityLabel,
  validityTone,
  type MeasurementLabels,
} from '@root/measurement'

export interface EvidenceAttribution {
  readonly unitKey: string
  readonly plannedLatencyMilliseconds: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly baselineMeanMilliseconds: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly planAssociationValid: boolean
  readonly validity: 'valid' | 'degraded' | 'invalid'
  readonly validityReasons: readonly {
    readonly code: string
    readonly severity: 'warning' | 'error'
    readonly message: string
  }[]
  readonly methodologyVersion: string
}

export interface EvidenceRecord {
  readonly id: string
  readonly phase: 'baseline' | 'warmup' | 'formal' | 'monitor'
  readonly sequence: number
  readonly startedTime: string
  readonly method: string
  readonly path: string
  readonly protocol: string | null
  readonly model: string | null
  readonly streaming: boolean
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly succeeded: boolean
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly concurrency?: number | null
  readonly errorCode: string | null
  readonly attribution: EvidenceAttribution | null
  readonly details: Readonly<Record<string, unknown>> | null
}

interface EvidenceTableProps {
  readonly rows: readonly EvidenceRecord[]
  readonly totalCount: number
  readonly storageKey: string
  readonly loading: boolean
  readonly baselineMode: boolean
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly mobileLabel: string
  readonly emptyTitle: string
  readonly emptyDescription: string
}

interface EvidenceMobileItemProps {
  readonly row: EvidenceRecord
  readonly baselineMode: boolean
  readonly onOpen: (row: EvidenceRecord) => void
}

interface EvidenceDrawerProps {
  readonly row: EvidenceRecord | null
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly onOpenChange: (open: boolean) => void
}

interface DetailValueProps {
  readonly label: string
  readonly children: ReactNode
  readonly mono?: boolean
  readonly wide?: boolean
}

interface EvidenceMetricProps {
  readonly label: string
  readonly value: string
  readonly detail?: string
}

type EvidenceOpenHandler = (row: EvidenceRecord) => void

const EvidenceOpenContext = createContext<EvidenceOpenHandler>(() => undefined)

function phaseLabel(phase: EvidenceRecord['phase']): string {
  if (phase === 'baseline') return '基础探测'
  if (phase === 'warmup') return '预热'
  if (phase === 'monitor') return '监控'
  return '正式'
}

function phaseTone(phase: EvidenceRecord['phase']): 'info' | 'warning' | 'neutral' {
  if (phase === 'baseline') return 'info'
  if (phase === 'warmup') return 'warning'
  if (phase === 'monitor') return 'info'
  return 'neutral'
}

function resultCode(row: EvidenceRecord): string {
  if (row.succeeded) return `HTTP ${row.statusCode ?? '—'}`
  return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
}

function usableAttribution(row: EvidenceRecord): EvidenceAttribution | null {
  const attribution = row.attribution
  if (attribution === null || !row.succeeded) return null
  if (!attribution.planAssociationValid || attribution.validity === 'invalid') return null
  return attribution
}

function attributionUnavailableReason(row: EvidenceRecord): string | null {
  if (row.phase === 'baseline') return null
  if (!row.succeeded) return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
  if (row.attribution === null) return '缺少模拟基准关联'
  if (!row.attribution.planAssociationValid) return '模拟计划与请求关联无效'
  if (row.attribution.validity === 'invalid') {
    const reason = row.attribution.validityReasons.find((item) => item.severity === 'error')
      ?? row.attribution.validityReasons[0]
    return reason?.message ?? '损耗归因无效'
  }
  return null
}

function attributionDetail(row: EvidenceRecord): string | null {
  const attribution = usableAttribution(row)
  if (attribution?.validity === 'degraded') return '归属降级'
  return null
}

function latencyCell(row: EvidenceRecord, baselineMode: boolean): ReactNode {
  if (baselineMode) {
    return (
      <TableMetricCell
        value={formatMs(row.latencyMilliseconds)}
        title="基础探测的实际响应延迟"
      />
    )
  }

  const attribution = usableAttribution(row)
  const unavailable = attributionUnavailableReason(row)
  const degraded = attributionDetail(row)
  if (attribution === null || attribution.gatewayLatencyMilliseconds === null) {
    return (
      <TableMetricCell
        value="—"
        detail={unavailable ?? '未获得有效的网关额外延迟'}
        title="有效请求才会展示服务端归因结果"
      />
    )
  }

  return (
    <TableMetricCell
      value={formatSignedMilliseconds(attribution.gatewayLatencyMilliseconds)}
      detail={[
        degraded,
        `实测 ${formatMs(row.latencyMilliseconds)}`,
      ].filter((item): item is string => item !== null).join(' · ')}
      title="服务端计算的网关额外延迟；已扣除模拟耗时与基础探测"
    />
  )
}

function speedLossCell(row: EvidenceRecord, estimate: number | null | undefined, description: string): ReactNode {
  const attribution = usableAttribution(row)
  const unavailable = attributionUnavailableReason(row)
  if (attribution === null || estimate === null || estimate === undefined) {
    return (
      <TableMetricCell
        value="—"
        detail={unavailable ?? '暂无有效速度损失'}
        title={description}
      />
    )
  }

  return (
    <TableMetricCell
      value={formatSignedRatio(estimate)}
      detail={attributionDetail(row) ?? '相对模拟基准'}
      title={description}
    />
  )
}

function EvidenceMobileItem(props: EvidenceMobileItemProps) {
  const { row, baselineMode } = props
  const attribution = usableAttribution(row)
  const unavailable = attributionUnavailableReason(row)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{row.sequence + 1}
            </span>
            <StatusText tone={phaseTone(row.phase)}>
              {phaseLabel(row.phase)}
            </StatusText>
          </div>
          <span className="mt-1 block truncate font-mono text-ui-2xs text-muted-foreground">
            {formatDateTime(row.startedTime)}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusText tone={row.succeeded ? 'success' : 'danger'}>
            {row.succeeded ? '成功' : '失败'}
          </StatusText>
          <span
            className={`max-w-36 truncate font-mono text-ui-2xs ${
              row.succeeded ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={resultCode(row)}
          >
            {resultCode(row)}
          </span>
        </div>
      </div>

      <MobileMetricGrid>
        {baselineMode ? (
          <>
            <MobileMetric
              label="基础延迟"
              value={formatMs(row.latencyMilliseconds)}
              mono
            />
            <MobileMetric
              label="总耗时"
              value={formatMs(row.totalDurationMilliseconds)}
              mono
            />
          </>
        ) : (
          <>
            <MobileMetric
              label="网关额外延迟"
      value={formatSignedMilliseconds(attribution?.gatewayLatencyMilliseconds)}
              detail={attribution === null
                ? unavailable ?? '未获得有效归因'
                : `实测 ${formatMs(row.latencyMilliseconds)}`}
              mono
            />
            <MobileMetric
              label="生成速度损失"
              value={formatSignedRatio(attribution?.generationSpeedLoss)}
              detail={attribution === null
                ? unavailable ?? '暂无有效速度损失'
                : attributionDetail(row) ?? '相对模拟基准'}
              mono
            />
            <MobileMetric
              label="吞吐速度损失"
              value={formatSignedRatio(attribution?.throughputSpeedLoss)}
              detail={attribution === null
                ? unavailable ?? '暂无有效速度损失'
                : attributionDetail(row) ?? '相对模拟基准'}
              mono
            />
            <MobileMetric
              label="总耗时"
              value={formatMs(row.totalDurationMilliseconds)}
              mono
            />
          </>
        )}
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {row.path}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => props.onOpen(row)}
        >
          完整证据
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </MobileListFooter>
    </article>
  )
}

function DetailValue(props: DetailValueProps) {
  return (
    <div className={props.wide ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
      <dt className="text-ui-2xs text-muted-foreground">{props.label}</dt>
      <dd
        className={`mt-1 break-words text-ui-xs text-foreground ${
          props.mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {props.children}
      </dd>
    </div>
  )
}

function EvidenceMetric(props: EvidenceMetricProps) {
  return (
    <div className="min-w-0 border-t border-(--cf-line) pt-3">
      <div className="text-ui-2xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 truncate font-mono text-[18px] leading-6 font-semibold tabular-nums text-foreground">
        {props.value}
      </div>
      {props.detail === undefined ? null : (
        <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">
          {props.detail}
        </div>
      )}
    </div>
  )
}

function EvidenceDrawer(props: EvidenceDrawerProps) {
  const { row, labels } = props
  const attribution = row === null ? null : usableAttribution(row)
  const unavailable = row === null ? null : attributionUnavailableReason(row)
  const rawAttribution = row?.attribution ?? null
  const protocolDisplay = props.protocolTitle ?? row?.protocol ?? '—'

  return (
    <Sheet open={row !== null} onOpenChange={props.onOpenChange}>
      <SheetContent
        side="right"
        size="xl"
        showCloseButton={false}
        className="gap-0 overflow-hidden p-0"
      >
        {row === null ? null : (
          <>
            <SheetHeader className="border-b border-(--cf-line) px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <SheetTitle>
                      {phaseLabel(row.phase)} #{row.sequence + 1}
                    </SheetTitle>
                    <StatusText tone={row.succeeded ? 'success' : 'danger'}>
                      {row.succeeded ? '成功' : '失败'}
                    </StatusText>
                    {row.phase === 'baseline' ? null : attribution === null ? (
                      <StatusText tone="danger">归因不可用</StatusText>
                    ) : (
                      <StatusText tone={validityTone(attribution.validity)}>
                        归属{validityLabel(attribution.validity)}
                      </StatusText>
                    )}
                  </div>
                  <SheetDescription className="mt-1 font-mono">
                    {formatDateTime(row.startedTime)}
                    {' · '}
                    {resultCode(row)}
                  </SheetDescription>
                </div>
                <SheetClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="关闭请求详情"
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </SheetClose>
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
              <section>
                <h3 className="text-ui-xs font-semibold text-foreground">损耗结论</h3>
                <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4">
                  {row.phase === 'baseline' ? (
                    <>
                      <EvidenceMetric
                        label="基础延迟"
                        value={formatMs(row.latencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="总耗时"
                        value={formatMs(row.totalDurationMilliseconds)}
                      />
                    </>
                  ) : (
                    <>
                      <EvidenceMetric
                        label="网关额外延迟"
                        value={formatSignedMilliseconds(attribution?.gatewayLatencyMilliseconds)}
                        detail={attribution === null
                          ? unavailable ?? '未获得有效归因'
                          : `实测 ${formatMs(row.latencyMilliseconds)}`}
                      />
                      <EvidenceMetric
                        label="生成速度损失"
                        value={formatSignedRatio(attribution?.generationSpeedLoss)}
                        detail={attribution === null ? unavailable ?? '暂无有效样本' : '相对模拟基准'}
                      />
                      <EvidenceMetric
                        label="吞吐速度损失"
                        value={formatSignedRatio(attribution?.throughputSpeedLoss)}
                        detail={attribution === null ? unavailable ?? '暂无有效样本' : '相对模拟基准'}
                      />
                      <EvidenceMetric
                        label="总耗时"
                        value={formatMs(row.totalDurationMilliseconds)}
                      />
                    </>
                  )}
                </div>
                {row.phase !== 'baseline' && unavailable !== null ? (
                  <p className="mt-3 border-l-2 border-destructive/60 pl-2.5 text-ui-xs leading-5 text-muted-foreground">
                    {unavailable}
                  </p>
                ) : null}
              </section>

              <section>
                <h3 className="text-ui-xs font-semibold text-foreground">请求信息</h3>
                <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  <DetailValue label="协议">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <ProtocolLogo
                        iconKey={props.protocolIconKey}
                        className="size-3.5 shrink-0"
                      />
                      <span className="min-w-0 truncate">{protocolDisplay}</span>
                    </span>
                  </DetailValue>
                  <DetailValue label="模型" mono>{row.model ?? '—'}</DetailValue>
                  <DetailValue label="响应方式">
                    {row.streaming ? 'SSE 流式' : 'JSON 非流式'}
                  </DetailValue>
                  <DetailValue label="请求方法" mono>{row.method}</DetailValue>
                  <DetailValue label="请求路径" mono wide>{row.path}</DetailValue>
                  {row.concurrency === null || row.concurrency === undefined ? null : (
                    <DetailValue label="并发" mono>{row.concurrency}</DetailValue>
                  )}
                  <DetailValue label="请求大小" mono>
                    {formatBytes(row.requestBytes)}
                  </DetailValue>
                  <DetailValue label="响应大小" mono>
                    {formatBytes(row.responseBytes)}
                  </DetailValue>
                  <DetailValue label="错误码" mono>
                    {row.succeeded ? '—' : resultCode(row)}
                  </DetailValue>
                </dl>
              </section>

              <section>
                <h3 className="text-ui-xs font-semibold text-foreground">观测与模拟基准</h3>
                <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  <DetailValue label={`实际${labels.latencyLabel}`} mono>
                    {formatMs(row.latencyMilliseconds)}
                  </DetailValue>
                  <DetailValue label="基础探测均值" mono>
                    {formatMs(rawAttribution?.baselineMeanMilliseconds)}
                  </DetailValue>
                  <DetailValue label="模拟基准延迟" mono>
                    {formatMs(rawAttribution?.plannedLatencyMilliseconds)}
                  </DetailValue>
                  <DetailValue label="总耗时" mono>
                    {formatMs(row.totalDurationMilliseconds)}
                  </DetailValue>
                  <DetailValue label="实测生成速度" mono>
                    {formatSpeed(row.generationSpeed, labels.speedUnit)}
                  </DetailValue>
                  <DetailValue label="模拟基准生成速度" mono>
                    {formatSpeed(rawAttribution?.plannedGenerationSpeed, labels.speedUnit)}
                  </DetailValue>
                  <DetailValue label="实测吞吐速度" mono>
                    {formatSpeed(row.throughputSpeed, labels.speedUnit)}
                  </DetailValue>
                  <DetailValue label="模拟基准吞吐速度" mono>
                    {formatSpeed(rawAttribution?.plannedThroughputSpeed, labels.speedUnit)}
                  </DetailValue>
                  <DetailValue label={labels.inputLabel} mono>
                    {row.inputUnits ?? '—'}
                  </DetailValue>
                  <DetailValue label={labels.outputLabel} mono>
                    {row.outputUnits ?? '—'}
                  </DetailValue>
                </dl>
              </section>

              {rawAttribution === null ? null : (
                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">归因依据</h3>
                  <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    <DetailValue label="实验单元" mono>{rawAttribution.unitKey}</DetailValue>
                    <DetailValue label="计划关联">
                      {rawAttribution.planAssociationValid ? '有效' : '无效'}
                    </DetailValue>
                    <DetailValue label="归因方法版本" mono>
                      {rawAttribution.methodologyVersion}
                    </DetailValue>
                    <DetailValue label="归属状态">
                      <StatusText tone={validityTone(rawAttribution.validity)}>
                        {validityLabel(rawAttribution.validity)}
                      </StatusText>
                    </DetailValue>
                    {rawAttribution.validityReasons.length === 0 ? null : (
                      <DetailValue label="原因说明" wide>
                        {rawAttribution.validityReasons.map((reason) => reason.message).join('；')}
                      </DetailValue>
                    )}
                  </dl>
                </section>
              )}

              {row.details === null ? null : (
                <section>
                  <h3 className="mb-2 text-ui-xs font-semibold text-foreground">附加详情</h3>
                  <JsonView
                    value={row.details}
                    readonly
                    className="h-[min(22rem,42dvh)]"
                    minHeight={140}
                  />
                </section>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function EvidenceTableRow(props: DataTableRowRenderProps<EvidenceRecord>) {
  const open = useContext(EvidenceOpenContext)
  const { row, columns, renderCell, selectionCell, className } = props

  return (
    <TableRow
      className={`${className} cursor-pointer transition-colors hover:bg-(--cf-surface-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}
      tabIndex={0}
      aria-label={`查看${phaseLabel(row.phase)}第 ${row.sequence + 1} 条证据`}
      onClick={() => open(row)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        open(row)
      }}
    >
      {selectionCell}
      {columns.map((column) => renderCell(column))}
    </TableRow>
  )
}

function buildColumns(baselineMode: boolean, labels: MeasurementLabels, protocolTitle?: string | null): readonly DataTableColumn<EvidenceRecord>[] {
  const columns: DataTableColumn<EvidenceRecord>[] = [
    {
      key: 'request',
      header: '请求',
      minWidth: 176,
      sortValue: (row) => row.startedTime,
      filterValue: (row) => [
        phaseLabel(row.phase),
        `#${row.sequence + 1}`,
        formatDateTime(row.startedTime),
        row.method,
        row.path,
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[196px] flex-col items-start gap-0.5">
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
            <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{row.sequence + 1}
            </span>
            <StatusText tone={phaseTone(row.phase)}>
              {phaseLabel(row.phase)}
            </StatusText>
          </div>
          <span className="block max-w-full truncate font-mono text-ui-2xs text-muted-foreground">
            {formatDateTime(row.startedTime)}
          </span>
        </div>
      ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 112,
      sortValue: (row) => row.succeeded ? `1:${row.statusCode ?? ''}` : `0:${row.errorCode ?? ''}`,
      filterValue: (row) => [
        row.succeeded ? '成功' : '失败',
        row.statusCode ?? '',
        row.errorCode ?? '',
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 max-w-[112px] flex-col items-start gap-0.5 whitespace-nowrap">
          <StatusText tone={row.succeeded ? 'success' : 'danger'}>
            {row.succeeded ? '成功' : '失败'}
          </StatusText>
          <span
            className={`block max-w-full truncate font-mono text-ui-2xs ${
              row.succeeded ? 'text-muted-foreground' : 'text-destructive'
            }`}
            title={resultCode(row)}
          >
            {resultCode(row)}
          </span>
        </div>
      ),
    },
    {
      key: 'latency',
      header: baselineMode ? '基础延迟' : '网关额外延迟',
      align: 'right',
      minWidth: baselineMode ? 128 : 154,
      sortValue: (row) => baselineMode
        ? row.latencyMilliseconds
        : usableAttribution(row)?.gatewayLatencyMilliseconds ?? null,
      filterValue: (row) => [
        formatMs(row.latencyMilliseconds),
        formatSignedMilliseconds(usableAttribution(row)?.gatewayLatencyMilliseconds),
        formatMs(usableAttribution(row)?.baselineMeanMilliseconds),
      ].join(' '),
      cell: (row) => latencyCell(row, baselineMode),
    },
  ]

  if (!baselineMode) {
    columns.push(
      {
        key: 'generationSpeedLoss',
        header: '生成速度损失',
        align: 'right',
        minWidth: 140,
        sortValue: (row) => usableAttribution(row)?.generationSpeedLoss ?? null,
        filterValue: (row) => formatSignedRatio(usableAttribution(row)?.generationSpeedLoss),
        cell: (row) => speedLossCell(
          row,
          usableAttribution(row)?.generationSpeedLoss,
          '生成速度相对模拟基准的带符号损失；负值表示速度提升',
        ),
      },
      {
        key: 'throughputSpeedLoss',
        header: '吞吐速度损失',
        align: 'right',
        minWidth: 140,
        sortValue: (row) => usableAttribution(row)?.throughputSpeedLoss ?? null,
        filterValue: (row) => formatSignedRatio(usableAttribution(row)?.throughputSpeedLoss),
        cell: (row) => speedLossCell(
          row,
          usableAttribution(row)?.throughputSpeedLoss,
          '吞吐速度相对模拟基准的带符号损失；负值表示速度提升',
        ),
      },
    )
  }

  columns.push(
    {
      key: 'total',
      header: '总耗时',
      align: 'right',
      minWidth: 98,
      sortValue: (row) => row.totalDurationMilliseconds,
      filterValue: (row) => formatMs(row.totalDurationMilliseconds),
      cell: (row) => <TableMetricCell value={formatMs(row.totalDurationMilliseconds)} />,
    },
    {
      key: 'concurrency',
      header: '并发',
      align: 'right',
      minWidth: 68,
      defaultHidden: true,
      sortValue: (row) => row.concurrency ?? null,
      filterValue: (row) => row.concurrency?.toString() ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs tabular-nums">
          {row.concurrency ?? '—'}
        </span>
      ),
    },
    {
      key: 'protocol',
      header: '协议',
      minWidth: 150,
      defaultHidden: true,
      sortValue: (row) => row.protocol ?? '',
      filterValue: (row) => [
        row.protocol ?? '',
        protocolTitle ?? '',
      ].join(' '),
      cell: (row) => (
        <span className="block max-w-[220px] truncate text-ui-xs">
          {protocolTitle ?? row.protocol ?? '—'}
        </span>
      ),
    },
    {
      key: 'path',
      header: '请求路径',
      minWidth: 220,
      defaultHidden: true,
      sortValue: (row) => row.path,
      filterValue: (row) => `${row.method} ${row.path}`,
      cell: (row) => (
        <span
          className="block max-w-[280px] truncate font-mono text-ui-xs"
          title={`${row.method} ${row.path}`}
        >
          {row.method} {row.path}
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
      header: labels.inputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.inputUnits,
      cell: (row) => (
        <span className="font-mono text-ui-xs tabular-nums">
          {row.inputUnits ?? '—'}
        </span>
      ),
    },
    {
      key: 'outputUnits',
      header: labels.outputLabel,
      align: 'right',
      minWidth: 104,
      defaultHidden: true,
      sortValue: (row) => row.outputUnits,
      cell: (row) => (
        <span className="font-mono text-ui-xs tabular-nums">
          {row.outputUnits ?? '—'}
        </span>
      ),
    },
    {
      key: 'rawGeneration',
      header: '实测生成速度',
      align: 'right',
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.generationSpeed,
      filterValue: (row) => formatSpeed(row.generationSpeed, labels.speedUnit),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.generationSpeed, labels.speedUnit)}
          detail="原始观测"
        />
      ),
    },
    {
      key: 'rawThroughput',
      header: '实测吞吐速度',
      align: 'right',
      minWidth: 140,
      defaultHidden: true,
      sortValue: (row) => row.throughputSpeed,
      filterValue: (row) => formatSpeed(row.throughputSpeed, labels.speedUnit),
      cell: (row) => (
        <TableMetricCell
          value={formatSpeed(row.throughputSpeed, labels.speedUnit)}
          detail="原始观测"
        />
      ),
    },
    {
      key: 'expected',
      header: '模拟基准',
      align: 'right',
      minWidth: 154,
      defaultHidden: true,
      sortValue: (row) => row.attribution?.plannedLatencyMilliseconds,
      cell: (row) => (
        <div className="flex flex-col items-end gap-0.5 whitespace-nowrap font-mono text-ui-xs text-muted-foreground">
          <span>{formatMs(row.attribution?.plannedLatencyMilliseconds)}</span>
          <span>{formatSpeed(row.attribution?.plannedGenerationSpeed, labels.speedUnit)}</span>
        </div>
      ),
    },
    {
      key: 'error',
      header: '错误码',
      minWidth: 160,
      defaultHidden: true,
      sortValue: (row) => row.errorCode ?? '',
      filterValue: (row) => row.errorCode ?? '',
      cell: (row) => row.errorCode === null ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span
          className="block max-w-[220px] truncate font-mono text-ui-xs text-destructive"
          title={row.errorCode}
        >
          {row.errorCode}
        </span>
      ),
    },
    {
      key: 'detail',
      header: '详情',
      align: 'right',
      minWidth: 64,
      canHide: false,
      draggable: false,
      pinRight: true,
      cell: () => (
        <span className="inline-flex items-center justify-end text-muted-foreground">
          <ChevronRightIcon className="size-4" aria-hidden="true" />
          <span className="sr-only">查看详情</span>
        </span>
      ),
    },
  )

  return columns
}

export function EvidenceTable(props: EvidenceTableProps) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const open = useCallback((row: EvidenceRecord) => {
    setActiveId(row.id)
  }, [])
  const activeRow = activeId === null
    ? null
    : props.rows.find((row) => row.id === activeId) ?? null
  const columns = buildColumns(
    props.baselineMode,
    props.labels,
    props.protocolTitle,
  )

  return (
    <>
      <EvidenceOpenContext.Provider value={open}>
        <DataTable
          storageKey={props.storageKey}
          columns={columns}
          rows={props.rows}
          rowKey={(row) => row.id}
          rowComponent={EvidenceTableRow}
          mobile={{
            label: props.mobileLabel,
            renderItem: (row) => (
              <EvidenceMobileItem
                row={row}
                baselineMode={props.baselineMode}
                onOpen={open}
              />
            ),
          }}
          loading={props.loading}
          summaryTotal={props.totalCount}
          empty={(
            <Empty
              icon={<ListTreeIcon />}
              title={props.emptyTitle}
              description={props.emptyDescription}
            />
          )}
        />
      </EvidenceOpenContext.Provider>

      <EvidenceDrawer
        row={activeRow}
        labels={props.labels}
        protocolTitle={props.protocolTitle}
        protocolIconKey={props.protocolIconKey}
        onOpenChange={(next) => {
          if (!next) setActiveId(null)
        }}
      />
    </>
  )
}
