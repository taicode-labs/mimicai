import { useState, type ReactElement, type ReactNode } from 'react'
import {
  ActivityIcon,
  ChevronRightIcon,
  PlayIcon,
  RadioTowerIcon,
  ServerIcon,
  ZapIcon,
} from 'lucide-react'

import {
  StatusText,
  SurfaceCard,
  type StatusTone,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'

import { ProtocolLogo } from '@root/base/protocol-logo'

import type {
  DatasetProtocol,
  GatewayView,
} from '@root/services/mimicai'

export interface FlowDesignProps {
  readonly tasksLoaded: boolean
  readonly taskCount: number
  readonly monitorsLoaded: boolean
  readonly enabledMonitorCount: number
  readonly monitorCount: number
  readonly selfTestAvailable: boolean
  readonly gatewaysLoaded: boolean
  readonly gatewaysFailed: boolean
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly modelConfiguredCount: number
  readonly datasetsLoaded: boolean
  readonly upstreamFailed: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

interface FlowSource {
  readonly key: string
  readonly title: string
  readonly badge: string
  readonly to: string
  readonly icon: ReactElement
}

interface GatewayEntry {
  readonly id: string
  readonly name: string
  readonly status: string
  readonly tone: StatusTone
  readonly endpointCount: number
  readonly protocols: readonly DatasetProtocol[]
}

interface FlowData {
  readonly sources: readonly FlowSource[]
  readonly gateways: readonly GatewayEntry[]
  readonly gatewayName: string
  readonly gatewayLabel: string
  readonly gatewayCount: number
  readonly gatewayStatus: string
  readonly gatewayTone: StatusTone
  readonly endpointCount: number
  readonly gatewayProtocols: readonly DatasetProtocol[]
  readonly modelLabel: string
  readonly upstreamStatus: string
  readonly upstreamTone: StatusTone
  readonly datasetCount: number
  readonly timingPresetCount: number
}

type FlowDesignGalleryProps = FlowDesignProps

type PreviewWidth = 'narrow' | 'medium' | 'wide'

const PREVIEW_WIDTH_CLASS: Readonly<Record<PreviewWidth, string>> = {
  narrow: 'max-w-[380px]',
  medium: 'max-w-[560px]',
  wide: 'max-w-none',
}

const CF_LOSS_ITEMS = [
  { key: 'total', label: '目标网关损失', hint: '空任务损失 + 额外载荷损失', color: 'var(--chart-cat-1)' },
  { key: 'empty', label: '目标网关空任务损失', hint: '经目标网关空任务相对 MimicAI 自测探测的耗时', color: 'var(--chart-cat-2)' },
  { key: 'payload', label: '目标网关额外载荷损失', hint: '正式请求超出空任务的部分', color: 'var(--chart-cat-3)' },
  { key: 'service', label: 'MimicAI 探测服务损失', hint: 'MimicAI 自测探测测得的自身耗时', color: 'var(--chart-cat-4)' },
] as const

const CF_TONE_COLOR: Readonly<Record<StatusTone, string>> = {
  success: 'var(--success)',
  danger: 'var(--destructive)',
  warning: 'var(--warning)',
  info: 'var(--primary)',
  neutral: 'var(--cf-line-overlay-strong)',
}

function buildFlowData(props: FlowDesignProps): FlowData {
  const endpoints = props.gateways.flatMap((gateway) => gateway.endpoints)
  const gatewayReady = (
    props.gatewaysLoaded
    && !props.gatewaysFailed
    && props.gateways.length > 0
    && endpoints.length > 0
  )
  const protocolOrder = new Map(props.protocols.map((protocol, index) => [protocol.id, index]))
  const protocolById = new Map(props.protocols.map((protocol) => [protocol.id, protocol]))
  const resolveProtocols = (protocolIds: readonly string[]): readonly DatasetProtocol[] => (
    [...new Set(protocolIds)]
      .sort((left, right) => (
        (protocolOrder.get(left) ?? Number.MAX_SAFE_INTEGER)
        - (protocolOrder.get(right) ?? Number.MAX_SAFE_INTEGER)
      ))
      .map((protocolId) => protocolById.get(protocolId))
      .filter((protocol): protocol is DatasetProtocol => protocol !== undefined)
  )
  const gatewayProtocols = resolveProtocols(endpoints.map((endpoint) => endpoint.protocol))
  const gateways: readonly GatewayEntry[] = props.gateways.map((gateway) => {
    const gatewayReady = gateway.endpoints.length > 0
    return {
      id: gateway.id,
      name: gateway.name,
      status: gatewayReady ? '已就绪' : '待配置',
      tone: gatewayReady ? 'success' : 'neutral',
      endpointCount: gateway.endpoints.length,
      protocols: resolveProtocols(gateway.endpoints.map((endpoint) => endpoint.protocol)),
    }
  })

  const upstreamLoading = (
    !props.upstreamFailed
    && (!props.datasetsLoaded || !props.timingPresetsLoaded)
  )
  const upstreamReady = (
    !props.upstreamFailed
    && !upstreamLoading
    && props.datasetCount > 0
    && props.timingPresetCount > 0
  )

  const monitorBadge = props.enabledMonitorCount === props.monitorCount
    ? `${props.monitorCount} 个`
    : `${props.enabledMonitorCount} / ${props.monitorCount}`

  return {
    sources: [
      {
        key: 'monitors',
        title: '实时监控',
        badge: props.monitorsLoaded ? monitorBadge : '—',
        to: '/monitors',
        icon: <RadioTowerIcon className="size-3" />,
      },
      {
        key: 'tasks',
        title: '测试任务',
        badge: props.tasksLoaded ? `${props.taskCount} 个` : '—',
        to: '/tasks',
        icon: <PlayIcon className="size-3" />,
      },
      {
        key: 'self-test',
        title: '内置自测',
        badge: props.tasksLoaded
          ? props.selfTestAvailable
            ? '可运行'
            : '未就绪'
          : '—',
        to: '/tasks',
        icon: <ActivityIcon className="size-3" />,
      },
    ],
    gateways,
    gatewayName: props.gateways.length === 1
      ? props.gateways[0]?.name ?? '尚未接入网关'
      : props.gateways.length === 0
        ? '尚未接入网关'
        : `${props.gateways.length} 个已接入网关`,
    gatewayLabel: props.gateways.length === 1
      ? props.gateways[0]?.name ?? '尚未接入网关'
      : `${props.gateways.length} 个目标网关`,
    gatewayCount: props.gateways.length,
    gatewayStatus: props.gatewaysFailed
      ? '读取失败'
      : gatewayReady
        ? '已就绪'
        : props.gatewaysLoaded
          ? '待配置'
          : '读取中',
    gatewayTone: props.gatewaysFailed
      ? 'danger'
      : gatewayReady
        ? 'success'
        : 'neutral',
    endpointCount: endpoints.length,
    gatewayProtocols,
    modelLabel: props.gateways.length === 0
      ? '—'
      : `${props.modelConfiguredCount} / ${props.gateways.length}`,
    upstreamStatus: props.upstreamFailed
      ? '读取失败'
      : upstreamLoading
        ? '读取中'
        : upstreamReady
          ? '已就绪'
          : '待准备',
    upstreamTone: props.upstreamFailed
      ? 'danger'
      : upstreamReady
        ? 'success'
        : 'neutral',
    datasetCount: props.datasetCount,
    timingPresetCount: props.timingPresetCount,
  }
}

interface CfShellProps {
  readonly children: ReactNode
  readonly className?: string
  readonly embedded?: boolean
}

interface CfDotProps {
  readonly tone?: StatusTone
}

interface CfPillProps {
  readonly tone?: StatusTone
  readonly children: ReactNode
}

interface CfNodeProps {
  readonly children: ReactNode
  readonly className?: string
}

interface CfRowProps {
  readonly label: ReactNode
  readonly value: ReactNode
}

interface CfLossChipProps {
  readonly label: string
  readonly color: string
}

interface CfProtocolsProps {
  readonly protocols: readonly DatasetProtocol[]
}

interface CfSourceStackProps {
  readonly sources: readonly FlowSource[]
}

interface CfArrowProps {
  readonly className?: string
}

interface CfDataProps {
  readonly data: FlowData
}

interface CfUpstreamCardProps extends CfDataProps {
  readonly className?: string
}

interface CfGatewayListProps extends CfDataProps {
  readonly max?: number
  readonly className?: string
}

interface CfGatewaySummaryProps extends CfDataProps {
  readonly className?: string
}

function CfShell(props: CfShellProps) {
  const content = (
    <>
      <span
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in srgb, var(--cf-neutral-400) 26%, transparent) 1px, transparent 1.15px)',
          backgroundSize: '18px 18px',
          backgroundPosition: 'center',
        }}
        aria-hidden="true"
      />
      <div className="relative p-4 @2xl:p-6">{props.children}</div>
    </>
  )

  if (props.embedded) {
    return (
      <div className={`@container relative overflow-hidden ${props.className ?? ''}`}>
        {content}
      </div>
    )
  }

  return (
    <SurfaceCard bare className={`@container relative overflow-hidden ${props.className ?? ''}`}>
      {content}
    </SurfaceCard>
  )
}

