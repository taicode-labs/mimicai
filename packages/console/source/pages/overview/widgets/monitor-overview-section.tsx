import { useEffect, useState } from 'react'
import {
  ChevronRightIcon,
  RadioTowerIcon,
} from 'lucide-react'

import {
  SurfaceCard,
} from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Button } from '@taicode/common-web/ui'

import { useServices } from '@root/services/core'

import type {
  DatasetProtocol,
  MonitorView,
} from '@root/services/mimicai'

import { OverviewMonitorCard } from './monitor-card'
import {
  OVERVIEW_WINDOW_DAYS,
  gatewayMonitorRank,
  gatewayTrendState,
  groupMonitorsByGateway,
  trendFromDetail,
  type GatewayMonitorGroup,
  type OverviewTrendState,
} from './monitor-overview-data'

const MONITOR_SECTION_ID = 'overview-monitor-section-title'

interface MonitorOverviewSectionProps {
  readonly monitors: readonly MonitorView[]
  readonly loaded: boolean
  readonly failed: boolean
  readonly protocols: readonly DatasetProtocol[]
  readonly refreshVersion: number
}

interface GatewayMonitorCardProps {
  readonly group: GatewayMonitorGroup
  readonly trendState: OverviewTrendState
}

function GatewayMonitorTrendCard(props: GatewayMonitorCardProps) {
  return (
    <OverviewMonitorCard
      group={props.group}
      trend={props.trendState.data}
      loading={props.trendState.loading}
      failed={props.trendState.failed}
    />
  )
}

export function MonitorOverviewSection(props: MonitorOverviewSectionProps) {
  const mimicaiService = useServices().mimicai
  const [trendStates, setTrendStates] = useState<Record<string, OverviewTrendState>>({})

  useEffect(() => {
    const targets = props.monitors.filter((monitor) => (
      monitor.windowDays !== OVERVIEW_WINDOW_DAYS
    ))
    if (targets.length === 0) {
      setTrendStates({})
      return
    }

    let cancelled = false
    setTrendStates((current) => {
      const next: Record<string, OverviewTrendState> = {}
      for (const monitor of targets) {
        next[monitor.id] = {
          data: current[monitor.id]?.data ?? null,
          loading: true,
          failed: false,
        }
      }
      return next
    })

    void Promise.all(targets.map(async (monitor) => {
      try {
        return {
          monitorId: monitor.id,
          detail: await mimicaiService.getMonitor(
            monitor.id,
            OVERVIEW_WINDOW_DAYS,
          ),
        }
      } catch {
        return {
          monitorId: monitor.id,
          detail: null,
        }
      }
    })).then((results) => {
      if (cancelled) return
      const next: Record<string, OverviewTrendState> = {}
      for (const result of results) {
        next[result.monitorId] = result.detail === null
          ? {
              data: null,
              loading: false,
              failed: true,
            }
          : {
              data: trendFromDetail(result.detail),
              loading: false,
              failed: false,
            }
      }
      setTrendStates(next)
    })

    return () => {
      cancelled = true
    }
  }, [mimicaiService, props.monitors, props.refreshVersion])

  const gatewayGroups = groupMonitorsByGateway(props.monitors, props.protocols)
    .sort((left, right) => {
      const rankDifference = gatewayMonitorRank(left) - gatewayMonitorRank(right)
      if (rankDifference !== 0) return rankDifference
      const leftTime = new Date(left.lastSampleTime ?? left.primary.updatedTime).getTime()
      const rightTime = new Date(right.lastSampleTime ?? right.primary.updatedTime).getTime()
      return rightTime - leftTime
    })

  return (
    <section
      aria-labelledby={MONITOR_SECTION_ID}
      className="min-w-0 space-y-3"
    >
      <h2 id={MONITOR_SECTION_ID} className="sr-only">
        实时监控
      </h2>

      {!props.loaded ? (
        <SurfaceCard bare>
          <div className="flex min-h-[190px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
            {props.failed ? '实时监控加载失败，请刷新重试。' : '正在读取实时监控...'}
          </div>
        </SurfaceCard>
      ) : props.monitors.length === 0 ? (
        <SurfaceCard bare>
          <div className="flex min-h-[190px] flex-col items-center justify-center px-6 py-7 text-center">
            <span className="grid size-10 place-items-center rounded-full bg-(--cf-surface-recessed) text-muted-foreground">
              <RadioTowerIcon className="size-4" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-ui-sm font-semibold text-foreground">
              还没有实时监控
            </h3>
            <p className="mt-1 max-w-[360px] text-ui-xs leading-5 text-muted-foreground">
              开启后会持续记录每个网关的延迟损失与速度损失。
            </p>
            <div className="mt-4">
              <Button asChild size="sm">
                <RouterNavigationLink to="/monitors">
                  配置实时监控
                  <ChevronRightIcon aria-hidden="true" />
                </RouterNavigationLink>
              </Button>
            </div>
          </div>
        </SurfaceCard>
      ) : (
        <div className="grid min-w-0 gap-3 min-[1024px]:grid-cols-2 min-[1440px]:grid-cols-3">
          {gatewayGroups.map((group) => (
            <GatewayMonitorTrendCard
              key={group.gatewayId}
              group={group}
              trendState={gatewayTrendState(group, trendStates)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
