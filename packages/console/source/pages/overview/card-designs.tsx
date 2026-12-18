import { useEffect, useMemo, useState } from 'react'

import { useServiceState } from '@taicode/common-web/core'
import { SurfaceCard } from '@taicode/common-web/components'

import { ManageContent } from '@root/base/layout/manage/layout'
import { useServices } from '@root/services/core'

import { FlowDesignGallery } from './widgets/flow-designs'
import { MonitorCardDesignGallery } from './widgets/monitor-card-designs'
import {
  OVERVIEW_WINDOW_DAYS,
  gatewayMonitorRank,
  gatewayTrendState,
  groupMonitorsByGateway,
  trendFromDetail,
  type OverviewMonitorTrend,
  type OverviewTrendState,
} from './widgets/monitor-overview-data'

function roundTo(value: number, fractionDigits: number): number {
  return Number(value.toFixed(fractionDigits))
}

/** 选稿页专用：真实样本不足时构造形状可辨的演示曲线，不影响正式页面数据。 */
function buildDemoTrend(trend: OverviewMonitorTrend | null): OverviewMonitorTrend {
  const latencyBase = Math.max(trend?.latencyAverageMilliseconds ?? 1.2, 0.15)
  const generationBase = Math.max((trend?.generationSpeedLossAverage ?? 0.0003) * 100, 0.01)
  const throughputBase = Math.max((trend?.throughputSpeedLossAverage ?? 0.0006) * 100, 0.01)
  const now = Date.now()
  const buckets = Array.from({ length: 28 }, (_, index) => {
    const time = new Date(now - (27 - index) * 6 * 60 * 60 * 1000)
    return {
      startTime: time.toISOString(),
      sampleCount: 6,
      gatewayLatencyMilliseconds: roundTo(
        latencyBase * (1 + 0.34 * Math.sin(index / 2.6) + 0.15 * Math.cos(index / 5.1)),
        3,
      ),
      generationSpeedLossPercent: roundTo(
        generationBase * (1 + 0.44 * Math.sin(index / 3.4 + 0.7)),
        3,
      ),
      throughputSpeedLossPercent: roundTo(
        throughputBase * (1 + 0.52 * Math.cos(index / 4.2)),
        3,
      ),
    }
  })
  return {
    buckets,
    sampleCount: 168,
    latencyAverageMilliseconds: latencyBase,
    generationSpeedLossAverage: generationBase / 100,
    throughputSpeedLossAverage: throughputBase / 100,
  }
}