function CfDot(props: CfDotProps) {
  return (
    <span
      className="inline-block size-[7px] shrink-0 rounded-full"
      style={{ backgroundColor: CF_TONE_COLOR[props.tone ?? 'neutral'] }}
      aria-hidden="true"
    />
  )
}

function CfPill(props: CfPillProps) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-(--cf-line) bg-card px-2.5 text-ui-2xs text-muted-foreground">
      <CfDot tone={props.tone} />
      {props.children}
    </span>
  )
}

function CfNode(props: CfNodeProps) {
  return (
    <div className={`min-w-0 rounded-xl border border-(--cf-line-strong) bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${props.className ?? ''}`}>
      {props.children}
    </div>
  )
}

function CfRow(props: CfRowProps) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 px-3 py-2.5">
      <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">{props.label}</span>
      <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-ui-2xs text-foreground">
        {props.value}
      </span>
    </div>
  )
}

function CfLossChip(props: CfLossChipProps) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-(--cf-line) bg-card px-2.5 text-ui-2xs text-muted-foreground">
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: props.color }} aria-hidden="true" />
      {props.label}
    </span>
  )
}

function CfProtocols(props: CfProtocolsProps) {
  if (props.protocols.length === 0) {
    return <span className="text-ui-2xs text-muted-foreground">未配置</span>
  }
  return (
    <span className="flex items-center gap-1">
      {props.protocols.slice(0, 2).map((protocol) => (
        <ProtocolLogo key={protocol.id} iconKey={protocol.iconKey} className="size-3.5" />
      ))}
    </span>
  )
}

function CfSourceStack(props: CfSourceStackProps) {
  return (
    <div className="grid gap-2">
      {props.sources.map((source) => (
        <RouterNavigationLink
          key={source.key}
          to={source.to}
          aria-label={`查看${source.title}`}
          className="group flex h-11 min-w-0 items-center gap-1 rounded-xl border border-(--cf-line-strong) bg-card px-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="shrink-0 text-muted-foreground">{source.icon}</span>
          <span className="min-w-0 flex-1 truncate text-ui-2xs font-medium text-foreground @2xl:text-ui-xs">{source.title}</span>
          <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-(--cf-surface-recessed) px-1 text-ui-2xs text-muted-foreground tabular-nums">
            {source.badge}
          </span>
        </RouterNavigationLink>
      ))}
    </div>
  )
}

