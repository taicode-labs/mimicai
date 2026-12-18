import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ChevronRightIcon,
  ListTreeIcon,
  LoaderCircleIcon,
  RotateCwIcon,
  XIcon,
} from 'lucide-react'

import {
  Empty,
  StatusText,
} from '@taicode/common-web/components'
import { JsonView } from '@taicode/common-web/components/json-view/lazy'
import {
  Alert,
  AlertDescription,
  Button,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  TableRow,
} from '@taicode/common-web/ui'
import { getErrorMessage } from '@taicode/common-base/error'
import { formatDateTime } from '@taicode/common-base/datetime'
import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'

import {
  DataTable,
  FilteredEmpty,
  MobileListFooter,
  MobileMetric,
  MobileMetricGrid,
  TableMetricCell,
  type DataTableColumn,
  type DataTableRowRenderProps,
  type DataTableSort,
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

import {
  ValidityReasonList,
} from './validity-reason'
import { validityReasonHeadline } from './validity-reason-copy'

export interface EvidenceAttribution {
  readonly unitKey: string
  readonly comparisonGroupId: string | null
  readonly plannedLatencyMilliseconds: number | null
  readonly plannedGenerationSpeed: number | null
  readonly plannedThroughputSpeed: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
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

export type EvidenceAttributionStatus =
  | 'valid'
  | 'degraded'
  | 'invalid'
  | 'unavailable'
  | 'not_applicable'

export interface EvidenceRecord {
  readonly id: string
  readonly phase: 'probe' | 'warmup' | 'formal' | 'monitor'
  readonly sequence: number
  readonly statusCode: number | null
  readonly succeeded: boolean
  readonly latencyMilliseconds: number | null
  readonly concurrency?: number | null
  readonly errorCode: string | null
  readonly attributionStatus: EvidenceAttributionStatus
  readonly comparisonGroupId?: string | null
  readonly probeEndpoint?: 'gateway' | 'mimicai' | null
  readonly mimicaiServiceLatencyMilliseconds?: number | null
  readonly gatewayEmptyLatencyMilliseconds?: number | null
  readonly gatewayPayloadLatencyMilliseconds?: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly startedTime?: string
  readonly finishedTime?: string
  readonly method?: string
  readonly path?: string
  readonly protocol?: string | null
  readonly model?: string | null
  readonly streaming?: boolean
  readonly requestBytes?: number
  readonly responseBytes?: number
  readonly totalDurationMilliseconds?: number
  readonly inputUnits?: number | null
  readonly outputUnits?: number | null
  readonly generationSpeed?: number | null
  readonly throughputSpeed?: number | null
  readonly attribution?: EvidenceAttribution | null
  readonly details?: Readonly<Record<string, unknown>> | null
}

interface EvidenceTableProps {
  readonly rows: readonly EvidenceRecord[]
  readonly totalCount: number
  readonly storageKey: string
  readonly loading: boolean
  readonly probeMode: boolean
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly mobileLabel: string
  readonly emptyTitle: string
  readonly emptyDescription: string
  readonly showConcurrency?: boolean
  readonly filtering?: boolean
  readonly onClearFilters?: () => void
  readonly sort?: DataTableSort | null
  readonly onSortChange?: (sort: DataTableSort | null) => void
  readonly footer?: ReactNode
  readonly loadDetail?: (row: EvidenceRecord) => Promise<EvidenceRecord>
}

interface EvidenceMobileItemProps {
  readonly row: EvidenceRecord
  readonly probeMode: boolean
  readonly showConcurrency: boolean
  readonly onOpen: (row: EvidenceRecord) => void
}

interface EvidenceActiveState {
  readonly summary: EvidenceRecord
  readonly detail: EvidenceRecord | null
  readonly loading: boolean
  readonly error: unknown
}

interface EvidenceDrawerProps {
  readonly active: EvidenceActiveState | null
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly onOpenChange: (open: boolean) => void
  readonly onRetry: () => void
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

function phaseLabel(row: Pick<EvidenceRecord, 'phase' | 'probeEndpoint'>): string {
  if (row.phase === 'probe') {
    return row.probeEndpoint === 'mimicai' ? '直连探测' : '网关探测'
  }
  if (row.phase === 'warmup') return '预热'
  if (row.phase === 'monitor') return '监控'
  return '正式'
}

function phaseTone(phase: EvidenceRecord['phase']): 'info' | 'warning' | 'neutral' {
  if (phase === 'probe' || phase === 'monitor') return 'info'
  if (phase === 'warmup') return 'warning'
  return 'neutral'
}

function resultCode(row: EvidenceRecord): string {
  if (row.succeeded) return `HTTP ${row.statusCode ?? '—'}`
  return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
}

function attributionStatusLabel(status: EvidenceAttributionStatus): string {
  if (status === 'valid') return '有效'
  if (status === 'degraded') return '归因降级'
  if (status === 'invalid') return '归因无效'
  if (status === 'unavailable') return '无归因'
  return ''
}

function attributionStatusTone(
  status: EvidenceAttributionStatus,
): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'valid') return 'success'
  if (status === 'degraded') return 'warning'
  if (status === 'invalid') return 'danger'
  return 'neutral'
}

function visibleAttributionStatus(row: EvidenceRecord): EvidenceAttributionStatus | null {
  if (row.phase !== 'formal' && row.phase !== 'monitor') return null
  if (!row.succeeded) return null
  if (row.attributionStatus === 'valid' || row.attributionStatus === 'not_applicable') return null
  return row.attributionStatus
}

function isAttributedPhase(row: EvidenceRecord): boolean {
  return row.phase === 'formal' || row.phase === 'monitor'
}

function primarySpeedLoss(row: EvidenceRecord): number | null {
  return row.generationSpeedLoss ?? row.throughputSpeedLoss
}

function speedLossTitle(row: EvidenceRecord): string {
  if (row.phase === 'warmup') return '预热请求不参与网关损耗归因'
  if (row.phase === 'probe') return '空任务探测不计算生成速度与吞吐速度损失'
  if (!row.succeeded) return '失败请求没有可用的速度损失'
  if (primarySpeedLoss(row) === null) return '该请求没有形成可用的速度损失'
  return [
    `主速度损失：${formatSignedRatio(primarySpeedLoss(row))}`,
    `生成速度损失 ${formatSignedRatio(row.generationSpeedLoss)}`,
    `吞吐速度损失 ${formatSignedRatio(row.throughputSpeedLoss)}`,
    '正值表示变慢',
  ].join('；')
}

function attributionUnavailableReason(row: EvidenceRecord): string | null {
  if (!isAttributedPhase(row)) return null
  if (!row.succeeded) return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
  if (row.attributionStatus === 'unavailable') return '该请求没有形成可用的归因结果'
  if (row.attributionStatus === 'invalid') {
    if (row.attribution === null || row.attribution === undefined) return '没有可用的模拟基准对照'
    if (!row.attribution.planAssociationValid) return '模拟计划与请求关联无效'
    const reason = row.attribution.validityReasons.find((item) => item.severity === 'error')
      ?? row.attribution.validityReasons[0]
    return reason === undefined ? '损耗归因无效' : validityReasonHeadline(reason)
  }
  return null
}

function probeDuration(row: EvidenceRecord): number | null {
  return row.totalDurationMilliseconds ?? row.latencyMilliseconds
}

function latencyCell(row: EvidenceRecord, probeMode: boolean): ReactNode {
  if (probeMode || row.phase === 'probe') {
    return (
      <TableMetricCell
        value={formatMs(probeDuration(row))}
        title="空任务探测的完整总耗时；同一对照组的损失公式使用该总耗时"
      />
    )
  }
  if (row.phase === 'warmup') {
    return (
      <TableMetricCell
        value="—"
        title="预热请求不参与网关损耗归因"
      />
    )
  }

  return (
    <TableMetricCell
      value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
      title="网关总损失 = 网关空任务损失 + 网关额外载荷损失；正值表示延迟增加"
    />
  )
}

function speedLossCell(row: EvidenceRecord): ReactNode {
  return (
    <TableMetricCell
      value={formatSignedRatio(primarySpeedLoss(row))}
      title={speedLossTitle(row)}
    />
  )
}

function EvidenceMobileItem(props: EvidenceMobileItemProps) {
  const { row, probeMode, showConcurrency } = props
  const attributionStatus = visibleAttributionStatus(row)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
              #{row.sequence + 1}
            </span>
            {row.phase === 'warmup' || row.phase === 'probe' ? (
              <StatusText tone={phaseTone(row.phase)} size="xs">
                {phaseLabel(row)}
              </StatusText>
            ) : null}
            {attributionStatus === null ? null : (
              <StatusText tone={attributionStatusTone(attributionStatus)} size="xs">
                {attributionStatusLabel(attributionStatus)}
              </StatusText>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusText tone={row.succeeded ? 'success' : 'danger'} size="xs">
            {row.succeeded ? '成功' : '失败'}
          </StatusText>
          {row.succeeded ? null : (
            <span
              className="max-w-36 truncate font-mono text-ui-2xs text-destructive"
              title={resultCode(row)}
            >
              {resultCode(row)}
            </span>
          )}
        </div>
      </div>

      <MobileMetricGrid>
        {probeMode || row.phase === 'probe' ? (
          <MobileMetric
            label="探测总耗时"
            value={formatMs(probeDuration(row))}
            detail={row.probeEndpoint === 'mimicai' ? '直连 MimicAI' : '经目标网关'}
            mono
          />
        ) : row.phase === 'warmup' ? (
          <MobileMetric
            label="响应延迟"
            value={formatMs(row.latencyMilliseconds)}
            detail="预热请求不参与损耗归因"
            mono
          />
        ) : (
          <>
            <MobileMetric
              label="网关总损失"
              value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
              mono
            />
            <MobileMetric
              label="速度损失"
              value={formatSignedRatio(primarySpeedLoss(row))}
              mono
            />
            {showConcurrency ? (
              <MobileMetric
                label="并发"
                value={row.concurrency ?? '—'}
                mono
              />
            ) : null}
          </>
        )}
      </MobileMetricGrid>

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          点击查看完整归因与原始观测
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
  const row = props.active?.detail ?? props.active?.summary ?? null
  const labels = props.labels
  const unavailable = row === null ? null : attributionUnavailableReason(row)
  const rawAttribution = row?.attribution ?? null
  const protocolDisplay = props.protocolTitle ?? row?.protocol ?? '—'
  const attributedPhase = row !== null && isAttributedPhase(row)
  const showAttributedMetrics = attributedPhase
    && row.succeeded
    && (
      row.attributionStatus === 'valid'
      || row.attributionStatus === 'degraded'
    )
  const activeAttributionStatus = row === null ? null : visibleAttributionStatus(row)

  return (
    <Sheet open={props.active !== null} onOpenChange={props.onOpenChange}>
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
                      {phaseLabel(row)} #{row.sequence + 1}
                    </SheetTitle>
                    <StatusText tone={row.succeeded ? 'success' : 'danger'} size="xs">
                      {row.succeeded ? '成功' : '失败'}
                    </StatusText>
                    {activeAttributionStatus === null ? null : (
                      <StatusText
                        tone={attributionStatusTone(activeAttributionStatus)}
                        size="xs"
                      >
                        {attributionStatusLabel(activeAttributionStatus)}
                      </StatusText>
                    )}
                  </div>
                  <SheetDescription className="mt-1 font-mono">
                    {row.startedTime === undefined ? '正在读取请求时间' : formatDateTime(row.startedTime)}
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

            {props.active?.loading === true ? (
              <div className="flex min-h-56 flex-1 items-center justify-center gap-2 text-ui-sm text-muted-foreground">
                <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
                正在读取完整证据
              </div>
            ) : props.active?.error !== null && props.active?.error !== undefined ? (
              <div className="flex min-h-56 flex-1 flex-col items-center justify-center gap-3 px-6">
                <Alert variant="destructive" className="w-full">
                  <AlertDescription>
                    {getErrorMessage(props.active.error)}
                  </AlertDescription>
                </Alert>
                <Button type="button" variant="outline" size="sm" onClick={props.onRetry}>
                  <RotateCwIcon />
                  重新读取
                </Button>
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">损耗结论</h3>
                  {showAttributedMetrics ? (
                    <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
                      <EvidenceMetric
                        label="网关总损失"
                        value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="MimicAI 探测服务损失"
                        value={formatMs(row.mimicaiServiceLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="网关空任务损失"
                        value={formatSignedMilliseconds(row.gatewayEmptyLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="网关额外载荷损失"
                        value={formatSignedMilliseconds(row.gatewayPayloadLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="生成速度损失"
                        value={formatSignedRatio(row.generationSpeedLoss)}
                      />
                      <EvidenceMetric
                        label="吞吐速度损失"
                        value={formatSignedRatio(row.throughputSpeedLoss)}
                      />
                    </div>
                  ) : row.phase === 'probe' ? (
                    <>
                      <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4">
                        <EvidenceMetric
                          label="探测总耗时"
                          value={formatMs(probeDuration(row))}
                        />
                      </div>
                      <p className="mt-3 text-ui-xs leading-5 text-muted-foreground">
                        空任务探测与对应正式请求在同一对照组内并发发送。启动探测只用于启动前预检，不参与单条请求的损失公式。
                      </p>
                    </>
                  ) : row.phase === 'warmup' ? (
                    <>
                      <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4">
                        <EvidenceMetric
                          label={`实际${labels.latencyLabel}`}
                          value={formatMs(row.latencyMilliseconds)}
                        />
                      </div>
                      <p className="mt-3 text-ui-xs leading-5 text-muted-foreground">
                        预热请求用于建立连接与执行上下文，不参与网关损耗归因。
                      </p>
                    </>
                  ) : attributedPhase ? (
                    <p className="mt-3 border-l-2 border-destructive/60 pl-2.5 text-ui-xs leading-5 text-muted-foreground">
                      {unavailable ?? '该请求没有形成可用的损耗结论'}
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
                      {row.streaming === undefined ? '—' : row.streaming ? 'SSE 流式' : 'JSON 非流式'}
                    </DetailValue>
                    {row.phase === 'probe' ? (
                      <DetailValue label="探测链路">
                        {row.probeEndpoint === 'mimicai'
                          ? '直连 MimicAI 空任务'
                          : '经目标网关空任务'}
                      </DetailValue>
                    ) : null}
                    {row.comparisonGroupId === null || row.comparisonGroupId === undefined ? null : (
                      <DetailValue label="对照组">
                        <span className="font-mono">{row.comparisonGroupId}</span>
                      </DetailValue>
                    )}
                    <DetailValue label="请求方法" mono>{row.method ?? '—'}</DetailValue>
                    <DetailValue label="请求路径" mono wide>{row.path ?? '—'}</DetailValue>
                    <DetailValue label="开始时间" mono>
                      {row.startedTime === undefined ? '—' : formatDateTime(row.startedTime)}
                    </DetailValue>
                    <DetailValue label="完成时间" mono>
                      {row.finishedTime === undefined ? '—' : formatDateTime(row.finishedTime)}
                    </DetailValue>
                    {row.concurrency === null || row.concurrency === undefined ? null : (
                      <DetailValue label="并发" mono>{row.concurrency}</DetailValue>
                    )}
                    <DetailValue label="HTTP 状态" mono>{row.statusCode ?? '—'}</DetailValue>
                    <DetailValue label="错误码" mono>
                      {row.succeeded ? '—' : resultCode(row)}
                    </DetailValue>
                    <DetailValue label="请求大小" mono>
                      {formatBytes(row.requestBytes)}
                    </DetailValue>
                    <DetailValue label="响应大小" mono>
                      {formatBytes(row.responseBytes)}
                    </DetailValue>
                  </dl>
                </section>

                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">观测与模拟基准</h3>
                  <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    <DetailValue label={`实际${labels.latencyLabel}`} mono>
                      {formatMs(row.latencyMilliseconds)}
                    </DetailValue>
                    <DetailValue label="总耗时" mono>
                      {formatMs(row.totalDurationMilliseconds)}
                    </DetailValue>
                    <DetailValue label="MimicAI 探测服务损失" mono>
                      {formatMs(rawAttribution?.mimicaiServiceLatencyMilliseconds)}
                    </DetailValue>
                    <DetailValue label="网关空任务损失" mono>
                      {formatSignedMilliseconds(rawAttribution?.gatewayEmptyLatencyMilliseconds)}
                    </DetailValue>
                    <DetailValue label="网关额外载荷损失" mono>
                      {formatSignedMilliseconds(rawAttribution?.gatewayPayloadLatencyMilliseconds)}
                    </DetailValue>
                    <DetailValue label="网关总损失" mono>
                      {formatSignedMilliseconds(rawAttribution?.gatewayLatencyMilliseconds)}
                    </DetailValue>
                    <DetailValue label="模拟基准延迟" mono>
                      {formatMs(rawAttribution?.plannedLatencyMilliseconds)}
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
                      {rawAttribution.comparisonGroupId === null ? null : (
                        <DetailValue label="对照组 ID" mono>
                          {rawAttribution.comparisonGroupId}
                        </DetailValue>
                      )}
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
                          <ValidityReasonList reasons={rawAttribution.validityReasons} />
                        </DetailValue>
                      )}
                    </dl>
                  </section>
                )}

                {row.details === null || row.details === undefined ? null : (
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
            )}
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
      aria-label={`查看${phaseLabel(row)}第 ${row.sequence + 1} 条证据`}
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

function buildColumns(probeMode: boolean, showConcurrency: boolean): readonly DataTableColumn<EvidenceRecord>[] {
  const columns: DataTableColumn<EvidenceRecord>[] = [
    {
      key: 'request',
      header: '请求',
      minWidth: 112,
      sortKey: 'startedTime',
      sortValue: (row) => row.startedTime === undefined ? null : Date.parse(row.startedTime),
      filterValue: (row) => [
        phaseLabel(row),
        `#${row.sequence + 1}`,
        row.startedTime ?? '',
        row.method ?? '',
        row.path ?? '',
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
          <span className="font-mono text-ui-xs font-medium tabular-nums text-foreground">
            #{row.sequence + 1}
          </span>
          {row.phase === 'warmup' || row.phase === 'probe' ? (
            <StatusText tone={phaseTone(row.phase)} size="xs">
              {phaseLabel(row)}
            </StatusText>
          ) : null}
        </div>
      ),
    },
    {
      key: 'result',
      header: '结果',
      minWidth: 176,
      sortValue: (row) => row.succeeded ? `1:${row.statusCode ?? ''}` : `0:${row.errorCode ?? ''}`,
      filterValue: (row) => [
        row.succeeded ? '成功' : '失败',
        row.statusCode ?? '',
        row.errorCode ?? '',
      ].join(' '),
      cell: (row) => {
        const attributionStatus = visibleAttributionStatus(row)
        return (
          <div className="flex min-w-0 max-w-[196px] flex-col items-start gap-0.5 whitespace-nowrap">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <StatusText tone={row.succeeded ? 'success' : 'danger'} size="xs">
                {row.succeeded ? '成功' : '失败'}
              </StatusText>
              {attributionStatus === null ? null : (
                <StatusText
                  tone={attributionStatusTone(attributionStatus)}
                  size="xs"
                >
                  {attributionStatusLabel(attributionStatus)}
                </StatusText>
              )}
            </div>
            {row.succeeded ? null : (
              <span
                className="block max-w-full truncate font-mono text-ui-2xs text-destructive"
                title={resultCode(row)}
              >
                {resultCode(row)}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'latency',
      header: probeMode ? '探测总耗时' : '延迟损失',
      align: 'right',
      minWidth: 136,
      sortKey: probeMode ? 'latencyMilliseconds' : 'gatewayLatencyMilliseconds',
      sortValue: (row) => probeMode
        ? row.latencyMilliseconds
        : row.gatewayLatencyMilliseconds,
      filterValue: (row) => [
        formatMs(row.latencyMilliseconds),
        formatSignedMilliseconds(row.gatewayLatencyMilliseconds),
      ].join(' '),
      cell: (row) => latencyCell(row, probeMode),
    },
  ]

  if (!probeMode) {
    columns.push({
      key: 'speedLoss',
      header: '速度损失',
      align: 'right',
      minWidth: 112,
      sortKey: 'speedLoss',
      sortValue: primarySpeedLoss,
      filterValue: (row) => [
        formatSignedRatio(primarySpeedLoss(row)),
        formatSignedRatio(row.generationSpeedLoss),
        formatSignedRatio(row.throughputSpeedLoss),
      ].join(' '),
      cell: speedLossCell,
    })
  }

  if (!probeMode && showConcurrency) {
    columns.push({
      key: 'concurrency',
      header: '并发',
      align: 'right',
      minWidth: 72,
      sortKey: 'concurrency',
      sortValue: (row) => row.concurrency ?? null,
      filterValue: (row) => row.concurrency?.toString() ?? '',
      cell: (row) => (
        <span className="font-mono text-ui-xs tabular-nums">
          {row.concurrency ?? '—'}
        </span>
      ),
    })
  }

  columns.push({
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
  })

  return columns
}

export function EvidenceTable(props: EvidenceTableProps) {
  const { loadDetail } = props
  const [active, setActive] = useState<EvidenceActiveState | null>(null)
  const detailRequest = useRef(0)
  const load = useCallback(async (summary: EvidenceRecord) => {
    const current = ++detailRequest.current
    if (loadDetail === undefined) {
      setActive({
        summary,
        detail: summary,
        loading: false,
        error: null,
      })
      return
    }
    setActive({
      summary,
      detail: null,
      loading: true,
      error: null,
    })
    try {
      const detail = await loadDetail(summary)
      if (current !== detailRequest.current) return
      setActive({
        summary,
        detail,
        loading: false,
        error: null,
      })
    } catch (error) {
      if (current !== detailRequest.current) return
      setActive({
        summary,
        detail: null,
        loading: false,
        error,
      })
    }
  }, [loadDetail])
  const open = useCallback((row: EvidenceRecord) => {
    void load(row)
  }, [load])
  const close = useCallback(() => {
    detailRequest.current += 1
    setActive(null)
  }, [])
  const columns = buildColumns(
    props.probeMode,
    props.showConcurrency === true,
  )
  const empty = props.filtering === true
    ? (
        <FilteredEmpty
          entity="请求证据"
          onClearFilters={props.onClearFilters ?? (() => undefined)}
        />
      )
    : (
        <Empty
          icon={<ListTreeIcon />}
          title={props.emptyTitle}
          description={props.emptyDescription}
        />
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
          filterMode={props.onSortChange === undefined ? 'local' : 'external'}
          sort={props.sort}
          onSortChange={props.onSortChange}
          footer={props.footer}
          showSummary={props.footer === undefined}
          mobile={{
            label: props.mobileLabel,
            renderItem: (row) => (
              <EvidenceMobileItem
                row={row}
                probeMode={props.probeMode}
                showConcurrency={props.showConcurrency === true}
                onOpen={open}
              />
            ),
          }}
          loading={props.loading}
          summaryTotal={props.totalCount}
          empty={empty}
        />
      </EvidenceOpenContext.Provider>

      <EvidenceDrawer
        active={active}
        labels={props.labels}
        protocolTitle={props.protocolTitle}
        protocolIconKey={props.protocolIconKey}
        onOpenChange={(next) => { if (!next) close() }}
        onRetry={() => { if (active !== null) void load(active.summary) }}
      />
    </>
  )
}
