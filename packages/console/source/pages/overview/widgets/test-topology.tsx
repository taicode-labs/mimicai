import type { ReactElement, ReactNode } from 'react'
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
  type StatusTextTone,
} from '@taicode/common-web/components'

import type { GatewayView } from '@root/services/mimicai'
import { LocaleLink, translate } from '@root/locale'

export interface GatewayTestTopologyProps {
  readonly tasksLoaded: boolean
  readonly taskCount: number
  readonly monitorsLoaded: boolean
  readonly enabledMonitorCount: number
  readonly monitorCount: number
  readonly selfTestAvailable: boolean
  readonly gatewaysLoaded: boolean
  readonly gatewaysFailed: boolean
  readonly gateways: readonly GatewayView[]
  readonly datasetsLoaded: boolean
  readonly upstreamFailed: boolean
  readonly datasetCount: number
  readonly timingPresetsLoaded: boolean
  readonly timingPresetCount: number
}

interface TopologySource {
  readonly key: string
  readonly title: string
  readonly badge: string
  readonly to: string
  readonly icon: ReactElement
}

interface TopologyGateway {
  readonly id: string
  readonly name: string
  readonly status: string
  readonly tone: StatusTextTone
  readonly endpointCount: number
}

interface TopologyData {
  readonly sources: readonly TopologySource[]
  readonly gateways: readonly TopologyGateway[]
  readonly gatewayTone: StatusTextTone
  readonly gatewayCount: number
  readonly endpointCount: number
  readonly upstreamStatus: string
  readonly upstreamTone: StatusTextTone
  readonly datasetCount: number
  readonly timingPresetCount: number
}

const TOPOLOGY_TONE_COLOR: Readonly<Record<StatusTextTone, string>> = {
  success: 'var(--success)',
  danger: 'var(--destructive)',
  warning: 'var(--warning)',
  info: 'var(--primary)',
  neutral: 'var(--cf-line-overlay-strong)',
}

function buildTopologyData(props: GatewayTestTopologyProps): TopologyData {
  const endpoints = props.gateways.flatMap((gateway) => gateway.endpoints)
  const gatewayReady = (
    props.gatewaysLoaded
    && !props.gatewaysFailed
    && props.gateways.length > 0
    && endpoints.length > 0
  )
  const gateways: readonly TopologyGateway[] = props.gateways.map((gateway) => {
    const ready = gateway.endpoints.length > 0
    return {
      id: gateway.id,
      name: gateway.name,
      status: ready ? translate("已就绪") : translate("待配置"),
      tone: ready ? 'success' : 'neutral',
      endpointCount: gateway.endpoints.length,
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
    ? translate("{value0} 个", { value0: (props.monitorCount) })
    : `${props.enabledMonitorCount} / ${props.monitorCount}`

  return {
    sources: [
      {
        key: 'monitors',
        title: translate("实时监控"),
        badge: props.monitorsLoaded ? monitorBadge : '—',
        to: '/monitors',
        icon: <RadioTowerIcon className="size-3" />,
      },
      {
        key: 'tasks',
        title: translate("测试任务"),
        badge: props.tasksLoaded ? translate("{value0} 个", { value0: (props.taskCount) }) : '—',
        to: '/tasks',
        icon: <PlayIcon className="size-3" />,
      },
      {
        key: 'self-test',
        title: translate("内置自测"),
        badge: props.tasksLoaded
          ? props.selfTestAvailable
            ? translate("可运行")
            : translate("未就绪")
          : '—',
        to: '/tasks',
        icon: <ActivityIcon className="size-3" />,
      },
    ],
    gateways,
    gatewayTone: props.gatewaysFailed
      ? 'danger'
      : gatewayReady
        ? 'success'
        : 'neutral',
    gatewayCount: props.gateways.length,
    endpointCount: endpoints.length,
    upstreamStatus: props.upstreamFailed
      ? translate("读取失败")
      : upstreamLoading
        ? translate("读取中")
        : upstreamReady
          ? translate("已就绪")
          : translate("待准备"),
    upstreamTone: props.upstreamFailed
      ? 'danger'
      : upstreamReady
        ? 'success'
        : 'neutral',
    datasetCount: props.datasetCount,
    timingPresetCount: props.timingPresetCount,
  }
}

interface TopologyShellProps {
  readonly children: ReactNode
  readonly embedded?: boolean
}

interface TopologyDotProps {
  readonly tone?: StatusTextTone
}

interface TopologyNodeProps {
  readonly children: ReactNode
  readonly className?: string
}

interface TopologyRowProps {
  readonly label: ReactNode
  readonly value: ReactNode
}

interface TopologySourceStackProps {
  readonly sources: readonly TopologySource[]
}

interface TopologyArrowProps {
  readonly className?: string
}

interface TopologyDataProps {
  readonly data: TopologyData
}

interface TopologyGatewayListProps extends TopologyDataProps {
  readonly max?: number
  readonly className?: string
}

interface TopologyGatewaySummaryProps extends TopologyDataProps {
  readonly className?: string
}

function TopologyShell(props: TopologyShellProps) {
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
      <div className="@container relative overflow-hidden">
        {content}
      </div>
    )
  }

  return (
    <SurfaceCard bare className="@container relative overflow-hidden">
      {content}
    </SurfaceCard>
  )
}

function TopologyDot(props: TopologyDotProps) {
  return (
    <span
      className="inline-block size-[7px] shrink-0 rounded-full"
      style={{ backgroundColor: TOPOLOGY_TONE_COLOR[props.tone ?? 'neutral'] }}
      aria-hidden="true"
    />
  )
}

function TopologyNode(props: TopologyNodeProps) {
  return (
    <div className={`min-w-0 rounded-xl border border-(--cf-line-strong) bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${props.className ?? ''}`}>
      {props.children}
    </div>
  )
}

function TopologyRow(props: TopologyRowProps) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 px-3 py-2.5">
      <span className="min-w-0 truncate text-ui-2xs text-muted-foreground">{props.label}</span>
      <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-ui-2xs text-foreground">
        {props.value}
      </span>
    </div>
  )
}