export function MonitorCardDesignsPage() {
  const mimicaiService = useServices().mimicai
  const {
    monitors,
    gateways,
    tasks,
    datasets,
    timingPresets,
  } = useServiceState(mimicaiService)
  const [trendStates, setTrendStates] = useState<Record<string, OverviewTrendState>>({})
  const [selectedGatewayId, setSelectedGatewayId] = useState<string | null>(null)
  const [demoOverride, setDemoOverride] = useState<boolean | null>(null)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitors(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
      mimicaiService.loadDatasets(),
      mimicaiService.loadTimingPresets(),
    ])
  }, [mimicaiService])

  useEffect(() => {
    const targets = monitors.monitors.filter((monitor) => (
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
          detail: await mimicaiService.getMonitor(monitor.id, OVERVIEW_WINDOW_DAYS),
        }
      } catch {
        return { monitorId: monitor.id, detail: null }
      }
    })).then((results) => {
      if (cancelled) return
      const next: Record<string, OverviewTrendState> = {}
      for (const result of results) {
        next[result.monitorId] = result.detail === null
          ? { data: null, loading: false, failed: true }
          : { data: trendFromDetail(result.detail), loading: false, failed: false }
      }
      setTrendStates(next)
    })

    return () => {
      cancelled = true
    }
  }, [mimicaiService, monitors.monitors])

  const groups = useMemo(() => (
    groupMonitorsByGateway(monitors.monitors, gateways.protocols)
      .sort((left, right) => {
        const rankDifference = gatewayMonitorRank(left) - gatewayMonitorRank(right)
        if (rankDifference !== 0) return rankDifference
        return left.gatewayName.localeCompare(right.gatewayName, 'zh-CN')
      })
  ), [monitors.monitors, gateways.protocols])

  const selectedGroup = groups.find((group) => group.gatewayId === selectedGatewayId)
    ?? groups[0]
    ?? null
  const trendState = selectedGroup === null
    ? null
    : gatewayTrendState(selectedGroup, trendStates)
  const realTrend = trendState?.data ?? null
  const realBucketCount = realTrend?.buckets.filter((bucket) => (
    bucket.gatewayLatencyMilliseconds !== null
  )).length ?? 0
  const usingDemo = demoOverride ?? realBucketCount < 3
  const demoTrend = useMemo(() => buildDemoTrend(realTrend), [realTrend])
  const displayTrend = usingDemo ? demoTrend : realTrend

  const taskCount = tasks.tasks.length
  const selfTestAvailable = tasks.loaded && tasks.tasks.some((task) => task.builtIn)
  const modelConfiguredCount = gateways.gateways.filter((gateway) => (
    gateway.defaultModel !== null && gateway.defaultModel.trim() !== ''
  )).length
  const datasetsFailed = datasets.error !== null && !datasets.loaded
  const timingPresetsFailed = timingPresets.error !== null && !timingPresets.loaded
  const datasetCount = datasets.data?.list.filter((dataset) => dataset.installed).length ?? 0

  return (
    <ManageContent
      title="概览设计选稿"
      description="实时监控卡片当前使用方案 10；测试链路最终采用方案 01「三节点主链路」。"
    >
      <section className="min-w-0 space-y-3">
        <header className="min-w-0">
          <h3 className="text-ui-md font-semibold text-foreground">实时监控卡片</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            保留方案 01 / 04 / 10，概览页当前使用方案 10。
          </p>
        </header>
        {groups.length === 0 ? (
          <SurfaceCard bare>
            <div className="flex min-h-[180px] items-center justify-center px-6 text-ui-xs text-muted-foreground">
              {monitors.loaded ? '还没有实时监控，无法预览卡片设计。' : '正在读取实时监控...'}
            </div>
          </SurfaceCard>
        ) : (
          <>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            {groups.length > 1 ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {groups.map((group) => {
                  const active = group.gatewayId === selectedGroup?.gatewayId
                  return (
                    <button
                      key={group.gatewayId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedGatewayId(group.gatewayId)}
                      className={`inline-flex h-7 cursor-pointer items-center rounded-(--radius-ui-sm) border px-2.5 text-ui-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
                        active
                          ? 'border-(--cf-line-strong) bg-(--cf-surface-elevated) font-medium text-foreground'
                          : 'border-transparent text-muted-foreground hover:bg-(--cf-surface-hover) hover:text-foreground'
                      }`}
                    >
                      {group.gatewayName}
                    </button>
                  )
                })}
              </div>
            ) : null}
            <div className="flex min-w-0 items-center gap-2 text-ui-xs text-muted-foreground">
              <span className="shrink-0">曲线数据</span>
              <span className="inline-flex overflow-hidden rounded-(--radius-ui-sm) border border-(--cf-line)">
                <button
                  type="button"
                  aria-pressed={!usingDemo}
                  onClick={() => setDemoOverride(false)}
                  className={`h-6 cursor-pointer px-2 text-ui-2xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    usingDemo
                      ? 'text-muted-foreground hover:bg-(--cf-surface-hover)'
                      : 'bg-(--cf-surface-elevated) font-medium text-foreground'
                  }`}
                >
                  真实数据
                </button>
                <button
                  type="button"
                  aria-pressed={usingDemo}
                  onClick={() => setDemoOverride(true)}
                  className={`h-6 cursor-pointer border-l border-(--cf-line) px-2 text-ui-2xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    usingDemo
                      ? 'bg-(--cf-surface-elevated) font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-(--cf-surface-hover)'
                  }`}
                >
                  演示曲线
                </button>
              </span>
              {usingDemo ? (
                <span className="min-w-0 truncate">
                  真实样本仅 {realBucketCount} 个时间桶，演示曲线只用于判断卡片设计
                </span>
              ) : null}
            </div>
          </div>
          <MonitorCardDesignGallery
            group={selectedGroup!}
            trend={displayTrend}
            loading={!usingDemo && (trendState?.loading ?? false)}
            failed={trendState?.failed ?? false}
          />
          </>
        )}
      </section>

      <section className="min-w-0 space-y-3">
        <header className="min-w-0">
          <h3 className="text-ui-md font-semibold text-foreground">测试链路</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            最终采用方案 01「三节点主链路」，已应用到概览页；其余方案保留用于对照。
          </p>
        </header>
        <FlowDesignGallery
          tasksLoaded={tasks.loaded}
          taskCount={taskCount}
          monitorsLoaded={monitors.loaded}
          enabledMonitorCount={monitors.monitors.filter((monitor) => monitor.enabled).length}
          monitorCount={monitors.monitors.length}
          selfTestAvailable={selfTestAvailable}
          gatewaysLoaded={gateways.loaded}
          gatewaysFailed={gateways.error !== null && !gateways.loaded}
          gateways={gateways.gateways}
          protocols={gateways.protocols}
          modelConfiguredCount={modelConfiguredCount}
          datasetsLoaded={datasets.loaded}
          upstreamFailed={datasetsFailed || timingPresetsFailed}
          datasetCount={datasetCount}
          timingPresetsLoaded={timingPresets.loaded}
          timingPresetCount={timingPresets.timingPresets.length}
        />
      </section>
    </ManageContent>
  )
}
