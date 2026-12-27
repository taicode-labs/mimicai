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
  DescriptionList,
  EmptyView,
  StatusText,
  type DescriptionListItem,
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
  MobileMetricList,
  TableMetricCell,
  type DataTableColumn,
  type DataTableRowRenderProps,
  type DataTableSort,
} from '@root/base/data-table'
import { ProtocolLogo } from '@root/base/protocol-logo'
import { formatSpeed } from '@root/format'
import {
  generationSpeedLossLabel,
  throughputSpeedLossLabel,
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayDurationLossDirection,
  gatewayDurationLossLabel,
  gatewayDurationLossExplanation,
  gatewayEmptyLossDirection,
  gatewayEmptyLossExplanation,
  gatewayEmptyLossLabel,
  gatewayLatencyLossDirection,
  gatewayLatencyLossLabel,
  gatewayLatencyLossExplanation,
  gatewayPayloadLossDirection,
  gatewayPayloadLossExplanation,
  gatewayPayloadLossLabel,
  generationSpeedLossDirection,
  generationSpeedLossExplanation,
  mimicaiBaselineExplanation,
  throughputSpeedLossDirection,
  throughputSpeedLossExplanation,
  validityLabel,
  validityTone,
  type MeasurementLabels,
} from '@root/measurement'

import {
  ValidityReasonList,
} from './validity-reason'
import { validityReasonHeadline } from './validity-reason-copy'
import {
  MetricTooltip,
  type MetricTooltipDirection,
} from '../metric-tooltip'
import { translate } from '@root/locale'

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
  readonly gatewayDurationMilliseconds: number | null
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
  /** 实时监控中，同一次采样的测试请求与同批探测共享该采样序号。 */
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
  readonly gatewayDurationMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly startedTime?: string
  readonly finishedTime?: string
  readonly method?: string
  readonly path?: string
  readonly protocol?: string | null
  readonly requestProtocol?: string | null
  readonly responseSource?: 'generated' | 'sample' | 'emptyTask' | null
  readonly expectedResponseProtocol?: string | null
  readonly responseProtocol?: string | null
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

type EvidenceOpenHandler = (row: EvidenceRecord) => void

const EvidenceOpenContext = createContext<EvidenceOpenHandler>(() => undefined)

function isStartupProbe(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): boolean {
  return row.phase === 'probe' && row.probePurpose === 'startup'
}

function probePurposeLabel(
  row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>,
): string | null {
  if (row.phase !== 'probe') return null
  if (row.probePurpose === 'startup') return translate("启动预检")
  if (row.probePurpose === 'measurement') return translate("同批探测")
  return translate("空任务探测")
}

function probeEndpointLabel(row: Pick<EvidenceRecord, 'probeEndpoint'>): string {
  if (row.probeEndpoint === 'mimicai') return translate("MimicAI 自测探测")
  if (row.probeEndpoint === 'gateway') return translate("经目标网关空任务")
  return translate("探测链路未知")
}

function phaseLabel(
  row: Pick<EvidenceRecord, 'phase' | 'stage' | 'probePurpose'>,
): string {
  if (row.phase === 'probe') {
    return probePurposeLabel(row) ?? translate("空任务探测")
  }
  if (row.phase === 'monitor') return translate("实时监控")
  if (row.stage === 'turbo') return translate("Turbo 测试请求")
  if (row.stage === 'fixed') return translate("固定并发")
  return translate("测试请求")
}