function CfArrowRight(props: CfArrowProps) {
  return (
    <span className={`items-center text-(--cf-line-overlay-strong) ${props.className ?? ''}`} aria-hidden="true">
      <span className="h-px min-w-1 flex-1 bg-current" />
      <ChevronRightIcon className="-ml-1.5 size-3.5 shrink-0" strokeWidth={1.75} />
    </span>
  )
}

function CfArrowLeft(props: CfArrowProps) {
  return (
    <span className={`items-center text-(--cf-line-overlay-strong) ${props.className ?? ''}`} aria-hidden="true">
      <ChevronRightIcon className="-mr-1.5 size-3.5 shrink-0 rotate-180" strokeWidth={1.75} />
      <span className="h-px min-w-1 flex-1 bg-current" />
    </span>
  )
}

function CfArrowDown(props: CfArrowProps) {
  return (
    <span className={`flex-col items-center text-(--cf-line-overlay-strong) ${props.className ?? ''}`} aria-hidden="true">
      <span className="h-3 w-px bg-current" />
      <ChevronRightIcon className="-mt-1.5 size-3.5 shrink-0 rotate-90" strokeWidth={1.75} />
    </span>
  )
}

function CfElbowIn() {
  return (
    <svg
      viewBox="0 0 48 148"
      preserveAspectRatio="none"
      className="hidden h-[148px] w-10 shrink-0 text-(--cf-line-overlay-strong) @lg:block"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M0 22 H16 Q24 22 24 30 V64 Q24 74 34 74 H44" />
        <path d="M0 74 H44" />
        <path d="M0 126 H16 Q24 126 24 118 V84 Q24 74 34 74" />
        <path d="M40 70 L44 74 L40 78" />
      </g>
    </svg>
  )
}

function CfGatewayHeader(props: CfDotProps) {
  return (
    <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3">
      <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">测试目标网关</span>
      <CfDot tone={props.tone} />
    </div>
  )
}

function CfGatewayList(props: CfGatewayListProps) {
  if (props.data.gateways.length === 0) {
    return (
      <RouterNavigationLink
        to="/gateways"
        className={`flex h-10 items-center gap-1 px-3 text-ui-2xs text-muted-foreground outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${props.className ?? ''}`}
      >
        尚未接入网关
        <ChevronRightIcon className="ml-auto size-3" aria-hidden="true" />
      </RouterNavigationLink>
    )
  }
  const max = props.max ?? 3
  const visible = props.data.gateways.slice(0, max)
  const hidden = props.data.gateways.length - visible.length
  return (
    <div className={`divide-y divide-(--cf-line) ${props.className ?? ''}`}>
      {visible.map((gateway) => (
        <div
          key={gateway.id}
          className="flex min-w-0 items-center gap-2 px-3 py-2"
          title={`${gateway.name} · ${gateway.status} · ${gateway.endpointCount} 个协议入口`}
        >
          <span className="min-w-0 flex-1 truncate text-ui-2xs font-medium text-foreground">
            {gateway.name}
          </span>
          <StatusText tone={gateway.tone} className="shrink-0 text-ui-2xs">
            {gateway.status}
          </StatusText>
        </div>
      ))}
      {hidden > 0 ? (
        <RouterNavigationLink
          to="/gateways"
          aria-label={`还有 ${hidden} 个网关，前往网关页面查看`}
          className="flex h-8 items-center gap-1 px-3 text-ui-2xs text-muted-foreground outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          还有 {hidden} 个网关
          <ChevronRightIcon className="ml-auto size-3" aria-hidden="true" />
        </RouterNavigationLink>
      ) : null}
    </div>
  )
}

function CfGatewaySummary(props: CfGatewaySummaryProps) {
  return (
    <div className={`border-t border-(--cf-line) px-3 py-2 text-ui-2xs text-muted-foreground ${props.className ?? ''}`}>
      共 {props.data.gatewayCount} 个网关 · {props.data.endpointCount} 个协议入口
    </div>
  )
}

function CfUpstreamCard(props: CfUpstreamCardProps) {
  return (
    <CfNode className={props.className}>
      <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3">
        <ZapIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">模拟上游</span>
        <CfDot tone={props.data.upstreamTone} />
      </div>
      <div className="divide-y divide-(--cf-line)">
        <CfRow label="测试数据" value={<span className="tabular-nums">{props.data.datasetCount} 套</span>} />
        <CfRow label="时延预设" value={<span className="tabular-nums">{props.data.timingPresetCount} 个</span>} />
        <CfRow
          label="状态"
          value={(
            <span className="inline-flex items-center gap-1.5">
              <CfDot tone={props.data.upstreamTone} />
              {props.data.upstreamStatus}
            </span>
          )}
        />
      </div>
    </CfNode>
  )
}

interface Flow01TopologyProps extends FlowDesignProps {
  readonly embedded?: boolean
}

/* 01 三节点主链路 —— 概览页最终采用 */
export function Flow01Topology(props: Flow01TopologyProps) {
  const data = buildFlowData(props)
  return (
    <CfShell embedded={props.embedded}>
      <div className="grid items-stretch gap-2 @lg:grid-cols-[minmax(0,1fr)_40px_minmax(0,1.12fr)_32px_minmax(0,0.9fr)]">
        <CfSourceStack sources={data.sources} />
        <div className="flex justify-center @lg:hidden">
          <CfArrowDown className="h-4" />
        </div>
        <div className="flex justify-center">
          <CfElbowIn />
        </div>
        <CfNode className="flex flex-col">
          <CfGatewayHeader tone={data.gatewayTone} />
          <CfGatewayList data={data} max={2} />
          <CfGatewaySummary data={data} className="mt-auto" />
        </CfNode>
        <div className="flex justify-center @lg:hidden">
          <CfArrowDown className="h-4" />
        </div>
        <CfArrowRight className="hidden h-4 @lg:flex" />
        <CfUpstreamCard data={data} />
      </div>
    </CfShell>
  )
}

