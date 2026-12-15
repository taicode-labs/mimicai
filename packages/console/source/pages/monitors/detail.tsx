import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftIcon,
  PlayIcon,
  RadioTowerIcon,
  TimerIcon,
  TriangleAlertIcon,
  ZapIcon,
} from 'lucide-react'

import {
  defineSearch,
  searchField,
  useCore,
  useNavigate,
  useServiceState,
  type SearchOf,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import {
  DateRangePresetSelect,
  IdCell,
  LoadingState,
  Stat,
  StatGroup,
  StatusText,
  SurfaceCard,
} from '@taicode/common-web/components'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
import { formatDate } from '@taicode/common-base/datetime'
import {
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'
import {
  Alert,
  AlertDescription,
  Button,
  Progress,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { GatewayReference, ProtocolReference } from '@root/base/reference'
import {
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'
import { speedLossRatio } from '@root/gateway-loss'
import { measurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import { MonitorCharts } from './widgets/monitor-charts'
import { MonitorSampleTable } from './widgets/monitor-sample-table'

import type { MonitorDetail } from '@root/services/mimicai'

export const monitorDetailSearch = defineSearch({
  monitorId: searchField.string(),
})

export type MonitorDetailSearch = SearchOf<typeof monitorDetailSearch>

const POLL_INTERVAL_MS = 2_000
const WINDOW_OPTIONS = [
  { value: 1, label: '当天' },
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
  { value: 90, label: '90 天' },
] as const

interface ErrorDistributionProps {
  readonly detail: MonitorDetail
}

function ErrorDistribution(props: ErrorDistributionProps) {
  const { errors } = props.detail
  const maximum = Math.max(1, ...errors.map((item) => item.count))

  return (
    <SurfaceCard
      title="错误分布"
      description={`最近 ${props.detail.analysisWindowDays} 天正式样本中的失败错误码`}
      bodyClassName="p-4"
    >
      {errors.length === 0 ? (
        <div className="flex min-h-20 items-center justify-center rounded-(--radius-ui-md) bg-muted/40 px-4 text-ui-sm text-muted-foreground">
          当前统计窗口内没有失败样本
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {errors.map((item) => (
            <li key={item.code} className="grid gap-2 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(120px,0.8fr)_56px] sm:items-center sm:gap-4">
              <code className="min-w-0 break-all font-mono text-ui-xs text-destructive">
                {item.code}
              </code>
              <Progress
                value={(item.count / maximum) * 100}
                className="h-1.5"
                aria-label={`${item.code} 占最高错误数的比例`}
              />
              <span className="text-right font-mono text-ui-xs text-muted-foreground">
                {item.count} 次
              </span>
            </li>
          ))}
        </ul>
      )}
    </SurfaceCard>
  )
}

export function MonitorDetailPage(props: WebRouteComponentProps<'detail', MonitorDetailSearch, MonitorDetail>) {
  const { search, data } = props
  const { monitorId } = search
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<MonitorDetail | null>(data)
  const [windowDays, setWindowDays] = useState<number | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [sampling, setSampling] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const requestId = useRef(0)

  async function refresh(initial: boolean, requestedWindowDays = windowDays) {
    const current = ++requestId.current
    if (initial) {
      setLoading(true)
      setError(null)
    } else {
      setRefreshing(true)
    }
    try {
      const next = await mimicaiService.getMonitor(monitorId, requestedWindowDays)
      if (current !== requestId.current) return
      setDetail(next)
      setError(null)
    } catch (cause) {
      if (current === requestId.current) setError(cause)
    } finally {
      if (current === requestId.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    setDetail(data)
    setWindowDays(undefined)
    setLoading(false)
    setError(null)
    void mimicaiService.loadTasks()
    return () => {
      requestId.current += 1
    }
  }, [data, mimicaiService, monitorId])

  const pollingEnabled = detail?.enabled === true

  useEffect(() => {
    if (!pollingEnabled) return
    let disposed = false
    let timer: number | undefined

    const schedule = () => {
      timer = window.setTimeout(() => {
        void mimicaiService.getMonitor(monitorId, windowDays)
          .then((next) => {
            if (disposed) return
            setDetail(next)
            setError(null)
            if (next.enabled) schedule()
          })
          .catch((cause: unknown) => {
            if (disposed) return
            setError(cause)
            schedule()
          })
      }, POLL_INTERVAL_MS)
    }

    schedule()
    return () => {
      disposed = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [mimicaiService, monitorId, pollingEnabled, windowDays])

  async function changeWindow(value: string) {
    if (value === '') return
    const nextWindow = Number(value)
    setWindowDays(nextWindow)
    await refresh(false, nextWindow)
  }

  async function sampleNow() {
    setSampling(true)
    try {
      const started = await mimicaiService.sampleMonitor(monitorId)
      if (started) {
        toaster.success('已开始一次采样，结果写入后会自动出现在当前页面')
        if (!pollingEnabled) {
          window.setTimeout(() => { void refresh(false) }, 1_200)
        }
      } else {
        toaster.info('已有采样正在执行，请稍后刷新')
      }
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setSampling(false)
    }
  }

  const selectedProtocol = tasks.protocols.find((item) => item.id === detail?.protocol)
  const labels = measurementLabels(selectedProtocol, detail?.streaming ?? true)
  const speedLoss = detail === null
    ? null
    : speedLossRatio(detail.summary.generationSpeedAvg, detail.expectedGenerationSpeed)
  const configuredWindow = detail?.analysisWindowDays ?? windowDays ?? 7
  const availableWindowOptions = WINDOW_OPTIONS.filter((option) => (
    detail === null || option.value <= detail.retentionDays
  ))
  const windowOptions = detail === null || availableWindowOptions.some((option) => (
    option.value === configuredWindow
  ))
    ? availableWindowOptions
    : [
        ...availableWindowOptions,
        { value: configuredWindow, label: `${configuredWindow} 天` },
      ].sort((left, right) => left.value - right.value)

  return (
    <ManageContent
      title={detail?.name ?? '实时监控'}
      description={detail === null ? '查看持续采样状态、滚动窗口指标与最近样本。' : (
        <span className="inline-flex flex-wrap items-center gap-2">
          <StatusText tone={detail.enabled ? statusTone(detail.lastStatus ?? 'pending') : 'neutral'}>
            {monitorStatusLabel(detail.lastStatus, detail.enabled)}
          </StatusText>
          <GatewayReference
            name={detail.gatewayName}
            fields={[
              { label: '网关标识', value: detail.gatewayId, mono: true },
              ...(detail.description === null ? [] : [{ label: '监控说明', value: detail.description }]),
            ]}
          />
          <ProtocolReference
            protocol={detail.protocol}
            label={selectedProtocol?.title}
            fields={[
              { label: '模型', value: detail.model, mono: true },
              { label: '请求路径', value: detail.path, mono: true },
            ]}
          />
          <IdCell value={detail.id} />
        </span>
      )}
      toolbar={(
        <div className="flex flex-wrap shrink-0 items-center gap-2">
          <ResponsiveActionButton
            type="button"
            variant="outline"
            icon={<ArrowLeftIcon />}
            label="返回列表"
            onClick={() => navigate({ to: '/monitors' })}
          />
          {detail === null ? null : (
            <ResponsiveActionButton
              type="button"
              variant="outline"
              icon={<PlayIcon />}
              label={sampling ? '采样中' : '立即采样'}
              disabled={sampling}
              onClick={() => { void sampleNow() }}
            />
          )}
          {detail === null ? null : (
            <DateRangePresetSelect
              value={configuredWindow}
              options={windowOptions}
              onChange={(value) => { void changeWindow(String(value)) }}
              ariaLabel="统计窗口"
            />
          )}
          <RefreshButton
            label="刷新"
            loading={refreshing}
            onClick={() => { void refresh(false) }}
          />
        </div>
      )}
    >
      {loading && detail === null ? (
        <LoadingState
          title="正在加载实时监控"
          description="读取监控配置、最近 n 天摘要、趋势时间桶与样本记录。"
        />
      ) : error !== null && detail === null ? (
        <ErrorDetails
          error={error}
          title="实时监控加载失败"
          action={(
            <Button variant="outline" size="sm" onClick={() => { void refresh(true) }}>
              重试
            </Button>
          )}
        />
      ) : detail === null ? null : (
        <div className="space-y-5">
          {error === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>
                状态刷新失败：{getErrorMessage(error)}
                {detail.enabled ? '。页面会继续自动重试。' : '。'}
              </AlertDescription>
            </Alert>
          )}

          {detail.enabled ? null : (
            <Alert variant="muted">
              <AlertDescription>
                当前监控已停用，不会继续按间隔采样；历史样本仍会保留到留存期结束，可点击刷新查看。
              </AlertDescription>
            </Alert>
          )}

          <section aria-label="网关损耗">
            <StatGroup columns={4}>
              <Stat
                label="采样状态"
                value={monitorStatusLabel(detail.lastStatus, detail.enabled)}
                hint={`每 ${formatDuration(detail.intervalMs)} · 最近 ${detail.windowDays} 天`}
                tone={detail.enabled && detail.lastStatus?.toLowerCase() === 'success'
                  ? 'success'
                  : detail.enabled && detail.lastStatus !== null
                    ? 'warning'
                    : 'default'}
                icon={RadioTowerIcon}
              />
              <Stat
                label="网关额外延迟 P50"
                value={formatMs(detail.summary.gatewayLatencyP50Ms)}
                hint={`平均 ${formatMs(detail.summary.gatewayLatencyAvgMs)} · P95 ${formatMs(detail.summary.gatewayLatencyP95Ms)}`}
                icon={TimerIcon}
              />
              <Stat
                label="生成速度折损"
                value={speedLoss === null ? '—' : formatPercent(speedLoss)}
                hint={detail.summary.generationSpeedAvg === null
                  ? '当前窗口暂无速度样本'
                  : `实测均值 ${formatSpeed(detail.summary.generationSpeedAvg, labels.speedUnit)} · 基准 ${formatSpeed(detail.expectedGenerationSpeed, labels.speedUnit)}`}
                icon={ZapIcon}
              />
              <Stat
                label="失败请求"
                value={`${detail.summary.failed} 条`}
                hint={detail.summary.total === 0
                  ? '当前窗口暂无正式样本'
                  : `失败率 ${formatPercent(detail.summary.failed / detail.summary.total)} · 共 ${detail.summary.total} 条`}
                tone={detail.summary.failed > 0 ? 'warning' : 'default'}
                icon={TriangleAlertIcon}
              />
            </StatGroup>
          </section>

          <MonitorCharts detail={detail} labels={labels} />

          <ErrorDistribution detail={detail} />

          <MonitorSampleTable detail={detail} labels={labels} refreshing={loading || refreshing} />

          <SurfaceCard
            title="采样配置"
            description="监控目标、节奏、模拟指标与基础延迟策略"
            bodyClassName="p-4"
          >
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">目标与模型</dt>
                <dd className="mt-1 break-all font-mono text-ui-xs text-foreground">
                  {detail.gatewayName} · {detail.protocol} · {detail.model}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">请求内容</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  {detail.cassetteName ?? '通用 Prompt'} · {detail.streaming ? 'SSE 流式' : 'JSON 非流式'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">模拟指标</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  {detail.timingProfileName ?? '自定义'} · {formatMs(detail.expectedLatencyMs)} ±{' '}
                  {formatPercent(detail.expectedLatencyJitter)} /{' '}
                  {formatSpeed(detail.expectedGenerationSpeed, labels.speedUnit)} ±{' '}
                  {formatPercent(detail.expectedGenerationSpeedJitter)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">采样节奏</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  每 {formatDuration(detail.intervalMs)} · 超时 {formatMs(detail.timeoutMs)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">最近采样</dt>
                <dd className="mt-1 font-mono text-ui-xs text-foreground">
                  {formatDate(detail.lastSampleTime)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">基础探测</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  {detail.baselineRequests === 0
                    ? '未配置'
                    : `当前 ${formatMs(detail.baselineLatencyMs)} · 窗口 P50 ${formatMs(detail.summary.baselineP50Ms)} / P95 ${formatMs(detail.summary.baselineP95Ms)}`}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">下次采样</dt>
                <dd className="mt-1 font-mono text-ui-xs text-foreground">
                  {formatDate(detail.nextSampleTime)}
                </dd>
              </div>
            </dl>
          </SurfaceCard>
        </div>
      )}

    </ManageContent>
  )
}