function requestPurpose(
  row: Pick<EvidenceRecord, 'phase' | 'stage' | 'probeEndpoint' | 'probePurpose'>,
): string {
  if (row.phase === 'probe') {
    const endpoint = probeEndpointLabel(row)
    if (row.probePurpose === 'startup') {
      return translate("启动预检：确认{value0}链路可用，不参与损失计算", { value0: (endpoint) })
    }
    if (row.probePurpose === 'measurement') {
      return translate("同批探测：{value0}，用于本批对比", { value0: (endpoint) })
    }
    return translate("空任务探测：{value0}", { value0: (endpoint) })
  }
  if (row.phase === 'monitor') return translate("实时监控采样：每次采样前先完成同批探测")
  if (row.stage === 'turbo') return translate("Turbo 测试请求：结果计入当前并发级别")
  return translate("固定并发测试请求")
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
        label: translate("网关故障"),
        title: translate("MimicAI 正常，目标网关请求失败"),
        tone: 'danger',
      }
    case 'simulator_unavailable':
      return {
        label: translate("环境异常·已排除"),
        title: translate("MimicAI 不可用，不计入目标网关成功率"),
        tone: 'neutral',
      }
    case 'measurement_invalid':
      return {
        label: translate("测量无效·已排除"),
        title: translate("请求缺少有效模拟记录，不计入目标网关成功率"),
        tone: 'neutral',
      }
    case 'not_sent':
      return {
        label: translate("未发送·已排除"),
        title: translate("请求在发出前失败，该样本不计入目标网关成功率"),
        tone: 'neutral',
      }
    case 'interrupted':
      return {
        label: translate("中断·已排除"),
        title: translate("请求被取消或服务停止，该样本不计入目标网关成功率"),
        tone: 'neutral',
      }
    case 'inconclusive':
      return {
        label: translate("无法判定·已排除"),
        title: translate("无法确认测量环境状态，不计入成功率"),
        tone: 'neutral',
      }
  }
}

function attributionStatusLabel(status: EvidenceAttributionStatus): string {
  if (status === 'valid') return translate("损失可用")
  if (status === 'degraded') return translate("精度下降")
  if (status === 'invalid') return translate("结果不可用")
  if (status === 'unavailable') return translate("暂无结果")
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
    return row.probeEndpoint === 'mimicai' ? translate("自测") : translate("经网关")
  }
  return '—'
}

function attributionUnavailableReason(row: EvidenceRecord): string | null {
  if (!isAttributedPhase(row)) return null
  if (!row.succeeded) return row.errorCode ?? `HTTP ${row.statusCode ?? '—'}`
  if (row.attributionStatus === 'unavailable') return translate("该请求没有形成可用的损失结果")
  if (row.attributionStatus === 'invalid') {
    if (row.attribution === null || row.attribution === undefined) return translate("缺少模拟记录")
    if (!row.attribution.planAssociationValid) return translate("请求缺少模拟记录")
    const reason = row.attribution.validityReasons.find((item) => item.severity === 'error')
      ?? row.attribution.validityReasons[0]
    return reason === undefined ? translate("结果不可用") : validityReasonHeadline(reason)
  }
  return null
}

function probeDuration(row: EvidenceRecord): number | null {
  return row.totalDurationMilliseconds ?? row.latencyMilliseconds
}

function probeMetricLabel(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): string {
  return isStartupProbe(row) ? translate("启动预检耗时") : translate("探测总耗时")
}

function probeDurationTitle(row: Pick<EvidenceRecord, 'phase' | 'probePurpose'>): string {
  return isStartupProbe(row)
    ? translate("启动预检耗时；不参与损失计算")
    : translate("单条探测的耗时")
}

function comparisonGroupLabel(row: EvidenceRecord): string {
  return isStartupProbe(row) ? translate("启动预检批次") : translate("同批探测批次")
}

function metricLabel(label: ReactNode, description: string, color?: string, direction?: MetricTooltipDirection): ReactNode {
  return (
    <MetricTooltip
      title={label}
      description={description}
      direction={direction}
      color={color}
    >
      <span
        tabIndex={0}
        className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {label}
      </span>
    </MetricTooltip>
  )
}