function TopologySourceStack(props: TopologySourceStackProps) {
  return (
    <div className="grid gap-2">
      {props.sources.map((source) => (
        <LocaleLink
          key={source.key}
          to={source.to}
          aria-label={translate("查看{value0}", { value0: (source.title) })}
          className="group flex h-11 min-w-0 items-center gap-1 rounded-xl border border-(--cf-line-strong) bg-card px-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="shrink-0 text-muted-foreground">{source.icon}</span>
          <span className="min-w-0 flex-1 truncate text-ui-2xs font-medium text-foreground @2xl:text-ui-xs">{source.title}</span>
          <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-(--cf-surface-recessed) px-1 text-ui-2xs text-muted-foreground tabular-nums">
            {source.badge}
          </span>
        </LocaleLink>
      ))}
    </div>
  )
}

function TopologyArrowRight(props: TopologyArrowProps) {
  return (
    <span className={`items-center text-(--cf-line-overlay-strong) ${props.className ?? ''}`} aria-hidden="true">
      <span className="h-px min-w-1 flex-1 bg-current" />
      <ChevronRightIcon className="-ml-1.5 size-3.5 shrink-0" strokeWidth={1.75} />
    </span>
  )
}

function TopologyArrowDown(props: TopologyArrowProps) {
  return (
    <span className={`flex-col items-center text-(--cf-line-overlay-strong) ${props.className ?? ''}`} aria-hidden="true">
      <span className="h-3 w-px bg-current" />
      <ChevronRightIcon className="-mt-1.5 size-3.5 shrink-0 rotate-90" strokeWidth={1.75} />
    </span>
  )
}

function TopologyElbowIn() {
  return (
    <svg
      viewBox="0 0 48 148"
      preserveAspectRatio="none"
      className="hidden h-[148px] w-12 shrink-0 text-(--cf-line-overlay-strong) @lg:block"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M0 22 H16 Q24 22 24 30 V64 Q24 74 34 74 H48" />
        <path d="M0 74 H48" />
        <path d="M0 126 H16 Q24 126 24 118 V84 Q24 74 34 74" />
        <path d="M44 70 L48 74 L44 78" />
      </g>
    </svg>
  )
}

function TopologyGatewayHeader(props: TopologyDotProps) {
  return (
    <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3">
      <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">{translate("测试目标网关")}</span>
      <TopologyDot tone={props.tone} />
    </div>
  )
}