/* 02 目标网关主卡 */
function Flow02GatewayFocus(props: FlowDesignProps) {
  const data = buildFlowData(props)
  return (
    <CfShell>
      <div className="grid items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_40px_minmax(0,1.3fr)_40px_minmax(0,0.9fr)]">
        <CfSourceStack sources={data.sources} />
        <div className="flex justify-center @lg:hidden">
          <CfArrowDown className="h-4" />
        </div>
        <div className="flex justify-center">
          <CfElbowIn />
        </div>
        <CfNode>
          <CfGatewayHeader tone={data.gatewayTone} />
          <CfGatewayList data={data} max={3} />
          <CfGatewaySummary data={data} />
        </CfNode>
        <div className="flex justify-center @lg:hidden">
          <CfArrowDown className="h-4" />
        </div>
        <CfArrowRight className="hidden h-4 @lg:flex" />
        <div className="grid gap-2">
          <CfUpstreamCard data={data} />
          <CfNode>
            <div className="border-b border-(--cf-line) px-3 py-2 text-ui-2xs font-semibold text-foreground">
              测算输出
            </div>
            <div className="px-3 py-2.5">
              <div className="text-ui-2xs text-muted-foreground">四类延迟损耗</div>
              <div className="mt-1 flex items-center gap-1">
                {CF_LOSS_ITEMS.map((item) => (
                  <span
                    key={item.key}
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                ))}
              </div>
              <div className="mt-2 text-ui-2xs text-muted-foreground">两类速度损耗</div>
            </div>
          </CfNode>
        </div>
      </div>
      <p className="mt-4 border-t border-(--cf-line) pt-3.5 text-ui-2xs leading-5 text-muted-foreground">
        正式请求经测试目标网关进入模拟上游；经目标网关空任务探测与 MimicAI 自测探测先并发完成，再发送本批正式请求并共享同一组基线。
      </p>
    </CfShell>
  )
}

/* 03 观测面板 */
function Flow03Panel(props: FlowDesignProps) {
  const data = buildFlowData(props)
  return (
    <CfShell>
      <CfNode className="overflow-hidden">
        <div className="grid @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)_minmax(0,1fr)] @lg:divide-x @lg:divide-(--cf-line)">
          <div className="min-w-0 border-b border-(--cf-line) @lg:border-b-0">
            <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3.5">
              <span className="text-ui-xs font-semibold text-foreground">测试入口</span>
              <span className="rounded-md bg-(--cf-surface-recessed) px-1.5 py-0.5 text-ui-2xs text-muted-foreground tabular-nums">
                {props.monitorCount + props.taskCount} 项
              </span>
            </div>
            <div className="divide-y divide-(--cf-line)">
              {data.sources.map((source) => (
                <RouterNavigationLink
                  key={source.key}
                  to={source.to}
                  aria-label={`查看${source.title}`}
                  className="flex h-10 min-w-0 items-center gap-2 px-3.5 text-ui-2xs outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="shrink-0 text-muted-foreground">{source.icon}</span>
                  <span className="min-w-0 flex-1 truncate text-foreground">{source.title}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{source.badge}</span>
                  <ChevronRightIcon className="size-3 shrink-0 text-(--cf-neutral-400)" aria-hidden="true" />
                </RouterNavigationLink>
              ))}
            </div>
          </div>
          <div className="min-w-0 border-b border-(--cf-line) @lg:border-b-0">
            <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3.5">
              <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">测试目标网关</span>
            </div>
            <CfGatewayList data={data} max={3} />
            <CfGatewaySummary data={data} />
          </div>
          <div className="min-w-0">
            <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3.5">
              <ZapIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">模拟上游</span>
              <CfDot tone={data.upstreamTone} />
            </div>
            <div className="divide-y divide-(--cf-line)">
              <CfRow label="测试数据" value={<span className="tabular-nums">{data.datasetCount} 套</span>} />
              <CfRow label="时延预设" value={<span className="tabular-nums">{data.timingPresetCount} 个</span>} />
              <CfRow label="同批并发" value={<span className="tabular-nums">3 路探测</span>} />
            </div>
          </div>
        </div>
        <div className="border-t border-(--cf-line) bg-(--cf-surface-recessed)/40 px-3.5 py-2.5 text-ui-2xs leading-5 text-muted-foreground">
          每批正式请求前，并发发出经目标网关空任务探测与 MimicAI 自测探测，共享同批基线拆分网关与探测服务损耗。
        </div>
      </CfNode>
    </CfShell>
  )
}