function latencyCell(row: EvidenceRecord, probeMode: boolean, gatewayName?: string): ReactNode {
  if (probeMode || row.phase === 'probe') {
    const label = probeMetricLabel(row)
    return (
      <TableMetricCell
        value={formatMs(probeDuration(row))}
        tooltip={{
          title: label,
          description: probeDurationTitle(row),
          color: 'var(--chart-cat-4)',
        }}
      />
    )
  }
  return (
    <TableMetricCell
      value={formatSignedMilliseconds(row.gatewayLatencyMilliseconds)}
      tooltip={{
        title: gatewayLatencyLossLabel(gatewayName),
        description: gatewayLatencyLossExplanation(gatewayName),
        direction: gatewayLatencyLossDirection(),
        color: 'var(--chart-cat-1)',
      }}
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

function speedLossCell(label: string, description: string, value: number | null, color: string, direction: MetricTooltipDirection): ReactNode {
  return (
    <TableMetricCell
      value={formatSignedRatio(value)}
      tooltip={{
        title: label,
        description,
        direction,
        color,
      }}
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
            {row.succeeded ? translate("成功") : translate("失败")}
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

      <MobileMetricList
        items={probeMode || row.phase === 'probe'
          ? [
              {
                key: 'probe-duration',
                label: probeMetricLabel(row),
                value: formatMs(probeDuration(row)),
                detail: `${probePurposeLabel(row) ?? translate("空任务探测")} · ${probeEndpointLabel(row)}`,
                tooltip: {
                  title: probeMetricLabel(row),
                  description: probeDurationTitle(row),
                  color: 'var(--chart-cat-4)',
                },
                mono: true,
              },
            ]
          : [
              {
                key: 'latency-loss',
                label: gatewayLatencyLossLabel(gatewayName),
                value: formatSignedMilliseconds(row.gatewayLatencyMilliseconds),
                tooltip: {
                  title: gatewayLatencyLossLabel(gatewayName),
                  description: gatewayLatencyLossExplanation(gatewayName),
                  direction: gatewayLatencyLossDirection(),
                  color: 'var(--chart-cat-1)',
                },
                mono: true,
              },
              {
                key: 'gateway-duration-loss',
                label: gatewayDurationLossLabel(gatewayName),
                value: formatSignedMilliseconds(row.gatewayDurationMilliseconds),
                tooltip: {
                  title: gatewayDurationLossLabel(gatewayName),
                  description: gatewayDurationLossExplanation(gatewayName),
                  direction: gatewayDurationLossDirection(),
                  color: 'var(--chart-cat-5)',
                },
                mono: true,
              },
              {
                key: 'generation-speed-loss',
                label: generationSpeedLossLabel(),
                value: formatSignedRatio(row.generationSpeedLoss),
                tooltip: {
                  title: generationSpeedLossLabel(),
                  description: generationSpeedLossExplanation(),
                  direction: generationSpeedLossDirection(),
                  color: 'var(--chart-cat-1)',
                },
                mono: true,
              },
              {
                key: 'throughput-speed-loss',
                label: throughputSpeedLossLabel(),
                value: formatSignedRatio(row.throughputSpeedLoss),
                tooltip: {
                  title: throughputSpeedLossLabel(),
                  description: throughputSpeedLossExplanation(),
                  direction: throughputSpeedLossDirection(),
                  color: 'var(--chart-cat-5)',
                },
                mono: true,
              },
              ...(showConcurrency
                ? [{
                    key: 'concurrency',
                    label: translate("并发"),
                    value: row.concurrency ?? '—',
                    mono: true,
                  }]
                : []),
            ]}
      />

      <MobileListFooter>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          {' '}{translate("点击查看完整数据")}{' '}</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => props.onOpen(row)}
        >
          {' '}{translate("完整证据")}{' '}<ChevronRightIcon aria-hidden="true" />
        </Button>
      </MobileListFooter>
    </article>
  )
}

function EvidenceDrawer(props: EvidenceDrawerProps) {
  const row = props.active?.detail ?? props.active?.summary ?? null
  const labels = props.labels
  const gatewayName = props.gatewayName
  const unavailable = row === null ? null : attributionUnavailableReason(row)
  const rawAttribution = row?.attribution ?? null
  const protocolDisplay = props.protocolTitle ?? row?.requestProtocol ?? '—'
  const responseSourceDisplay = row?.responseSource === 'generated'
    ? translate("自动生成")
    : row?.responseSource === 'sample'
      ? translate("指定响应样本")
      : row?.responseSource === 'emptyTask'
        ? translate("空任务响应")
        : '—'
  const attributedPhase = row !== null && isAttributedPhase(row)
  const showAttributedMetrics = attributedPhase
    && row.succeeded
    && (
      row.attributionStatus === 'valid'
      || row.attributionStatus === 'degraded'
    )
  const activeAttributionStatus = row === null ? null : visibleAttributionStatus(row)
  const conclusionItems: readonly DescriptionListItem[] = row === null
    ? []
    : showAttributedMetrics
      ? [
          {
            key: 'gateway-loss',
            label: metricLabel(
              gatewayLatencyLossLabel(gatewayName),
              gatewayLatencyLossExplanation(gatewayName),
              'var(--chart-cat-1)',
              gatewayLatencyLossDirection(),
            ),
            value: formatSignedMilliseconds(row.gatewayLatencyMilliseconds),
            mono: true,
          },
          {
            key: 'gateway-duration-loss',
            label: metricLabel(
              gatewayDurationLossLabel(gatewayName),
              gatewayDurationLossExplanation(gatewayName),
              'var(--chart-cat-5)',
              gatewayDurationLossDirection(),
            ),
            value: formatSignedMilliseconds(row.gatewayDurationMilliseconds),
            mono: true,
          },
          {
            key: 'mimicai-baseline',
            label: metricLabel(
              translate("MimicAI 自测基准"),
              mimicaiBaselineExplanation(),
              'var(--chart-cat-4)',
            ),
            value: formatMs(row.mimicaiServiceLatencyMilliseconds),
            mono: true,
          },
          {
            key: 'gateway-empty-loss',
            label: metricLabel(
              gatewayEmptyLossLabel(gatewayName),
              gatewayEmptyLossExplanation(),
              'var(--chart-cat-2)',
              gatewayEmptyLossDirection(),
            ),
            value: formatSignedMilliseconds(row.gatewayEmptyLatencyMilliseconds),
            mono: true,
          },
          {
            key: 'gateway-payload-loss',
            label: metricLabel(
              gatewayPayloadLossLabel(gatewayName),
              gatewayPayloadLossExplanation(),
              'var(--chart-cat-3)',
              gatewayPayloadLossDirection(),
            ),
            value: formatSignedMilliseconds(row.gatewayPayloadLatencyMilliseconds),
            mono: true,
          },
          {
            key: 'generation-speed-loss',
            label: metricLabel(
              translate("生成速度损失"),
              generationSpeedLossExplanation(),
              'var(--chart-cat-1)',
              generationSpeedLossDirection(),
            ),
            value: formatSignedRatio(row.generationSpeedLoss),
            mono: true,
          },
          {
            key: 'throughput-speed-loss',
            label: metricLabel(
              translate("吞吐速度损失"),
              throughputSpeedLossExplanation(),
              'var(--chart-cat-5)',
              throughputSpeedLossDirection(),
            ),
            value: formatSignedRatio(row.throughputSpeedLoss),
            mono: true,
          },
        ]
      : row.phase === 'probe'
        ? [{
            key: 'probe-duration',
            label: metricLabel(
              probeMetricLabel(row),
              probeDurationTitle(row),
              'var(--chart-cat-4)',
            ),
            value: formatMs(probeDuration(row)),
            mono: true,
          }]
        : []
  const requestItems: readonly DescriptionListItem[] = row === null
    ? []
    : [
        {
          key: 'protocol',
          label: translate("请求协议"),
          value: (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <ProtocolLogo
                iconKey={props.protocolIconKey}
                className="size-3.5 shrink-0"
              />
              <span className="min-w-0 truncate">{protocolDisplay}</span>
            </span>
          ),
        },
        {
          key: 'response-source',
          label: translate("响应来源"),
          value: responseSourceDisplay,
        },
        ...(row.expectedResponseProtocol === undefined || row.expectedResponseProtocol === null
          ? []
          : [{
              key: 'expected-response-protocol',
              label: translate("样本协议"),
              value: row.expectedResponseProtocol,
              mono: true,
            }]),
        ...(row.responseProtocol === undefined || row.responseProtocol === null
          ? []
          : [{
              key: 'response-protocol',
              label: translate("实际响应协议"),
              value: row.responseProtocol,
              mono: true,
            }]),
        { key: 'model', label: translate("模型"), value: row.model ?? '—', mono: true },
        {
          key: 'response-mode',
          label: translate("响应方式"),
          value: row.streaming === undefined
            ? '—'
            : row.streaming
              ? translate("SSE 流式")
              : translate("JSON 非流式"),
        },
        {
          key: 'purpose',
          label: translate("请求用途"),
          value: requestPurpose(row),
          span: 'full',
        },
        ...(row.phase === 'probe'
          ? [{
              key: 'probe-endpoint',
              label: translate("探测链路"),
              value: translate("{value0}空任务", { value0: (probeEndpointLabel(row)) }),
            }]
          : []),
        ...(row.comparisonGroupId === null || row.comparisonGroupId === undefined
          ? []
          : [{
              key: 'comparison-group',
              label: comparisonGroupLabel(row),
              value: <span className="font-mono">{row.comparisonGroupId}</span>,
            }]),
        { key: 'method', label: translate("请求方法"), value: row.method ?? '—', mono: true },
        {
          key: 'path',
          label: translate("请求路径"),
          value: row.path ?? '—',
          mono: true,
          span: 'full',
        },
        {
          key: 'started-time',
          label: translate("开始时间"),
          value: row.startedTime === undefined ? '—' : formatDateTime(row.startedTime),
          mono: true,
        },
        {
          key: 'finished-time',
          label: translate("完成时间"),
          value: row.finishedTime === undefined ? '—' : formatDateTime(row.finishedTime),
          mono: true,
        },
        ...(row.concurrency === null || row.concurrency === undefined
          ? []
          : [{
              key: 'concurrency',
              label: translate("并发"),
              value: row.concurrency,
              mono: true,
            }]),
        {
          key: 'http-status',
          label: translate("HTTP 状态"),
          value: row.statusCode ?? '—',
          mono: true,
        },
        {
          key: 'error-code',
          label: translate("错误码"),
          value: row.succeeded ? '—' : resultCode(row),
          mono: true,
        },
        {
          key: 'request-size',
          label: translate("请求大小"),
          value: formatBytes(row.requestBytes),
          mono: true,
        },
        {
          key: 'response-size',
          label: translate("响应大小"),
          value: formatBytes(row.responseBytes),
          mono: true,
        },
      ]
  const observationItems: readonly DescriptionListItem[] = row === null
    ? []
    : row.phase === 'probe'
      ? [
          {
            key: 'probe-total',
            label: translate("探测总耗时"),
            value: formatMs(probeDuration(row)),
            mono: true,
          },
          {
            key: 'recorded-latency',
            label: translate("记录延迟"),
            value: formatMs(row.latencyMilliseconds),
            mono: true,
          },
        ]
      : [
          {
            key: 'actual-latency',
            label: translate("实际{value0}", { value0: (labels.latencyLabel) }),
            value: formatMs(row.latencyMilliseconds),
            mono: true,
          },
          {
            key: 'total-duration',
            label: translate("总耗时"),
            value: formatMs(row.totalDurationMilliseconds),
            mono: true,
          },
          ...(rawAttribution === null
            ? []
            : [
                {
                  key: 'mimicai-baseline',
                  label: translate("MimicAI 自测基准"),
                  value: formatMs(rawAttribution.mimicaiServiceLatencyMilliseconds),
                  mono: true,
                },
                {
                  key: 'gateway-empty-loss',
                  label: gatewayEmptyLossLabel(gatewayName),
                  value: formatSignedMilliseconds(rawAttribution.gatewayEmptyLatencyMilliseconds),
                  mono: true,
                },
                {
                  key: 'gateway-payload-loss',
                  label: gatewayPayloadLossLabel(gatewayName),
                  value: formatSignedMilliseconds(rawAttribution.gatewayPayloadLatencyMilliseconds),
                  mono: true,
                },
                {
                  key: 'gateway-loss',
                  label: gatewayLatencyLossLabel(gatewayName),
                  value: formatSignedMilliseconds(rawAttribution.gatewayLatencyMilliseconds),
                  mono: true,
                },
                {
                  key: 'gateway-duration-loss',
                  label: gatewayDurationLossLabel(gatewayName),
                  value: formatSignedMilliseconds(rawAttribution.gatewayDurationMilliseconds),
                  mono: true,
                },
                {
                  key: 'planned-latency',
                  label: translate("模拟基准延迟"),
                  value: formatMs(rawAttribution.plannedLatencyMilliseconds),
                  mono: true,
                },
                {
                  key: 'planned-generation-speed',
                  label: translate("模拟基准生成速度"),
                  value: formatSpeed(rawAttribution.plannedGenerationSpeed, labels.speedUnit),
                  mono: true,
                },
                {
                  key: 'planned-throughput-speed',
                  label: translate("模拟基准吞吐速度"),
                  value: formatSpeed(rawAttribution.plannedThroughputSpeed, labels.speedUnit),
                  mono: true,
                },
              ]),
          ...(row.phase === 'formal' || row.phase === 'monitor'
            ? [
                {
                  key: 'measured-generation-speed',
                  label: translate("实测生成速度"),
                  value: formatSpeed(row.generationSpeed, labels.speedUnit),
                  mono: true,
                },
                {
                  key: 'measured-throughput-speed',
                  label: translate("实测吞吐速度"),
                  value: formatSpeed(row.throughputSpeed, labels.speedUnit),
                  mono: true,
                },
                {
                  key: 'input-units',
                  label: labels.inputLabel,
                  value: row.inputUnits ?? '—',
                  mono: true,
                },
                {
                  key: 'output-units',
                  label: labels.outputLabel,
                  value: row.outputUnits ?? '—',
                  mono: true,
                },
              ]
            : []),
        ]
  const attributionItems: readonly DescriptionListItem[] = rawAttribution === null
    ? []
    : [
        {
          key: 'test-unit',
          label: translate("测量单元"),
          value: rawAttribution.unitKey,
          mono: true,
        },
        ...(rawAttribution.comparisonGroupId === null
          ? []
          : [{
              key: 'comparison-group-id',
              label: translate("探测批次 ID"),
              value: rawAttribution.comparisonGroupId,
              mono: true,
            }]),
        {
          key: 'plan-association',
          label: translate("计划关联"),
          value: rawAttribution.planAssociationValid ? translate("有效") : translate("无效"),
        },
        {
          key: 'methodology-version',
          label: translate("测算方法版本"),
          value: rawAttribution.methodologyVersion,
          mono: true,
        },
        {
          key: 'validity',
          label: translate("结果状态"),
          value: (
            <StatusText tone={validityTone(rawAttribution.validity)}>
              {validityLabel(rawAttribution.validity)}
            </StatusText>
          ),
        },
        ...(rawAttribution.validityReasons.length === 0
          ? []
          : [{
              key: 'validity-reasons',
              label: translate("原因说明"),
              value: <ValidityReasonList reasons={rawAttribution.validityReasons} />,
              span: 'full' as const,
            }]),
      ]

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
                      {row.succeeded ? translate("成功") : translate("失败")}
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
                    {row.startedTime === undefined ? translate("正在读取请求时间") : formatDateTime(row.startedTime)}
                    {' · '}
                    {resultCode(row)}
                  </SheetDescription>
                </div>
                <SheetClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={translate("关闭请求详情")}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </SheetClose>
              </div>
            </SheetHeader>

            {props.active?.loading === true ? (
              <div className="flex min-h-56 flex-1 items-center justify-center gap-2 text-ui-sm text-muted-foreground">
                <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
                {' '}{translate("正在读取完整证据")}{' '}</div>
            ) : props.active?.error !== null && props.active?.error !== undefined ? (
              <div className="flex min-h-56 flex-1 flex-col items-center justify-center gap-3 px-6">
                <Alert variant="destructive" className="w-full">
                  <AlertDescription>
                    {getErrorMessage(props.active.error)}
                  </AlertDescription>
                </Alert>
                <Button type="button" variant="outline" size="sm" onClick={props.onRetry}>
                  <RotateCwIcon />
                  {' '}{translate("重新读取")}{' '}</Button>
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">
                    {row.phase === 'probe' ? translate("探测结果") : translate("损失结论")}
                  </h3>
                  {showAttributedMetrics ? (
                    <DescriptionList
                      variant="value-first"
                      columns={2}
                      items={conclusionItems}
                      className="mt-3"
                    />
                  ) : row.phase === 'probe' ? (
                    <>
                      <DescriptionList
                        variant="value-first"
                        columns={2}
                        items={conclusionItems}
                        className="mt-3"
                      />
                      <p className="mt-3 text-ui-xs leading-5 text-muted-foreground">
                        {isStartupProbe(row)
                          ? translate("启动预检只确认链路可用，不参与损失计算。")
                          : translate("同批探测与测试请求一起发送，作为损失计算基准。")}
                      </p>
                    </>
                  ) : attributedPhase ? (
                    <p className="mt-3 border-l-2 border-destructive/60 pl-2.5 text-ui-xs leading-5 text-muted-foreground">
                      {unavailable ?? translate("该请求没有形成可用的损失结论")}
                    </p>
                  ) : null}
                </section>

                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">{translate("请求信息")}</h3>
                  <DescriptionList
                    variant="label-strips"
                    columns={2}
                    items={requestItems}
                    className="mt-3"
                  />
                </section>

                <section>
                  <h3 className="text-ui-xs font-semibold text-foreground">
                    {row.phase === 'probe' ? translate("探测数据") : translate("原始数据")}
                  </h3>
                  <DescriptionList
                    variant="label-strips"
                    columns={2}
                    items={observationItems}
                    className="mt-3"
                  />
                </section>

                {rawAttribution === null ? null : (
                  <section>
                    <h3 className="text-ui-xs font-semibold text-foreground">{translate("测算依据")}</h3>
                    <DescriptionList
                      variant="label-strips"
                      columns={2}
                      items={attributionItems}
                      className="mt-3"
                    />
                  </section>
                )}

                {row.details === null || row.details === undefined ? null : (
                  <section>
                    <h3 className="mb-2 text-ui-xs font-semibold text-foreground">{translate("附加详情")}</h3>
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
      aria-label={translate("查看{value0}{value1}证据", { value0: (phaseLabel(row)), value1: (requestIdentity(row) === null ? '' : ` ${requestIdentity(row)}`) })}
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
      header: translate("请求"),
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
      header: translate("结果"),
      minWidth: 176,
      sortKey: 'succeeded',
      sortValue: (row) => row.succeeded ? `1:${row.statusCode ?? ''}` : `0:${row.errorCode ?? ''}`,
      filterValue: (row) => [
        row.succeeded ? translate("成功") : translate("失败"),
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
                {row.succeeded ? translate("成功") : translate("失败")}
              </StatusText>
              {availabilityBadge === null ? null : (
                <MetricTooltip
                  title={availabilityBadge.label}
                  description={availabilityBadge.title}
                  color="var(--warning)"
                >
                  <span
                    tabIndex={0}
                    className="cursor-help rounded-(--radius-ui-2xs) outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                  <StatusText tone={availabilityBadge.tone} size="xs">
                    {availabilityBadge.label}
                  </StatusText>
                  </span>
                </MetricTooltip>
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
      header: probeMode ? translate("探测总耗时") : translate("延迟损失"),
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
      key: 'gatewayDurationLoss',
      header: gatewayDurationLossLabel(),
      align: 'right',
      minWidth: 112,
      sortKey: 'gatewayDurationMilliseconds',
      sortValue: (row) => row.gatewayDurationMilliseconds,
      filterValue: (row) => formatSignedMilliseconds(row.gatewayDurationMilliseconds),
      cell: (row) => (
        <TableMetricCell
          value={formatSignedMilliseconds(row.gatewayDurationMilliseconds)}
          tooltip={{
            title: gatewayDurationLossLabel(gatewayName),
            description: gatewayDurationLossExplanation(gatewayName),
            direction: gatewayDurationLossDirection(),
            color: 'var(--chart-cat-5)',
          }}
        />
      ),
    })
    columns.push({
      key: 'generationSpeedLoss',
      header: generationSpeedLossLabel(),
      align: 'right',
      minWidth: 120,
      sortValue: (row) => row.generationSpeedLoss,
      filterValue: (row) => formatSignedRatio(row.generationSpeedLoss),
      cell: (row) => speedLossCell(
        generationSpeedLossLabel(),
        generationSpeedLossExplanation(),
        row.generationSpeedLoss,
        'var(--chart-cat-1)',
        generationSpeedLossDirection(),
      ),
    })
    columns.push({
      key: 'throughputSpeedLoss',
      header: throughputSpeedLossLabel(),
      align: 'right',
      minWidth: 120,
      sortValue: (row) => row.throughputSpeedLoss,
      filterValue: (row) => formatSignedRatio(row.throughputSpeedLoss),
      cell: (row) => speedLossCell(
        throughputSpeedLossLabel(),
        throughputSpeedLossExplanation(),
        row.throughputSpeedLoss,
        'var(--chart-cat-5)',
        throughputSpeedLossDirection(),
      ),
    })
  }

  if (!probeMode && showConcurrency) {
    columns.push({
      key: 'concurrency',
      header: translate("并发"),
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
    header: translate("详情"),
    align: 'right',
    minWidth: 64,
    canHide: false,
    draggable: false,
    pinRight: true,
    cell: () => (
      <span className="inline-flex items-center justify-end text-muted-foreground">
        <ChevronRightIcon className="size-4" aria-hidden="true" />
        <span className="sr-only">{translate("查看详情")}</span>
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
          entity={translate("请求证据")}
          onClearFilters={props.onClearFilters ?? (() => undefined)}
        />
      )
    : (
        <EmptyView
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