function TopologyGatewayList(props: TopologyGatewayListProps) {
  if (props.data.gateways.length === 0) {
    return (
      <LocaleLink
        to="/gateways"
        className={`flex h-10 items-center gap-1 px-3 text-ui-2xs text-muted-foreground outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${props.className ?? ''}`}
      >
        {' '}{translate("尚未接入网关")}{' '}<ChevronRightIcon className="ml-auto size-3" aria-hidden="true" />
      </LocaleLink>
    )
  }
  const max = props.max ?? 2
  const visible = props.data.gateways.slice(0, max)
  const hidden = props.data.gateways.length - visible.length
  return (
    <div className={`divide-y divide-(--cf-line) ${props.className ?? ''}`}>
      {visible.map((gateway) => (
        <div
          key={gateway.id}
          className="flex min-w-0 items-center gap-2 px-3 py-2"
          title={translate("{value0} · {value1} · {value2} 个协议入口", { value0: (gateway.name), value1: (gateway.status), value2: (gateway.endpointCount) })}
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
        <LocaleLink
          to="/gateways"
          aria-label={translate("还有 {value0} 个网关，前往网关页面查看", { value0: (hidden) })}
          className="flex h-8 items-center gap-1 px-3 text-ui-2xs text-muted-foreground outline-none transition-colors hover:bg-(--cf-surface-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {' '}{translate("还有")}{' '}{hidden} {' '}{translate("个网关")}{' '}<ChevronRightIcon className="ml-auto size-3" aria-hidden="true" />
        </LocaleLink>
      ) : null}
    </div>
  )
}

function TopologyGatewaySummary(props: TopologyGatewaySummaryProps) {
  return (
    <div className={`border-t border-(--cf-line) px-3 py-2 text-ui-2xs text-muted-foreground ${props.className ?? ''}`}>
      {' '}{translate("共 {value0} 个网关 · {value1} 个协议入口", {
        value0: props.data.gatewayCount,
        value1: props.data.endpointCount,
      })}{' '}</div>
  )
}

function TopologyUpstreamCard(props: TopologyDataProps) {
  return (
    <TopologyNode>
      <div className="flex h-11 items-center gap-2 border-b border-(--cf-line) px-3">
        <ZapIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-ui-xs font-semibold text-foreground">{translate("模拟上游")}</span>
        <TopologyDot tone={props.data.upstreamTone} />
      </div>
      <div className="divide-y divide-(--cf-line)">
        <TopologyRow
          label={translate("测试数据")}
          value={<span className="tabular-nums">{props.data.datasetCount} {' '}{translate("套")}</span>}
        />
        <TopologyRow
          label={translate("时延预设")}
          value={<span className="tabular-nums">{props.data.timingPresetCount} {' '}{translate("个")}</span>}
        />
        <TopologyRow
          label={translate("状态")}
          value={(
            <span className="inline-flex items-center gap-1.5">
              <TopologyDot tone={props.data.upstreamTone} />
              {props.data.upstreamStatus}
            </span>
          )}
        />
      </div>
    </TopologyNode>
  )
}

interface GatewayTestTopologyViewProps extends GatewayTestTopologyProps {
  readonly embedded?: boolean
}

export function GatewayTestTopology(props: GatewayTestTopologyViewProps) {
  const data = buildTopologyData(props)
  return (
    <TopologyShell embedded={props.embedded}>
      <div className="grid items-stretch gap-2 @lg:grid-cols-[minmax(0,1fr)_48px_minmax(0,1.12fr)_32px_minmax(0,0.9fr)]">
        <TopologySourceStack sources={data.sources} />
        <div className="flex justify-center @lg:hidden">
          <TopologyArrowDown className="h-4" />
        </div>
        <div className="flex justify-center">
          <TopologyElbowIn />
        </div>
        <TopologyNode className="flex flex-col">
          <TopologyGatewayHeader tone={data.gatewayTone} />
          <TopologyGatewayList data={data} />
          <TopologyGatewaySummary data={data} className="mt-auto" />
        </TopologyNode>
        <div className="flex justify-center @lg:hidden">
          <TopologyArrowDown className="h-4" />
        </div>
        <TopologyArrowRight className="hidden h-4 self-center @lg:flex" />
        <TopologyUpstreamCard data={data} />
      </div>
    </TopologyShell>
  )
}
