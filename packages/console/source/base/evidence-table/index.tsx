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
  gatewayEmptyLossLabel,
  gatewayLossLabel,
  gatewayPayloadLossLabel,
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
  readonly phase: 'probe' | 'formal' | 'monitor'
  readonly stage?: string
  readonly sequence: number
  /** 实时监控中，同一次采样的正式请求与批前探测共享该采样序号。 */
  readonly sampleSequence?: number | null
  readonly statusCode: number | null
  readonly succeeded: boolean
  readonly gatewayAvailability?:
    | 'available'
    | 'gateway_failed'
    | 'simulator_unavailable'
    | 'measurement_invalid'
    | 'not_sent'
    | 'interrupted'
    | 'inconclusive'
    | 'not_applicable'
  readonly latencyMilliseconds: number | null
  readonly concurrency?: number | null
  readonly errorCode: string | null
  readonly attributionStatus: EvidenceAttributionStatus
  readonly comparisonGroupId?: string | null
  readonly probeEndpoint?: 'gateway' | 'mimicai' | null
  readonly probePurpose: 'startup' | 'measurement' | null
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
  readonly totalDurationMilliseconds?: number | null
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
  readonly gatewayName?: string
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
  readonly gatewayName?: string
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
  readonly gatewayName?: string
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

function isStartupProbe(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): boolean {
  return row.phase === 'probe' && row.probePurpose === 'startup'
}

function probePurposeLabel(
  row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>,
): string | null {
  if (row.phase !== 'probe') return null
  if (row.probePurpose === 'startup') return '启动预检'
  if (row.probePurpose === 'measurement') return '批前探测'
  return '空任务探测'
}

function probeEndpointLabel(row: Pick<EvidenceRecord, 'probeEndpoint'>): string {
  if (row.probeEndpoint === 'mimicai') return 'MimicAI 自测探测'
  if (row.probeEndpoint === 'gateway') return '经目标网关空任务'
  return '探测链路未知'
}

function phaseLabel(
  row: Pick<EvidenceRecord, 'phase' | 'stage' | 'probePurpose'>,
): string {
  if (row.phase === 'probe') {
    return probePurposeLabel(row) ?? '空任务探测'
  }
  if (row.phase === 'monitor') return '实时监控'
  if (row.stage === 'turbo') return 'Turbo 正式'
  if (row.stage === 'fixed') return '固定并发'
  return '正式请求'
}

function requestPurpose(
  row: Pick<EvidenceRecord, 'phase' | 'stage' | 'probeEndpoint' | 'probePurpose'>,
): string {
  if (row.phase === 'probe') {
    const endpoint = probeEndpointLabel(row)
    if (row.probePurpose === 'startup') {
      return `启动预检：${endpoint}确认链路可达，不进入损失测算`
    }
    if (row.probePurpose === 'measurement') {
      return `批前探测：${endpoint}取得本批当下基线，与同批正式请求共享双探测基线`
    }
    return `空任务探测：${endpoint}，未记录测算用途`
  }
  if (row.phase === 'monitor') return '实时监控采样：每次采样前先完成一组批前双探测'
  if (row.stage === 'turbo') return 'Turbo 阶梯正式测量：结果计入所在并发级别'
  return '固定并发正式测量'
}

function resultCode(row: EvidenceRecord): string {
  if (row.succeeded) return `HTTP ${row.statusCode ?? '—'}`
  return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
}

function gatewayAvailabilityBadge(row: EvidenceRecord): {
  readonly label: string
  readonly title: string
  readonly tone: 'danger' | 'neutral'
} | null {
  switch (row.gatewayAvailability) {
    case undefined:
    case 'available':
    case 'not_applicable':
      return null
    case 'gateway_failed':
      return {
        label: '网关故障',
        title: 'MimicAI 在请求前后均健康，失败归属于目标网关',
        tone: 'danger',
      }
    case 'simulator_unavailable':
      return {
        label: '环境异常·已排除',
        title: 'MimicAI 不可用或进程已切换，该样本不计入目标网关成功率',
        tone: 'neutral',
      }
    case 'measurement_invalid':
      return {
        label: '测量无效·已排除',
        title: '请求未正确关联到不可变模拟基准，该样本不计入目标网关成功率',
        tone: 'neutral',
      }
    case 'not_sent':
      return {
        label: '未发送·已排除',
        title: '请求在发出前失败，该样本不计入目标网关成功率',
        tone: 'neutral',
      }
    case 'interrupted':
      return {
        label: '中断·已排除',
        title: '请求被取消或服务停止，该样本不计入目标网关成功率',
        tone: 'neutral',
      }
    case 'inconclusive':
      return {
        label: '无法判定·已排除',
        title: '缺少可信的模拟环境健康见证，该样本保守排除',
        tone: 'neutral',
      }
  }
}

