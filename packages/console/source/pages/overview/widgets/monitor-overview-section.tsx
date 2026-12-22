import {
  ChevronRightIcon,
  RadioTowerIcon,
} from 'lucide-react'

import {
  SurfaceCard,
} from '@taicode/common-web/components'
import { Button } from '@taicode/common-web/ui'

import type {
  DatasetProtocol,
  MonitorView,
} from '@root/services/mimicai'

import { OverviewMonitorCard } from './monitor-card'
import {
  sortOverviewMonitors,
  trendFromMonitor,
} from './monitor-overview-data'
import { LocaleLink, translate } from '@root/locale'

const MONITOR_SECTION_ID = 'overview-monitor-section-title'

interface MonitorOverviewSectionProps {
  readonly monitors: readonly MonitorView[]
  readonly loaded: boolean
  readonly failed: boolean
  readonly protocols: readonly DatasetProtocol[]
}

export function MonitorOverviewSection(props: MonitorOverviewSectionProps) {
  const protocolById = new Map(props.protocols.map((protocol) => [protocol.id, protocol]))
  const monitors = sortOverviewMonitors(props.monitors)

  return (
    <section
      aria-labelledby={MONITOR_SECTION_ID}
      className="min-w-0 space-y-3"
    >
      <h2 id={MONITOR_SECTION_ID} className="sr-only">
        {' '}{translate("实时监控")}{' '}</h2>

      {!props.loaded ? (
        <SurfaceCard bare>
          <div className="flex min-h-[190px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
            {props.failed ? translate("实时监控加载失败，请刷新重试。") : translate("正在读取实时监控...")}
          </div>
        </SurfaceCard>
      ) : props.monitors.length === 0 ? (
        <SurfaceCard bare>
          <div className="flex min-h-[190px] flex-col items-center justify-center px-6 py-7 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
              <RadioTowerIcon className="size-4" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-ui-sm font-semibold text-foreground">
              {' '}{translate("还没有实时监控")}{' '}</h3>
            <p className="mt-1 max-w-[360px] text-ui-xs leading-5 text-muted-foreground">
              {' '}{translate("开启后会持续记录每个网关的延迟损失、耗时损失与速度损失。")}{' '}</p>
            <div className="mt-4">
              <Button asChild size="sm">
                <LocaleLink to="/monitors">
                  {' '}{translate("配置实时监控")}{' '}<ChevronRightIcon aria-hidden="true" />
                </LocaleLink>
              </Button>
            </div>
          </div>
        </SurfaceCard>
      ) : (
        <div className="grid min-w-0 gap-3 min-[1024px]:grid-cols-2 min-[1440px]:grid-cols-3">
          {monitors.map((monitor) => {
            return (
              <OverviewMonitorCard
                key={monitor.id}
                monitor={monitor}
                protocol={protocolById.get(
                  monitor.experimentSpecification.gatewayEndpoint.protocol,
                ) ?? null}
                trend={trendFromMonitor(monitor)}
                loading={false}
                failed={false}
              />
            )
          })}
        </div>
      )}
    </section>
  )
}
