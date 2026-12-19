import { useEffect, useRef, useState } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  GaugeIcon,
  PlayIcon,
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
  DateRangePresetSelect,
  IdCell,
  LoadingState,
  StatusText,
  SurfaceCard,
} from '@taicode/common-web/components'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { RefreshButton, ResponsiveActionButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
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
import type { MonitorDetailSearch } from '@root/base/route-search'
import {
  formatOptionalDateTime,
  formatSpeed,
  monitorStatusLabel,
  statusTone,
} from '@root/format'
import {
  formatSignedRatio,
  formatSignedMilliseconds,
  gatewayLossLabel,
  measurementLabels,
  validityLabel,
  validityTone,
} from '@root/measurement'
import {
  availabilityColorOf,
  availabilityLevelOf,
  availabilityRateOf,
} from '@root/base/monitor-availability'
import { useServices } from '@root/services/core'

import { MonitorCharts } from './widgets/monitor-charts'
import { MonitorMetricBand } from './widgets/monitor-metric-band'
import { MonitorSampleTable } from './widgets/monitor-sample-table'

import type { MonitorDetail } from '@root/services/mimicai'

const POLL_INTERVAL_MILLISECONDS = 2_000
const WINDOW_OPTIONS = [
  { value: 1, label: '当天' },
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
  { value: 90, label: '90 天' },
] as const

interface ErrorDistributionProps {
  readonly detail: MonitorDetail
}

function formatCount(value: number): string {
  return value.toLocaleString('zh-CN')
}

function ErrorDistribution(props: ErrorDistributionProps) {
  const { errors } = props.detail
  const maximum = Math.max(1, ...errors.map((item) => item.count))

  return (
    <SurfaceCard
      title="错误分布"
      description={`最近 ${props.detail.analysisWindowDays} 天正式样本 ${props.detail.summary.total} 条：成功 ${props.detail.summary.success}，失败 ${props.detail.summary.failed}`}
      bodyClassName="px-4 py-2"
    >
      {errors.length === 0 ? (
        <div className="flex min-h-9 items-center justify-center rounded-(--radius-ui-md) bg-muted/40 px-4 text-ui-xs text-muted-foreground">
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

export function MonitorDetailPage(props: WebRouteComponentProps<'monitors/:monitorId', MonitorDetailSearch, MonitorDetail>) {
  const { data, params, search, updateSearch } = props
  const { monitorId } = params
  const windowDays = search.days
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { tasks } = useServiceState(mimicaiService)
  const [detail, setDetail] = useState<MonitorDetail | null>(data)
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
      }, POLL_INTERVAL_MILLISECONDS)
    }

    schedule()
    return () => {
      disposed = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [mimicaiService, monitorId, pollingEnabled, windowDays])

  async function changeWindow(value: number) {
    updateSearch({ days: value }, { replace: true })
    await refresh(false, value)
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

  const selectedProtocol = tasks.protocols.find((item) => (
    item.id === detail?.experimentSpecification.gatewayEndpoint.protocol
  ))
  const labels = measurementLabels(
    selectedProtocol,
    detail?.experimentSpecification.requestConfiguration.streaming ?? true,
  )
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

  const latencyLoss = detail?.summary.attribution.gatewayLatency
  const latencyEstimate = detail?.summary.attribution.conclusion.primaryUnit?.gatewayLatency
  const generationSpeedLoss = detail?.summary.attribution.generationSpeedLoss
  const throughputSpeedLoss = detail?.summary.attribution.throughputSpeedLoss
  const availability = detail?.summary.availability
  const availabilityRate = availability === undefined
    ? null
    : availabilityRateOf(availability)
  const availabilityLevel = availability === undefined
    ? 'empty'
    : availabilityLevelOf(availability)
  const availabilityTone = availabilityLevel === 'success'
    ? 'success'
    : availabilityLevel === 'warning'
      ? 'warning'
      : availabilityLevel === 'danger'
        ? 'danger'
        : 'neutral'
  const attributionValidity = detail?.summary.attribution.validity
  const latencyInterval = (
    latencyEstimate?.lowerMilliseconds !== null
    && latencyEstimate?.lowerMilliseconds !== undefined
    && latencyEstimate.upperMilliseconds !== null
  )
    ? `${formatSignedMilliseconds(latencyEstimate.lowerMilliseconds)}–${formatSignedMilliseconds(latencyEstimate.upperMilliseconds)}`
    : null
  const generationSpeedP50 = generationSpeedLoss?.p50 ?? null
  const throughputSpeedP50 = throughputSpeedLoss?.p50 ?? null

  return (
    <ManageContent
      title={detail?.name ?? '实时监控'}
      description={detail === null ? '查看持续采样状态、滚动窗口指标与最近样本。' : (
        <span className="inline-flex flex-wrap items-center gap-2">
          <StatusText tone={detail.enabled ? statusTone(detail.lastStatus ?? 'pending') : 'neutral'}>
            {monitorStatusLabel(detail.lastStatus, detail.enabled)}
          </StatusText>
          <GatewayReference
            name={detail.experimentSpecification.gatewayEndpoint.gatewayName}
            fields={[
              {
                label: '网关标识',
                value: detail.experimentSpecification.gatewayEndpoint.gatewayId,
                mono: true,
              },
              ...(detail.description === null ? [] : [{ label: '监控说明', value: detail.description }]),
            ]}
          />
          <ProtocolReference
            protocol={detail.experimentSpecification.gatewayEndpoint.protocol}
            label={selectedProtocol?.title}
            iconKey={selectedProtocol?.iconKey}
            fields={[
              {
                label: '请求路径',
                value: detail.experimentSpecification.resolvedPath,
                mono: true,
              },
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
              onChange={(value) => { void changeWindow(value) }}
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

          <section aria-label="监控核心概览" className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-0.5 text-ui-2xs text-muted-foreground">
              <span className="font-medium text-foreground">
                最近 {detail.analysisWindowDays} 天概览
              </span>
              <span aria-hidden="true">·</span>
              <span title="窗口内正式实时监控请求数，不包含批前探测">
                正式样本 <span className="font-mono text-foreground">{formatCount(detail.summary.total)}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span title="所有真正经过目标网关的正式请求与批前探测">
                目标网关请求{' '}
                <span className="font-mono text-foreground">
                  {formatCount(detail.summary.availability.total)}
                </span>
              </span>
              <StatusText tone={detail.summary.total === 0 ? 'neutral' : validityTone(attributionValidity ?? 'invalid')}>
                {detail.summary.total === 0 ? '暂无正式样本' : validityLabel(attributionValidity ?? 'invalid')}
              </StatusText>
              <span
                className="min-w-0 truncate sm:ml-auto"
                title={`最近采样 ${formatOptionalDateTime(detail.lastSampleTime)}`}
              >
                最近采样 {formatOptionalDateTime(detail.lastSampleTime)}
              </span>
            </div>
            <MonitorMetricBand
              items={[
                {
                  key: 'availability',
                  label: '目标网关可用性',
                  value: availabilityRate === null ? '无数据' : formatPercent(availabilityRate),
                  accent: availabilityColorOf(availabilityLevel),
                  tone: availabilityTone,
                  icon: ActivityIcon,
                  details: [
                    {
                      label: '成功',
                      value: formatCount(detail.summary.availability.success),
                    },
                    {
                      label: '失败',
                      value: formatCount(detail.summary.availability.failed),
                    },
                    {
                      label: '目标网关请求',
                      value: formatCount(detail.summary.availability.total),
                    },
                  ],
                },
                {
                  key: 'latency',
                  label: gatewayLossLabel(
                    detail.experimentSpecification.gatewayEndpoint.gatewayName,
                  ),
                  value: formatSignedMilliseconds(latencyLoss?.p50Milliseconds),
                  badge: 'P50',
                  accent: 'var(--chart-cat-1)',
                  icon: TimerIcon,
                  details: [
                    {
                      label: '平均',
                      value: formatSignedMilliseconds(latencyLoss?.averageMilliseconds),
                    },
                    {
                      label: '95% CI',
                      value: latencyInterval ?? '—',
                    },
                    {
                      label: 'P95',
                      value: formatSignedMilliseconds(latencyLoss?.p95Milliseconds),
                    },
                  ],
                },
                {
                  key: 'generation',
                  label: '生成速度损失',
                  value: formatSignedRatio(generationSpeedP50),
                  badge: 'P50',
                  accent: 'var(--chart-cat-1)',
                  icon: ZapIcon,
                  details: [
                    {
                      label: '平均',
                      value: formatSignedRatio(generationSpeedLoss?.average ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedRatio(generationSpeedLoss?.p95 ?? null),
                    },
                  ],
                },
                {
                  key: 'throughput',
                  label: '吞吐速度损失',
                  value: formatSignedRatio(throughputSpeedP50),
                  badge: 'P50',
                  accent: 'var(--chart-cat-5)',
                  icon: GaugeIcon,
                  details: [
                    {
                      label: '平均',
                      value: formatSignedRatio(throughputSpeedLoss?.average ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedRatio(throughputSpeedLoss?.p95 ?? null),
                    },
                  ],
                },
              ]}
            />
          </section>

          <MonitorCharts detail={detail} />

          <ErrorDistribution detail={detail} />

          <MonitorSampleTable
            detail={detail}
            labels={labels}
            refreshing={loading || refreshing}
            protocolTitle={selectedProtocol?.title}
            protocolIconKey={selectedProtocol?.iconKey}
          />

          <SurfaceCard
            title="采样配置"
            description="监控目标、节奏、模拟基准与批前探测策略"
            bodyClassName="p-4"
          >
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">目标与协议</dt>
                <dd className="mt-1 break-all font-mono text-ui-xs text-foreground">
                  {detail.experimentSpecification.gatewayEndpoint.gatewayName}
                  {' · '}
                  {selectedProtocol?.title ?? detail.experimentSpecification.gatewayEndpoint.protocol}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">请求内容</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  {detail.experimentSpecification.datasetRevision?.datasetName ?? '通用 Prompt'}
                  {' · '}
                  {detail.experimentSpecification.requestConfiguration.streaming
                    ? 'SSE 流式'
                    : 'JSON 非流式'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">模拟基准</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  {detail.experimentSpecification.measurementConfiguration.timingPresetName ?? '自定义'}
                  {' · '}
                  模拟基准延迟{' '}
                  {formatMs(
                    detail.experimentSpecification.measurementConfiguration.expectedLatencyMilliseconds,
                  )}{' '}
                  ±{' '}
                  {formatPercent(
                    detail.experimentSpecification.measurementConfiguration.expectedLatencyJitter,
                  )}
                  {' / '}
                  模拟基准生成速度{' '}
                  {formatSpeed(
                    detail.experimentSpecification.measurementConfiguration.expectedGenerationSpeed,
                    labels.speedUnit,
                  )}{' '}
                  ±{' '}
                  {formatPercent(
                    detail.experimentSpecification.measurementConfiguration.expectedGenerationSpeedJitter,
                  )}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">采样节奏</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  每 {formatDuration(detail.intervalMilliseconds)}
                  {' · '}
                  超时 {formatMs(
                    detail.experimentSpecification.executionConfiguration.timeoutMilliseconds,
                  )}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">最近采样</dt>
                <dd className="mt-1 font-mono text-ui-xs text-foreground">
                  {formatOptionalDateTime(detail.lastSampleTime)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">批前双探测</dt>
                <dd className="mt-1 text-ui-xs text-foreground">
                  每次采样前 2 条
                  {' · '}
                  参与损耗测算 经目标网关{' '}
                  {detail.summary.attribution.probes.gatewaySuccessful}/{detail.summary.attribution.probes.gatewayTotal}
                  {' · '}
                  MimicAI 自测探测{' '}
                  {detail.summary.attribution.probes.mimicaiSuccessful}/{detail.summary.attribution.probes.mimicaiTotal}
                  <span className="mt-0.5 block text-muted-foreground">
                    窗口内记录 {detail.summary.gatewayProbeCount + detail.summary.mimicaiProbeCount} 条物理探测；启动预检只确认链路，不计入损耗测算。
                  </span>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ui-2xs text-muted-foreground">下次采样</dt>
                <dd className="mt-1 font-mono text-ui-xs text-foreground">
                  {formatOptionalDateTime(detail.nextSampleTime)}
                </dd>
              </div>
            </dl>
          </SurfaceCard>
        </div>
      )}

    </ManageContent>
  )
}