/* 04 并发采样板 */
function Flow04Sampling(props: FlowDesignProps) {
  const data = buildFlowData(props)
  const probes = [
    {
      key: 'formal',
      title: '正式请求',
      role: '主测量',
      detail: '测试入口 → 目标网关 → 模拟上游',
      meta: `${props.taskCount} 个任务 · ${data.datasetCount} 套数据`,
      tone: data.gatewayTone,
      status: data.gatewayStatus,
    },
    {
      key: 'empty',
      title: '网关空任务',
      role: '基线 1',
      detail: '经测试目标网关，不带业务载荷',
      meta: `${data.endpointCount} 个协议入口共享`,
      tone: data.gatewayTone,
      status: data.gatewayStatus,
    },
    {
      key: 'direct',
      title: 'MimicAI 自测探测',
      role: '基线 2',
      detail: '绕过测试目标网关，直达探测服务',
      meta: '与正式请求同批发出',
      tone: data.upstreamTone,
      status: data.upstreamStatus,
    },
  ] as const
  return (
    <CfShell>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-ui-xs font-semibold text-foreground">
          <CfDot tone="info" />
          同一时刻并发发出
        </span>
        <span className="text-ui-2xs text-muted-foreground">每批正式请求前共享一组基线</span>
      </div>
      <div className="mt-4 grid gap-3 @lg:grid-cols-3">
        {probes.map((probe) => (
          <CfNode key={probe.key} className="flex flex-col">
            <div className="flex items-center gap-2 px-3.5 py-3">
              <span className="min-w-0 truncate text-ui-xs font-semibold text-foreground">{probe.title}</span>
              <span className="ml-auto shrink-0 rounded-full bg-(--cf-surface-recessed) px-2 py-0.5 text-ui-2xs text-muted-foreground">
                {probe.role}
              </span>
            </div>
            <div className="border-t border-(--cf-line) px-3.5 py-3 text-ui-2xs leading-5 text-muted-foreground">
              <div>{probe.detail}</div>
              <div className="mt-1 opacity-80">{probe.meta}</div>
            </div>
            <div className="mt-auto border-t border-(--cf-line) px-3.5 py-2">
              <CfPill tone={probe.tone}>{probe.status}</CfPill>
            </div>
          </CfNode>
        ))}
      </div>
      <div className="flex justify-center py-2">
        <CfArrowDown className="h-4" />
      </div>
      <CfNode className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-(--cf-line) px-3.5 py-3">
          <span className="text-ui-xs font-semibold text-foreground">同批相减得到损耗</span>
          <span className="text-ui-2xs text-muted-foreground">延迟与速度分开测算</span>
        </div>
        <div className="grid gap-px bg-(--cf-line) @md:grid-cols-2 @xl:grid-cols-4">
          {CF_LOSS_ITEMS.map((item) => (
            <div key={item.key} className="bg-card px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-ui-2xs font-medium text-foreground">
                <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                {item.label}
              </div>
              <div className="mt-1 text-ui-2xs leading-5 text-muted-foreground">{item.hint}</div>
            </div>
          ))}
        </div>
      </CfNode>
    </CfShell>
  )
}

/* 05 请求与测算双带 */
function Flow05Bands(props: FlowDesignProps) {
  const data = buildFlowData(props)
  const results = [
    {
      key: 'latency',
      title: '延迟损耗',
      detail: '目标网关损失 = 空任务损失 + 额外载荷损失',
      color: 'var(--chart-cat-1)',
    },
    {
      key: 'speed',
      title: '速度损耗',
      detail: '生成速度损失与吞吐速度损失，来自正式请求',
      color: 'var(--chart-cat-5)',
    },
    {
      key: 'baseline',
      title: 'MimicAI 探测服务损失',
      detail: 'MimicAI 自测探测测得当下服务自身耗时',
      color: 'var(--chart-cat-4)',
    },
  ] as const
  return (
    <CfShell>
      <div className="flex flex-col gap-2 @lg:flex-row @lg:items-stretch">
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <RadioTowerIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            测试入口
          </div>
          <div className="mt-2 text-ui-2xs text-muted-foreground">
            {props.monitorCount} 个监控 · {props.taskCount} 个任务
          </div>
          <div className="mt-1 text-ui-2xs text-muted-foreground">
            内置自测 {props.selfTestAvailable ? '可运行' : '未就绪'}
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowRight className="hidden w-6 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 truncate">测试目标网关</span>
          </div>
          <div className="-mx-3 mt-2">
            <CfGatewayList data={data} max={2} />
            <CfGatewaySummary data={data} />
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowRight className="hidden w-6 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <ZapIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            模拟上游
          </div>
          <div className="mt-2 text-ui-2xs text-muted-foreground">
            {data.datasetCount} 套数据 · {data.timingPresetCount} 个时延预设
          </div>
          <div className="mt-1 text-ui-2xs text-muted-foreground">{data.upstreamStatus}</div>
        </CfNode>
      </div>
      <div className="my-3 flex flex-wrap items-center justify-center gap-2">
        <span className="text-ui-2xs font-medium text-foreground">同批采集</span>
        <span className="rounded-full border border-(--cf-line) bg-card px-2.5 py-1 text-ui-2xs text-muted-foreground">正式请求</span>
        <span className="rounded-full border border-(--cf-line) bg-card px-2.5 py-1 text-ui-2xs text-muted-foreground">网关空任务</span>
        <span className="rounded-full border border-(--cf-line) bg-card px-2.5 py-1 text-ui-2xs text-muted-foreground">MimicAI 自测探测</span>
      </div>
      <div className="flex justify-center pb-2">
        <CfArrowDown className="h-4" />
      </div>
      <div className="grid gap-3 @lg:grid-cols-3">
        {results.map((result) => (
          <CfNode key={result.key} className="p-3.5">
            <div className="flex items-center gap-2 text-ui-2xs font-semibold text-foreground @2xl:text-ui-xs">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: result.color }} aria-hidden="true" />
              {result.title}
            </div>
            <div className="mt-1.5 text-ui-2xs leading-5 text-muted-foreground">{result.detail}</div>
          </CfNode>
        ))}
      </div>
    </CfShell>
  )
}

