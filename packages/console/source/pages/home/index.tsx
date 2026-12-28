import { useCallback, useEffect, useState } from 'react'
import {
  ArrowUpRightIcon,
  Clock3Icon,
  RadioTowerIcon,
  ShieldCheckIcon,
} from 'lucide-react'

import { useServiceState } from '@taicode/common-web/core'
import { Alert, AlertDescription, Button } from '@taicode/common-web/ui'
import {
  ColorThemeSwitcher,
  ThemeSwitcher,
} from '@taicode/common-web/ui'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { formatPercent } from '@taicode/common-base/format'

import {
  availabilityColorOf,
  availabilityLevelOf,
} from '@root/base/monitor-availability'
import { LanguageSwitcher } from '@root/base/layout/shared/language-switcher'
import { getActiveLocale, LocaleLink, translate } from '@root/locale'
import {
  formatRelativeTime,
} from '@root/pages/overview/widgets/monitor-overview-data'
import { MonitorOverviewSection } from '@root/pages/overview/widgets/monitor-overview-section'
import { useServices } from '@root/services/core'

import type { ReactNode } from 'react'

const HOME_REFRESH_INTERVAL_MILLISECONDS = 15_000

interface SummaryItemProps {
  readonly icon: ReactNode
  readonly label: string
  readonly value: string
  readonly meta: string
  readonly accent?: string
}

function SummaryItem(props: SummaryItemProps) {
  return (
    <div className="flex min-w-0 items-start gap-3 px-4 py-3.5">
      <span
        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-(--radius-ui-sm) bg-(--cf-surface-recessed)"
        style={props.accent === undefined ? undefined : { color: props.accent }}
        aria-hidden="true"
      >
        {props.icon}
      </span>
      <div className="min-w-0">
        <div className="text-ui-xs text-muted-foreground">{props.label}</div>
        <div className="mt-0.5 truncate font-mono text-ui-lg font-semibold text-foreground tabular-nums">
          {props.value}
        </div>
        <div className="mt-0.5 truncate text-ui-xs text-muted-foreground" title={props.meta}>
          {props.meta}
        </div>
      </div>
    </div>
  )
}

function formatSampleTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(getActiveLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function HomePage() {
  const mimicaiService = useServices().mimicai
  const { monitors, gateways } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null)

  const refresh = useCallback(async (silent: boolean) => {
    if (!silent) setRefreshing(true)
    try {
      const [monitorResult] = await Promise.allSettled([
        mimicaiService.loadMonitorOverview({ silent }),
        mimicaiService.loadGateways({ silent: true }),
      ])
      if (monitorResult.status === 'fulfilled') {
        setRefreshedAt(new Date())
      }
    } finally {
      if (!silent) setRefreshing(false)
    }
  }, [mimicaiService])

  useEffect(() => {
    let disposed = false
    void refresh(false)

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh(true)
      }
    }, HOME_REFRESH_INTERVAL_MILLISECONDS)
    const handleVisibilityChange = () => {
      if (!disposed && document.visibilityState === 'visible') {
        void refresh(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      disposed = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [refresh])

  const activeMonitors = monitors.monitors.filter((monitor) => monitor.enabled)
  const availabilityTotals = monitors.monitors.reduce(
    (total, monitor) => ({
      success: total.success + monitor.summary.availability.success,
      total: total.total + monitor.summary.availability.total,
    }),
    { success: 0, total: 0 },
  )
  const availabilityRate = availabilityTotals.total === 0
    ? null
    : availabilityTotals.success / availabilityTotals.total
  const availabilityLevel = availabilityLevelOf({
    success: availabilityTotals.success,
    failed: availabilityTotals.total - availabilityTotals.success,
    total: availabilityTotals.total,
    successRate: availabilityRate,
  })
  const latestSampleTime = monitors.monitors
    .map((monitor) => monitor.lastSampleTime)
    .filter((value): value is string => value !== null)
    .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] ?? null
  const monitorLoadFailed = monitors.error !== null && !monitors.loaded
  const refreshedLabel = refreshedAt === null
    ? null
    : refreshedAt.toLocaleTimeString(getActiveLocale(), {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[1480px] items-center justify-between gap-3 px-4 sm:px-6">
          <LocaleLink
            to="/"
            className="flex min-w-0 items-center gap-2 rounded-(--radius-ui-sm) outline-none transition-opacity hover:opacity-75 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-6 shrink-0 place-items-center rounded-(--radius-ui-xs) bg-(--cf-primary-soft) text-(--cf-primary-fill)">
              <RadioTowerIcon className="size-3.5" aria-hidden="true" />
            </span>
            <span className="shrink-0 text-ui-sm font-bold tracking-wide">MIMICAI</span>
            <span className="hidden text-ui-xs text-muted-foreground sm:inline">
              {' '}{translate("实时监控")}{' '}
            </span>
          </LocaleLink>

          <div className="flex items-center gap-1 sm:gap-2">
            <LanguageSwitcher />
            <ColorThemeSwitcher />
            <ThemeSwitcher />
            <Button asChild variant="outline" size="sm">
              <LocaleLink to="/overview">
                <span className="sm:hidden">{translate("控制台")}</span>
                <span className="hidden sm:inline">{translate("进入控制台")}</span>
                <ArrowUpRightIcon aria-hidden="true" />
              </LocaleLink>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1480px] space-y-5 px-4 pb-10 pt-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-ui-xl font-semibold text-foreground">
              {' '}{translate("实时监控")}{' '}
            </h1>
            <p className="mt-1 text-ui-xs text-muted-foreground">
              {' '}{translate("目标网关的可用性、延迟与速度损失实时概览")}{' '}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-ui-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock3Icon className="size-3.5" aria-hidden="true" />
              {refreshedLabel === null
                ? translate("每 15 秒自动刷新")
                : translate("每 15 秒自动刷新 · 已于 {value0} 更新", { value0: refreshedLabel })}
            </span>
            <RefreshButton
              label={translate("刷新")}
              loading={refreshing}
              onClick={() => { void refresh(false) }}
            />
          </div>
        </div>

        {monitorLoadFailed ? (
          <Alert variant="destructive">
            <AlertDescription>
              {' '}{translate("实时监控加载失败，请刷新重试。")}{' '}
            </AlertDescription>
          </Alert>
        ) : null}

        <section
          aria-label={translate("实时监控概览")}
          className="grid overflow-hidden rounded-(--radius-ui-lg) border border-border bg-card sm:grid-cols-3"
        >
          <div className="border-b border-border sm:border-b-0 sm:border-r">
            <SummaryItem
              icon={<RadioTowerIcon className="size-4" aria-hidden="true" />}
              label={translate("运行中监控")}
              value={monitors.loaded
                ? `${activeMonitors.length} / ${monitors.monitors.length}`
                : '—'}
              meta={translate("已启用的实时监控任务")}
              accent="var(--success)"
            />
          </div>
          <div className="border-b border-border sm:border-b-0 sm:border-r">
            <SummaryItem
              icon={<ShieldCheckIcon className="size-4" aria-hidden="true" />}
              label={translate("目标网关可用性")}
              value={availabilityRate === null ? translate("无数据") : formatPercent(availabilityRate)}
              meta={translate("所有监控请求的综合成功率")}
              accent={availabilityColorOf(availabilityLevel)}
            />
          </div>
          <div>
            <SummaryItem
              icon={<Clock3Icon className="size-4" aria-hidden="true" />}
              label={translate("最近监控采样")}
              value={latestSampleTime === null ? translate("尚未采样") : formatRelativeTime(latestSampleTime)}
              meta={latestSampleTime === null
                ? translate("尚无采样记录")
                : formatSampleTime(latestSampleTime)}
            />
          </div>
        </section>

        <section className="min-w-0 space-y-3">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <h2 className="text-ui-md font-semibold text-foreground">
              {' '}{translate("监控指标")}{' '}
            </h2>
            {monitors.loaded ? (
              <span className="text-ui-xs text-muted-foreground">
                {translate("{value0} 个监控", { value0: monitors.monitors.length })}
              </span>
            ) : null}
          </div>
          <MonitorOverviewSection
            monitors={monitors.monitors}
            loaded={monitors.loaded}
            failed={monitorLoadFailed}
            protocols={gateways.protocols}
          />
        </section>
      </main>
    </div>
  )
}
