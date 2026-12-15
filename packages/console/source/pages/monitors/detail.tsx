import { useEffect, useRef, useState } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  DatabaseIcon,
  PencilIcon,
  PlayIcon,
  RadioTowerIcon,
  TimerIcon,
  ZapIcon,
} from 'lucide-react'

import {
  useCore,
  useNavigate,
  useServiceState,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import {
  IdCell,
  LoadingState,
  Stat,
  StatGroup,
  SurfaceCard,
} from '@taicode/common-web/components'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import {
  Alert,
  AlertDescription,
  Button,
  Progress,
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { GatewayReference, ProtocolReference } from '@root/base/reference'
import { StatusText } from '@root/base/status-text'
import {
  formatDate,
  formatDuration,
  formatMs,
  formatPercent,
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'
import { useServices } from '@root/services/core'

import { MonitorCharts } from './widgets/monitor-charts'
import { MonitorFormDialog, type MonitorSubmitPayload } from './widgets/monitor-form-dialog'
import { MonitorSampleTable } from './widgets/monitor-sample-table'

import type { MonitorDetail } from '@root/services/mimicai'

const POLL_INTERVAL_MS = 2_000
const WINDOW_OPTIONS = [1, 3, 7, 14, 30] as const

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function ErrorDistribution(props: { readonly detail: MonitorDetail }) {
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

export function MonitorDetailPage({
  params,
}: WebRouteComponentProps<'monitors/:monitorId'>) {
  const { monitorId } = params
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { gateways, tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<MonitorDetail | null>(null)
  const [windowDays, setWindowDays] = useState<number | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [sampling, setSampling] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)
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
    setDetail(null)
    setWindowDays(undefined)
    void refresh(true, undefined)
    void Promise.allSettled([
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
    ])
    return () => {
      requestId.current += 1
    }
    // monitorId 变化时重置页面，异步结果由 requestId 隔离。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mimicaiService, monitorId])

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
      toaster.error(errorMessage(cause))
    } finally {
      setSampling(false)
    }
  }

  async function save(payload: MonitorSubmitPayload) {
    if (detail === null) return
    setSaving(true)
    try {
      await mimicaiService.updateMonitor(detail.id, payload.update)
      toaster.success('实时监控已更新')
      setFormOpen(false)
      await refresh(false)
    } catch (cause) {
      toaster.error(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  const selectedProtocol = tasks.protocols.find((item) => item.id === detail?.protocol)
  const configuredWindow = detail?.analysisWindowDays ?? windowDays ?? 7
  const availableWindowOptions = WINDOW_OPTIONS.filter((days) => (
    detail === null || days <= detail.retentionDays
  ))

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
            <ResponsiveActionButton
              type="button"
              variant="outline"
              icon={<PencilIcon />}
              label="编辑"
              onClick={() => setFormOpen(true)}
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
                状态刷新失败：{errorMessage(error)}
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

          <section className="space-y-3">
            <h3 className="text-ui-sm font-semibold text-foreground">最近 {configuredWindow} 天概览</h3>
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
                label="正式样本"
                value={detail.summary.total}
                hint={`成功 ${detail.summary.success} · 失败 ${detail.summary.failed}`}
                tone={detail.summary.failed > 0 ? 'warning' : 'default'}
                icon={ActivityIcon}
              />
              <Stat
                label="网关真实延迟 P50"
                value={formatMs(detail.summary.gatewayLatencyP50Ms)}
                hint={`平均 ${formatMs(detail.summary.gatewayLatencyAvgMs)} · P95 ${formatMs(detail.summary.gatewayLatencyP95Ms)}`}
                icon={TimerIcon}
              />
              <Stat
                label="累计 Tokens"
                value={detail.summary.totalTokens}
                hint={`输入 ${detail.summary.inputTokens} · 输出 ${detail.summary.outputTokens}`}
                icon={DatabaseIcon}
              />
            </StatGroup>
          </section>

          <section className="space-y-3">
            <h3 className="text-ui-sm font-semibold text-foreground">延迟、速度与基础探测</h3>
            <StatGroup columns={4}>
              <Stat
                label="原始延迟 P50"
                value={formatMs(detail.summary.latencyP50Ms)}
                hint={`平均 ${formatMs(detail.summary.latencyAvgMs)} · P95 ${formatMs(detail.summary.latencyP95Ms)}`}
              />
              <Stat
                label="总耗时 P50"
                value={formatMs(detail.summary.totalP50Ms)}
                hint={`平均 ${formatMs(detail.summary.totalAvgMs)} · P95 ${formatMs(detail.summary.totalP95Ms)}`}
              />
              <Stat
                label="生成速度 P50"
                value={formatSpeed(detail.summary.generationSpeedP50)}
                hint={`平均 ${formatSpeed(detail.summary.generationSpeedAvg)}`}
                icon={ZapIcon}
              />
              <Stat
                label="吞吐速度 P50"
                value={formatSpeed(detail.summary.throughputSpeedP50)}
                hint={`平均 ${formatSpeed(detail.summary.throughputSpeedAvg)}`}
              />
            </StatGroup>
            <StatGroup columns={3}>
              <Stat
                label="基础延迟 P50"
                value={formatMs(detail.summary.baselineP50Ms)}
                hint={`P95 ${formatMs(detail.summary.baselineP95Ms)}`}
              />
              <Stat
                label="基础探测样本"
                value={detail.summary.baselineCount}
                hint={`成功 ${detail.summary.baselineSuccess} · 成功率 ${formatPercent(
                  detail.summary.baselineCount === 0
                    ? null
                    : detail.summary.baselineSuccess / detail.summary.baselineCount,
                )}`}
              />
              <Stat
                label="当前基线"
                value={formatMs(detail.baselineLatencyMs)}
                hint={detail.baselineRequests === 0
                  ? '未配置基础探测'
                  : `每 ${detail.baselineRequests} 次探测 · 每 ${detail.baselineRefreshSamples} 个样本刷新`}
              />
            </StatGroup>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-ui-sm font-semibold text-foreground">滚动趋势</h2>
                <p className="mt-0.5 text-ui-xs text-muted-foreground">
                  样本留存 {detail.retentionDays} 天；窗口按当前时间向前滚动，基础探测与正式样本分开统计。
                </p>
              </div>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={String(configuredWindow)}
                onValueChange={(value) => { void changeWindow(value) }}
                aria-label="统计窗口"
              >
                {availableWindowOptions.map((days) => (
                  <ToggleGroupItem key={days} value={String(days)}>
                    最近 {days} 天
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <MonitorCharts detail={detail} />
          </section>

          <ErrorDistribution detail={detail} />

          <MonitorSampleTable detail={detail} refreshing={loading || refreshing} />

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
                  {formatSpeed(detail.expectedGenerationSpeed)} ±{' '}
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
                <dt className="text-ui-2xs text-muted-foreground">下次采样</dt>
                <dd className="mt-1 font-mono text-ui-xs text-foreground">
                  {formatDate(detail.nextSampleTime)}
                </dd>
              </div>
            </dl>
          </SurfaceCard>
        </div>
      )}

      <MonitorFormDialog
        open={formOpen && detail !== null}
        monitor={detail}
        gateways={gateways.gateways}
        cassettes={tasks.cassettes}
        profiles={tasks.profiles}
        protocols={tasks.protocols}
        saving={saving}
        onOpenChange={(open) => {
          setFormOpen(open)
        }}
        onSubmit={save}
        onManageGateways={() => {
          setFormOpen(false)
          navigate({ to: '/gateways' })
        }}
      />
    </ManageContent>
  )
}