/* 06 往返测量回路 */
function Flow06Loop(props: FlowDesignProps) {
  const data = buildFlowData(props)
  return (
    <CfShell>
      <div className="flex flex-col gap-2 @lg:flex-row @lg:items-stretch">
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <RadioTowerIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            测试入口
          </div>
          <div className="mt-1.5 text-ui-2xs text-muted-foreground">
            {props.monitorCount} 监控 · {props.taskCount} 任务
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowRight className="hidden w-7 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 truncate">测试目标网关</span>
            <CfDot tone={data.gatewayTone} />
          </div>
          <div className="-mx-3 mt-2">
            <CfGatewayList data={data} max={2} />
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowRight className="hidden w-7 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3">
          <div className="flex items-center gap-2 text-ui-xs font-semibold text-foreground">
            <ZapIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            模拟上游
          </div>
          <div className="mt-1.5 text-ui-2xs text-muted-foreground">
            {data.datasetCount} 套数据 · {data.timingPresetCount} 个预设
          </div>
        </CfNode>
      </div>
      <div className="flex justify-center py-2 @lg:justify-end @lg:pr-[9%]">
        <CfArrowDown className="h-4" />
      </div>
      <div className="flex flex-col gap-2 @lg:flex-row-reverse @lg:items-stretch">
        <CfNode className="flex-1 p-3">
          <div className="text-ui-xs font-semibold text-foreground">三路样本</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded-full border border-(--cf-line) px-2 py-0.5 text-ui-2xs text-muted-foreground">正式请求</span>
            <span className="rounded-full border border-(--cf-line) px-2 py-0.5 text-ui-2xs text-muted-foreground">网关空任务</span>
            <span className="rounded-full border border-(--cf-line) px-2 py-0.5 text-ui-2xs text-muted-foreground">MimicAI 自测探测</span>
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowLeft className="hidden w-7 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3">
          <div className="text-ui-xs font-semibold text-foreground">同批相减</div>
          <div className="mt-1.5 text-ui-2xs leading-5 text-muted-foreground">
            共享同批基线，拆分延迟与速度损耗
          </div>
        </CfNode>
        <CfArrowDown className="h-4 self-center @lg:hidden" />
        <CfArrowLeft className="hidden w-7 shrink-0 items-center self-center @lg:flex" />
        <CfNode className="flex-1 p-3 @lg:flex-[1.15]">
          <div className="text-ui-xs font-semibold text-foreground">损耗拆解</div>
          <div className="mt-1.5 text-ui-2xs leading-5 text-muted-foreground">
            目标网关损失、空任务损失、额外载荷损失与 MimicAI 探测服务损失。
          </div>
        </CfNode>
      </div>
      <div className="mt-3 text-center text-ui-2xs text-muted-foreground @lg:text-left">
        上排发起请求，下排返回同批样本并测算损耗
      </div>
    </CfShell>
  )
}

/* 07 纵向节点卡 */
function Flow07Vertical(props: FlowDesignProps) {
  const data = buildFlowData(props)
  return (
    <CfShell>
      <div className="relative pl-5">
        <span className="absolute bottom-4 left-[5px] top-4 w-px bg-(--cf-line-overlay-strong)" aria-hidden="true" />
        <div className="grid gap-3">
          <div className="relative">
            <span className="absolute -left-5 top-4 grid size-[11px] place-items-center rounded-full border border-(--cf-line-overlay-strong) bg-card" aria-hidden="true">
              <span className="size-1 rounded-full bg-foreground" />
            </span>
            <CfNode className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-(--cf-line) px-3.5 py-2.5">
                <RadioTowerIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="text-ui-xs font-semibold text-foreground">测试入口</span>
                <span className="ml-auto text-ui-2xs text-muted-foreground tabular-nums">
                  {props.monitorCount} 监控 · {props.taskCount} 任务
                </span>
              </div>
              <div className="grid gap-px bg-(--cf-line) @sm:grid-cols-3">
                {data.sources.map((source) => (
                  <RouterNavigationLink
                    key={source.key}
                    to={source.to}
                    aria-label={`查看${source.title}`}
                    className="flex min-w-0 items-center gap-1.5 bg-card px-3.5 py-2.5 text-ui-2xs outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="shrink-0 text-muted-foreground">{source.icon}</span>
                    <span className="min-w-0 flex-1 truncate text-foreground">{source.title}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">{source.badge}</span>
                  </RouterNavigationLink>
                ))}
              </div>
            </CfNode>
          </div>
          <div className="relative">
            <span className="absolute -left-5 top-4 grid size-[11px] place-items-center rounded-full border border-(--cf-line-overlay-strong) bg-card" aria-hidden="true">
              <span className="size-1 rounded-full" style={{ backgroundColor: CF_TONE_COLOR[data.gatewayTone] }} />
            </span>
            <CfNode className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-(--cf-line) px-3.5 py-2.5">
                <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="text-ui-xs font-semibold text-foreground">测试目标网关</span>
              </div>
              <CfGatewayList data={data} max={3} />
              <CfGatewaySummary data={data} />
            </CfNode>
          </div>
          <div className="relative">
            <span className="absolute -left-5 top-4 grid size-[11px] place-items-center rounded-full border border-(--cf-line-overlay-strong) bg-card" aria-hidden="true">
              <span className="size-1 rounded-full" style={{ backgroundColor: CF_TONE_COLOR[data.upstreamTone] }} />
            </span>
            <CfNode className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-(--cf-line) px-3.5 py-2.5">
                <ZapIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="text-ui-xs font-semibold text-foreground">模拟上游</span>
                <span className="ml-auto"><CfPill tone={data.upstreamTone}>{data.upstreamStatus}</CfPill></span>
              </div>
              <div className="grid gap-px bg-(--cf-line) @sm:grid-cols-3">
                <div className="bg-card px-3.5 py-2.5">
                  <div className="text-ui-2xs text-muted-foreground">测试数据</div>
                  <div className="mt-1 text-ui-xs font-medium text-foreground tabular-nums">{data.datasetCount} 套</div>
                </div>
                <div className="bg-card px-3.5 py-2.5">
                  <div className="text-ui-2xs text-muted-foreground">时延预设</div>
                  <div className="mt-1 text-ui-xs font-medium text-foreground tabular-nums">{data.timingPresetCount} 个</div>
                </div>
                <div className="bg-card px-3.5 py-2.5">
                  <div className="text-ui-2xs text-muted-foreground">同批探测</div>
                  <div className="mt-1 text-ui-xs font-medium text-foreground tabular-nums">3 路</div>
                </div>
              </div>
            </CfNode>
          </div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-(--cf-line) pt-3.5">
        <span className="text-ui-2xs font-medium text-foreground">损耗拆解</span>
        {CF_LOSS_ITEMS.map((item) => (
          <CfLossChip key={item.key} label={item.label} color={item.color} />
        ))}
      </div>
    </CfShell>
  )
}