function attributionStatusLabel(status: EvidenceAttributionStatus): string {
  if (status === 'valid') return '损失可用'
  if (status === 'degraded') return '测量降级'
  if (status === 'invalid') return '测量异常'
  if (status === 'unavailable') return '暂无可比损失'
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

function requestIdentity(row: EvidenceRecord): string | null {
  if (row.sampleSequence !== undefined) {
    return row.sampleSequence === null ? null : `#${row.sampleSequence + 1}`
  }
  if (row.phase === 'probe') return null
  return `#${row.sequence + 1}`
}

function requestDisplayIdentity(row: EvidenceRecord): string {
  const identity = requestIdentity(row)
  if (identity !== null) return identity
  if (row.phase === 'probe') {
    return row.probeEndpoint === 'mimicai' ? '自测' : '经网关'
  }
  return '—'
}

function primarySpeedLoss(row: EvidenceRecord): number | null {
  return row.generationSpeedLoss ?? row.throughputSpeedLoss
}

function speedLossTitle(row: EvidenceRecord): string {
  if (row.phase === 'probe') {
    return `${probePurposeLabel(row) ?? '空任务探测'}不计算生成速度与吞吐速度损失`
  }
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
  if (row.attributionStatus === 'unavailable') return '该请求没有形成可用的损失结果'
  if (row.attributionStatus === 'invalid') {
    if (row.attribution === null || row.attribution === undefined) return '缺少可用的模拟基准'
    if (!row.attribution.planAssociationValid) return '请求未关联到模拟基准，无法计算损失'
    const reason = row.attribution.validityReasons.find((item) => item.severity === 'error')
      ?? row.attribution.validityReasons[0]
    return reason === undefined ? '当前损失结果不可用' : validityReasonHeadline(reason)
  }
  return null
}

function probeDuration(row: EvidenceRecord): number | null {
  return row.totalDurationMilliseconds ?? row.latencyMilliseconds
}

function probeMetricLabel(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): string {
  return isStartupProbe(row) ? '启动预检耗时' : '探测总耗时'
}

function probeDurationTitle(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): string {
  return isStartupProbe(row)
    ? '启动预检总耗时；只确认链路可达，不参与损失测算'
    : '单条批前探测的完整总耗时；MimicAI 自测探测直连 MimicAI，同一批正式请求共享这组双探测基线'
}

function comparisonGroupLabel(row: EvidenceRecord): string {
  return isStartupProbe(row) ? '启动预检批次' : '批前双探测批次'
}

function latencyCell(row: EvidenceRecord, probeMode: boolean, gatewayName?: string): ReactNode {
  if (probeMode || row.phase === 'probe') {
    return (
      <TableMetricCell
        value={formatMs(probeDuration(row))}
        title={probeDurationTitle(row)}
      />
    )
  }
  return (
    <TableMetricCell
      value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
      title={`${gatewayLossLabel(gatewayName)} = ${gatewayEmptyLossLabel(gatewayName)} + ${gatewayPayloadLossLabel(gatewayName)}；正值表示增加延迟，负值表示快于同批参照`}
    />
  )
}

function displayedDuration(row: EvidenceRecord): number | null {
  if (row.phase === 'probe') return probeDuration(row)
  if (row.phase === 'formal' || row.phase === 'monitor') {
    return row.gatewayLatencyMilliseconds
  }
  return null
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
  const { row, probeMode, showConcurrency, gatewayName } = props
  const attributionStatus = visibleAttributionStatus(row)

  return (
    <article className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-ui-xs font-medium text-foreground">
              {phaseLabel(row)}
            </span>
            <span className="font-mono text-ui-xs tabular-nums text-muted-foreground">
              {requestDisplayIdentity(row)}
            </span>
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
            label={probeMetricLabel(row)}
            value={formatMs(probeDuration(row))}
            detail={`${probePurposeLabel(row) ?? '空任务探测'} · ${probeEndpointLabel(row)}`}
            mono
          />
        ) : (
          <>
            <MobileMetric
              label={gatewayLossLabel(gatewayName)}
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
          点击查看完整测算与原始观测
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
  const gatewayName = props.gatewayName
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
                      {requestIdentity(row) === null
                        ? phaseLabel(row)
                        : `${phaseLabel(row)} ${requestIdentity(row)}`}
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
                  <h3 className="text-ui-xs font-semibold text-foreground">
                    {row.phase === 'probe' ? '探测结果' : '损失结论'}
                  </h3>
                  {showAttributedMetrics ? (
                    <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3">
                      <EvidenceMetric
                        label={gatewayLossLabel(gatewayName)}
                        value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label="MimicAI 自测基准"
                        value={formatMs(row.mimicaiServiceLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label={gatewayEmptyLossLabel(gatewayName)}
                        value={formatSignedMilliseconds(row.gatewayEmptyLatencyMilliseconds)}
                      />
                      <EvidenceMetric
                        label={gatewayPayloadLossLabel(gatewayName)}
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
                          label={probeMetricLabel(row)}
                          value={formatMs(probeDuration(row))}
                        />
                      </div>
                      <p className="mt-3 text-ui-xs leading-5 text-muted-foreground">
                        {isStartupProbe(row)
                          ? '启动预检用于确认启动阶段的链路与响应校验，只验证可达性，不进入损失测算。'
                          : '每批正式请求发送前会先并发完成经目标网关空任务探测与 MimicAI 自测探测，再发送本批正式请求；两条探测共同构成本批的当下基线。'}
                      </p>
                    </>
                  ) : attributedPhase ? (
                    <p className="mt-3 border-l-2 border-destructive/60 pl-2.5 text-ui-xs leading-5 text-muted-foreground">
                      {unavailable ?? '该请求没有形成可用的损失结论'}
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
                    <DetailValue label="请求用途" wide>
                      {requestPurpose(row)}
                    </DetailValue>
                    {row.phase === 'probe' ? (
                      <DetailValue label="探测链路">
                        {probeEndpointLabel(row)}空任务
                      </DetailValue>
                    ) : null}
                    {row.comparisonGroupId === null || row.comparisonGroupId === undefined ? null : (
                      <DetailValue label={comparisonGroupLabel(row)}>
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
                  <h3 className="text-ui-xs font-semibold text-foreground">
                    {row.phase === 'probe' ? '探测观测' : '观测与模拟基准'}
                  </h3>
                  <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    {row.phase === 'probe' ? (
                      <>
                        <DetailValue label="探测总耗时" mono>
                          {formatMs(probeDuration(row))}
                        </DetailValue>
                        <DetailValue label="记录延迟" mono>
                          {formatMs(row.latencyMilliseconds)}
                        </DetailValue>
                      </>
                    ) : (
                      <>
                        <DetailValue label={`实际${labels.latencyLabel}`} mono>
                          {formatMs(row.latencyMilliseconds)}
                        </DetailValue>
                        <DetailValue label="总耗时" mono>
                          {formatMs(row.totalDurationMilliseconds)}
                        </DetailValue>
                        {rawAttribution === null ? null : (
                          <>
                            <DetailValue label="MimicAI 自测基准" mono>
                              {formatMs(rawAttribution.mimicaiServiceLatencyMilliseconds)}
                            </DetailValue>
                            <DetailValue label={gatewayEmptyLossLabel(gatewayName)} mono>
                              {formatSignedMilliseconds(rawAttribution.gatewayEmptyLatencyMilliseconds)}
                            </DetailValue>
                            <DetailValue label={gatewayPayloadLossLabel(gatewayName)} mono>
                              {formatSignedMilliseconds(rawAttribution.gatewayPayloadLatencyMilliseconds)}
                            </DetailValue>
                            <DetailValue label={gatewayLossLabel(gatewayName)} mono>
                              {formatSignedMilliseconds(rawAttribution.gatewayLatencyMilliseconds)}
                            </DetailValue>
                            <DetailValue label="模拟基准延迟" mono>
                              {formatMs(rawAttribution.plannedLatencyMilliseconds)}
                            </DetailValue>
                            <DetailValue label="模拟基准生成速度" mono>
                              {formatSpeed(rawAttribution.plannedGenerationSpeed, labels.speedUnit)}
                            </DetailValue>
                            <DetailValue label="模拟基准吞吐速度" mono>
                              {formatSpeed(rawAttribution.plannedThroughputSpeed, labels.speedUnit)}
                            </DetailValue>
                          </>
                        )}
                        {row.phase === 'formal' || row.phase === 'monitor' ? (
                          <>
                            <DetailValue label="实测生成速度" mono>
                              {formatSpeed(row.generationSpeed, labels.speedUnit)}
                            </DetailValue>
                            <DetailValue label="实测吞吐速度" mono>
                              {formatSpeed(row.throughputSpeed, labels.speedUnit)}
                            </DetailValue>
                            <DetailValue label={labels.inputLabel} mono>
                              {row.inputUnits ?? '—'}
                            </DetailValue>
                            <DetailValue label={labels.outputLabel} mono>
                              {row.outputUnits ?? '—'}
                            </DetailValue>
                          </>
                        ) : null}
                      </>
                    )}
                  </dl>
                </section>

                {rawAttribution === null ? null : (
                  <section>
                    <h3 className="text-ui-xs font-semibold text-foreground">测算依据</h3>
                    <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                      <DetailValue label="实验单元" mono>{rawAttribution.unitKey}</DetailValue>
                      {rawAttribution.comparisonGroupId === null ? null : (
                        <DetailValue label="探测批次 ID" mono>
                          {rawAttribution.comparisonGroupId}
                        </DetailValue>
                      )}
                      <DetailValue label="计划关联">
                        {rawAttribution.planAssociationValid ? '有效' : '无效'}
                      </DetailValue>
                      <DetailValue label="测算方法版本" mono>
                        {rawAttribution.methodologyVersion}
                      </DetailValue>
                      <DetailValue label="结果状态">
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
      aria-label={`查看${phaseLabel(row)}${requestIdentity(row) === null ? '' : ` ${requestIdentity(row)}`}证据`}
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

function buildColumns(probeMode: boolean, showConcurrency: boolean, gatewayName?: string): readonly DataTableColumn<EvidenceRecord>[] {
  const columns: DataTableColumn<EvidenceRecord>[] = [
    {
      key: 'request',
      header: '请求',
      minWidth: 156,
      sortKey: 'startedTime',
      sortValue: (row) => row.startedTime === undefined ? null : Date.parse(row.startedTime),
      filterValue: (row) => [
        phaseLabel(row),
        row.stage ?? '',
        requestPurpose(row),
        ...(row.phase === 'probe' ? [probeEndpointLabel(row)] : []),
        requestIdentity(row) ?? '',
        row.startedTime ?? '',
        row.method ?? '',
        row.path ?? '',
      ].join(' '),
      cell: (row) => (
        <div className="flex min-w-0 items-center justify-between gap-3 whitespace-nowrap">
          <span className="min-w-0 truncate text-ui-2xs font-medium text-foreground">
            {phaseLabel(row)}
          </span>
          <span className="shrink-0 font-mono text-ui-2xs tabular-nums text-muted-foreground">
            {requestDisplayIdentity(row)}
          </span>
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
        row.gatewayAvailability ?? '',
        gatewayAvailabilityBadge(row)?.label ?? '',
        row.statusCode ?? '',
        row.errorCode ?? '',
      ].join(' '),
      cell: (row) => {
        const attributionStatus = visibleAttributionStatus(row)
        const availabilityBadge = gatewayAvailabilityBadge(row)
        return (
          <div className="flex min-w-0 max-w-[196px] flex-col items-start gap-0.5 whitespace-nowrap">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <StatusText tone={row.succeeded ? 'success' : 'danger'} size="xs">
                {row.succeeded ? '成功' : '失败'}
              </StatusText>
              {availabilityBadge === null ? null : (
                <span title={availabilityBadge.title}>
                  <StatusText tone={availabilityBadge.tone} size="xs">
                    {availabilityBadge.label}
                  </StatusText>
                </span>
              )}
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
      header: probeMode ? '探测总耗时' : '耗时 / 延迟损失',
      align: 'right',
      minWidth: 136,
      sortKey: 'latencyOrProbeDurationMilliseconds',
      sortValue: (row) => probeMode ? probeDuration(row) : displayedDuration(row),
      filterValue: (row) => [
        formatMs(probeDuration(row)),
        formatSignedMilliseconds(row.gatewayLatencyMilliseconds),
      ].join(' '),
      cell: (row) => latencyCell(row, probeMode, gatewayName),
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
    props.gatewayName,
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
                gatewayName={props.gatewayName}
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
        gatewayName={props.gatewayName}
        onOpenChange={(next) => { if (!next) close() }}
        onRetry={() => { if (active !== null) void load(active.summary) }}
      />
    </>
  )
}