/* 08 并发时间轴 */
function Flow08Timeline(props: FlowDesignProps) {
  const data = buildFlowData(props)
  const lanes = [
    {
      key: 'formal',
      title: '正式请求',
      route: '经目标网关 → 模拟上游',
      width: '@md:w-full',
      color: 'var(--chart-cat-1)',
    },
    {
      key: 'empty',
      title: '网关空任务',
      route: '经目标网关，不带载荷',
      width: '@md:w-3/4',
      color: 'var(--chart-cat-2)',
    },
    {
      key: 'direct',
      title: 'MimicAI 自测探测',
      route: '绕过目标网关，直达服务',
      width: '@md:w-1/2',
      color: 'var(--chart-cat-4)',
    },
  ] as const
  return (
    <CfShell>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-ui-xs font-semibold text-foreground">
          <CfDot tone="info" />
          同一时刻 T0 发出
        </span>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          测试目标网关：{data.gatewayLabel}
        </span>
      </div>
      <div className="relative mt-4 grid gap-2.5 pl-4">
        <span className="absolute bottom-2 left-[4px] top-2 w-px bg-(--cf-line-overlay-strong)" aria-hidden="true" />
        {lanes.map((lane) => (
          <div key={lane.key} className="relative flex min-w-0 items-center gap-2">
            <span className="absolute -left-4 top-1/2 grid size-[9px] -translate-y-1/2 place-items-center rounded-full border border-(--cf-line-overlay-strong) bg-card" aria-hidden="true">
              <span className="size-[3px] rounded-full" style={{ backgroundColor: lane.color }} />
            </span>
            <span className="w-20 shrink-0 truncate text-ui-2xs font-medium text-foreground">{lane.title}</span>
            <div className={`flex h-10 min-w-0 items-center gap-2 rounded-xl border border-(--cf-line-strong) bg-card px-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${lane.width}`}>
              <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: lane.color }} aria-hidden="true" />
              <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">{lane.route}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-ui-2xs text-muted-foreground">
        条形长度仅示意各路径的耗时差异，实际数值来自同批样本。
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-(--cf-line) pt-3.5">
        <span className="text-ui-2xs font-medium text-foreground">同批相减</span>
        {CF_LOSS_ITEMS.map((item) => (
          <CfLossChip key={item.key} label={item.label} color={item.color} />
        ))}
      </div>
    </CfShell>
  )
}

/* 09 测量流水线 */
function Flow09Pipeline(props: FlowDesignProps) {
  const data = buildFlowData(props)
  const steps = [
    {
      code: '01',
      title: '同批发起',
      body: `${props.monitorCount} 个监控 · ${props.taskCount} 个任务`,
      note: `内置自测 ${props.selfTestAvailable ? '可运行' : '未就绪'}`,
    },
    {
      code: '02',
      title: '三路探测',
      body: '正式请求 · 网关空任务 · MimicAI 自测探测',
      note: '每批正式请求前并发发出',
    },
    {
      code: '03',
      title: '同批相减',
      body: '共享同一组基线',
      note: '拆分目标网关损耗与 MimicAI 自身损耗',
    },
    {
      code: '04',
      title: '损耗产出',
      body: '延迟损耗 + 速度损耗',
      note: '四类延迟损失 · 生成与吞吐速度损失',
    },
  ] as const
  return (
    <CfShell>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui-xs font-semibold text-foreground">测量流程</span>
        <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">
          目标网关：{data.gatewayLabel}
        </span>
      </div>
      <div className="mt-4 grid gap-3 @md:grid-cols-2 @xl:grid-cols-4">
        {steps.map((step) => (
          <CfNode key={step.code} className="flex flex-col p-3.5">
            <span className="font-mono text-ui-2xs text-muted-foreground">{step.code}</span>
            <div className="mt-2 text-ui-xs font-semibold text-foreground">{step.title}</div>
            <div className="mt-1.5 text-ui-2xs leading-5 text-muted-foreground">{step.body}</div>
            <div className="mt-2 border-t border-(--cf-line) pt-2 text-ui-2xs leading-5 text-muted-foreground">{step.note}</div>
          </CfNode>
        ))}
      </div>
      <div className="mt-4 grid gap-2 border-t border-(--cf-line) pt-3.5 @lg:grid-cols-[auto_minmax(0,1fr)] @lg:items-center">
        <span className="text-ui-2xs font-medium text-foreground">损耗口径</span>
        <span className="flex flex-wrap gap-1.5">
          {CF_LOSS_ITEMS.map((item) => (
            <CfLossChip key={item.key} label={item.label} color={item.color} />
          ))}
        </span>
      </div>
    </CfShell>
  )
}

/* 10 极简连线 */
function Flow10Minimal(props: FlowDesignProps) {
  const data = buildFlowData(props)
  return (
    <CfShell>
      <div className="grid items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_40px_minmax(0,1.05fr)_32px_minmax(0,1fr)]">
        <CfNode className="overflow-hidden">
          <div className="divide-y divide-(--cf-line)">
            {data.sources.map((source) => (
              <RouterNavigationLink
                key={source.key}
                to={source.to}
                aria-label={`查看${source.title}`}
                className="flex h-11 min-w-0 items-center gap-1.5 px-2.5 outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="shrink-0 text-muted-foreground">{source.icon}</span>
                <span className="min-w-0 flex-1 truncate text-ui-2xs font-medium text-foreground @2xl:text-ui-xs">{source.title}</span>
                <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-(--cf-surface-recessed) px-1 text-ui-2xs text-muted-foreground tabular-nums">
                  {source.badge}
                </span>
              </RouterNavigationLink>
            ))}
          </div>
        </CfNode>
        <CfArrowRight className="hidden h-4 @lg:flex" />
        <CfArrowDown className="mx-auto h-4 @lg:hidden" />
        <CfNode>
          <CfGatewayHeader tone={data.gatewayTone} />
          <div className="border-b border-(--cf-line) px-3 py-2">
            <div className="truncate text-ui-2xs font-medium text-foreground" title={data.gatewayName}>{data.gatewayName}</div>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-3">
            <CfProtocols protocols={data.gatewayProtocols} />
            <span className="text-ui-2xs text-muted-foreground tabular-nums">{data.endpointCount} 入口</span>
          </div>
        </CfNode>
        <CfArrowRight className="hidden h-4 @lg:flex" />
        <CfArrowDown className="mx-auto h-4 @lg:hidden" />
        <CfUpstreamCard data={data} />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-(--cf-line) pt-3 text-ui-2xs text-muted-foreground">
        <span>网关空任务与 MimicAI 自测探测先完成，再发送正式请求并拆分目标网关与 MimicAI 损耗</span>
        <span className="inline-flex items-center gap-1.5">
          <CfDot tone={data.upstreamTone} />
          {data.upstreamStatus}
        </span>
      </div>
    </CfShell>
  )
}

interface FlowDesignDefinition {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly note: string
  readonly current?: boolean
  readonly render: (props: FlowDesignProps) => ReactElement
}

const FLOW_DESIGNS: readonly FlowDesignDefinition[] = [
  { id: 'topology', code: '01', name: '三节点主链路', note: '入口折线汇入测试目标网关，再连到模拟上游', current: true, render: (p) => <Flow01Topology {...p} /> },
  { id: 'gateway-focus', code: '02', name: '目标网关主卡', note: '目标网关作为展开主卡，两侧药丸节点环绕', render: (p) => <Flow02GatewayFocus {...p} /> },
  { id: 'panel', code: '03', name: '观测面板', note: '一整块面板分三栏，底部说明测量设计', render: (p) => <Flow03Panel {...p} /> },
  { id: 'sampling', code: '04', name: '并发采样板', note: '三路探测同批发出，汇入四类损耗拆解', render: (p) => <Flow04Sampling {...p} /> },
  { id: 'bands', code: '05', name: '请求与测算双带', note: '上带请求路径，下带损耗结果', render: (p) => <Flow05Bands {...p} /> },
  { id: 'loop', code: '06', name: '往返测量回路', note: '上排请求向右，下排样本向左回到损耗拆解', render: (p) => <Flow06Loop {...p} /> },
  { id: 'vertical', code: '07', name: '纵向节点卡', note: '上下节点沿竖线排列，窄屏最稳定', render: (p) => <Flow07Vertical {...p} /> },
  { id: 'timeline', code: '08', name: '并发时间轴', note: '同一时刻三路探测平行出发，比较各自耗时', render: (p) => <Flow08Timeline {...p} /> },
  { id: 'pipeline', code: '09', name: '测量流水线', note: '四步讲清从发起、探测、相减到损耗产出', render: (p) => <Flow09Pipeline {...p} /> },
  { id: 'minimal', code: '10', name: '极简连线', note: '最少元素、最大留白，只保留主链路', render: (p) => <Flow10Minimal {...p} /> },
]

export function FlowDesignGallery(props: FlowDesignGalleryProps) {
  const [width, setWidth] = useState<PreviewWidth>('medium')
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-ui-xs text-muted-foreground">
        <span className="shrink-0">预览宽度</span>
        <span className="inline-flex overflow-hidden rounded-(--radius-ui-sm) border border-(--cf-line)">
          {([
            { key: 'narrow', label: '窄 380' },
            { key: 'medium', label: '中 560' },
            { key: 'wide', label: '宽 全宽' },
          ] as const).map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={width === option.key}
              onClick={() => setWidth(option.key)}
              className={`h-6 cursor-pointer px-2 text-ui-2xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                width === option.key
                  ? 'bg-(--cf-surface-elevated) font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-(--cf-surface-hover)'
              }`}
            >
              {option.label}
            </button>
          ))}
        </span>
        <span className="min-w-0 truncate">小尺寸下列表与卡片会自动折叠为单列</span>
      </div>

      <div className="grid min-w-0 gap-y-6">
        {FLOW_DESIGNS.map((design) => (
          <article key={design.id} className="min-w-0">
            <div className="mb-2 flex min-w-0 items-baseline gap-2">
              <span className="inline-flex h-5 shrink-0 items-center rounded-(--radius-ui-2xs) bg-(--cf-surface-recessed) px-1.5 font-mono text-ui-2xs font-semibold text-foreground">
                {design.code}
              </span>
              <h4 className="min-w-0 shrink-0 text-ui-sm font-semibold text-foreground">{design.name}</h4>
              {design.current ? (
                <span className="inline-flex h-4 shrink-0 items-center rounded-(--radius-ui-2xs) bg-primary/10 px-1.5 text-ui-2xs font-medium text-primary">
                  当前使用
                </span>
              ) : null}
              <p className="min-w-0 truncate text-ui-2xs text-muted-foreground" title={design.note}>{design.note}</p>
            </div>
            <div className={`min-w-0 transition-[max-width] duration-200 ${PREVIEW_WIDTH_CLASS[width]}`}>
              {design.render(props)}
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
