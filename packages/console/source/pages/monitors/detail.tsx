import { useEffect, useRef, useState, type ComponentType } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  CircleSlash2Icon,
  Clock3Icon,
  GaugeIcon,
  PlayIcon,
  TimerIcon,
  TriangleAlertIcon,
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
  DescriptionList,
  IdCell,
  LoadingState,
  MetricBand,
  SurfaceCard,
  type DescriptionListItem,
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
} from '@root/format'
import {
  formatSignedMilliseconds,
  formatSignedRatio,
  gatewayLossLabel,
  measurementLabels,
} from '@root/measurement'
import {
  availabilityColorOf,
  availabilityLevelOf,
  availabilityRateOf,
} from '@root/base/monitor-availability'
import { useServices } from '@root/services/core'

import { MonitorCharts } from './widgets/monitor-charts'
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

type MonitorOutcomeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

interface MonitorOutcome {
  readonly title: string
  readonly summary: string
  readonly tone: MonitorOutcomeTone
  readonly icon: ComponentType<{ readonly className?: string }>
}

const MONITOR_OUTCOME_TONE_CLASS: Readonly<Record<MonitorOutcomeTone, string>> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  info: 'text-primary',
  neutral: 'text-muted-foreground',
}

function monitorOutcome(detail: MonitorDetail): MonitorOutcome {
  const availabilityRate = availabilityRateOf(detail.summary.availability)
  const availability = availabilityRate === null
    ? ''
    : `当前窗口目标网关可用性 ${formatPercent(availabilityRate)}。`

  if (!detail.enabled) {
    return {
      title: '监控已停用',
      summary: `${availability}当前不会继续按间隔采样，历史样本仍保留到留存期结束。`,
      tone: 'neutral',
      icon: CircleSlash2Icon,
    }
  }

  if (detail.lastStatus === null) {
    return {
      title: '等待首次采样',
      summary: '监控已启用，将按固定网格开始采样。',
      tone: 'info',
      icon: Clock3Icon,
    }
  }

  if (detail.lastStatus === 'Success') {
    return {
      title: '监控运行正常',
      summary: `最近一次采样成功，${availability}按每 ${formatDuration(detail.intervalMilliseconds)} 自动采样。`,
      tone: 'success',
      icon: ActivityIcon,
    }
  }

  if (detail.lastStatus === 'Failed') {
    return {
      title: '最近采样发现网关失败',
      summary: `${detail.lastErrorCode === null ? '最近一次网关请求失败' : `错误 ${detail.lastErrorCode}`}，${availability}监控会按固定网格继续采样。`,
      tone: 'danger',
      icon: TriangleAlertIcon,
    }
  }

  return {
    title: '最近采样异常',
    summary: `${detail.lastErrorCode === null ? '最近一次采样未正常完成' : `错误 ${detail.lastErrorCode}`}，该样本不会判定为目标网关失败；${availability}监控会继续自动采样。`,
    tone: 'warning',
    icon: TriangleAlertIcon,
  }
}

function monitorOutcomeNeedsAttention(detail: MonitorDetail): boolean {
  return !detail.enabled
    || detail.lastStatus !== 'Success'
    || (detail.summary.total > 0 && detail.summary.attribution.validity !== 'valid')
    || detail.summary.attribution.validityReasons.length > 0
}

interface MonitorOverviewCardProps {
  readonly detail: MonitorDetail
  readonly protocolTitle: string
  readonly protocolIconKey: string | undefined
}

function MonitorOverviewCard(props: MonitorOverviewCardProps) {
  const { detail } = props
  const outcome = monitorOutcome(detail)
  const OutcomeIcon = outcome.icon
  const showOutcome = monitorOutcomeNeedsAttention(detail)
  const availabilityRate = availabilityRateOf(detail.summary.availability)
  const availabilityLevel = availabilityLevelOf(detail.summary.availability)
  const items: readonly DescriptionListItem[] = [
    {
      key: 'gateway',
      label: '被测网关',
      value: (
        <GatewayReference
          name={detail.experimentSpecification.gatewayEndpoint.gatewayName}
          fields={[
            {
              label: '网关标识',
              value: detail.experimentSpecification.gatewayEndpoint.gatewayId,
              mono: true,
            },
            ...(detail.description === null
              ? []
              : [{ label: '监控说明', value: detail.description }]),
          ]}
        />
      ),
    },
    {
      key: 'protocol',
      label: '协议',
      value: (
        <ProtocolReference
          protocol={detail.experimentSpecification.gatewayEndpoint.protocol}
          label={props.protocolTitle}
          iconKey={props.protocolIconKey}
          fields={[
            {
              label: '请求路径',
              value: detail.experimentSpecification.resolvedPath,
              mono: true,
            },
            {
              label: '响应方式',
              value: detail.experimentSpecification.requestConfiguration.streaming
                ? 'SSE 流式'
                : 'JSON 非流式',
            },
          ]}
        />
      ),
    },
    {
      key: 'window',
      label: '统计窗口',
      value: `最近 ${detail.analysisWindowDays} 天`,
    },
    {
      key: 'cadence',
      label: '采样节奏',
      value: `每 ${formatDuration(detail.intervalMilliseconds)}`,
    },
    {
      key: 'availability',
      label: '目标网关可用性',
      value: (
        <span style={{ color: availabilityColorOf(availabilityLevel) }}>
          {availabilityRate === null ? '无数据' : formatPercent(availabilityRate)}
        </span>
      ),
      mono: true,
    },
    {
      key: 'last-sample',
      label: '最近采样',
      value: formatOptionalDateTime(detail.lastSampleTime),
      mono: true,
    },
    {
      key: 'next-sample',
      label: '下次采样',
      value: detail.enabled ? formatOptionalDateTime(detail.nextSampleTime) : '已停用',
      mono: detail.enabled,
    },
    {
      key: 'monitor-id',
      label: '监控 ID',
      value: <IdCell value={detail.id} />,
    },
  ]

  return (
    <SurfaceCard
      title="监控概览"
      description="监控目标、采样节奏与运行信息"
      bodyClassName="p-4"
    >
      {showOutcome ? (
        <div className="mb-4 flex min-w-0 items-start gap-3">
          <span
            className={`mt-0.5 shrink-0 ${MONITOR_OUTCOME_TONE_CLASS[outcome.tone]}`}
            aria-hidden="true"
          >
            <OutcomeIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-ui-sm font-medium text-foreground">
              {outcome.title}
            </p>
            <p className="mt-1 max-w-4xl text-ui-xs leading-5 text-muted-foreground">
              {outcome.summary}
            </p>
          </div>
        </div>
      ) : null}

      <DescriptionList
        variant="label-strips"
        columns={2}
        items={items}
        itemClassName="grid-cols-[84px_minmax(0,1fr)]"
      />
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

  const gatewayName = detail?.experimentSpecification.gatewayEndpoint.gatewayName
  const latencyLoss = detail?.summary.attribution.gatewayLatency
  const generationSpeedLoss = detail?.summary.attribution.generationSpeedLoss
  const throughputSpeedLoss = detail?.summary.attribution.throughputSpeedLoss
  const configurationItems: readonly DescriptionListItem[] = detail === null ? [] : [
    {
      key: 'content',
      label: '请求内容',
      value: (
        <>
          {detail.experimentSpecification.datasetRevision?.datasetName ?? '通用 Prompt'}
          {' · '}
          {detail.experimentSpecification.requestConfiguration.streaming
            ? 'SSE 流式'
            : 'JSON 非流式'}
        </>
      ),
    },
    {
      key: 'baseline',
      label: '模拟基准',
      value: (
        <>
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
        </>
      ),
    },
    {
      key: 'timeout',
      label: '超时时间',
      value: formatMs(detail.experimentSpecification.executionConfiguration.timeoutMilliseconds),
      mono: true,
    },
    {
      key: 'probes',
      label: '批前双探测',
      value: (
        <>
          每次采样前 2 条
          {' · '}
          参与损耗测算 经目标网关{' '}
          {detail.summary.attribution.probes.gatewaySuccessful}/{detail.summary.attribution.probes.gatewayTotal}
          {' · '}
          MimicAI 自测探测{' '}
          {detail.summary.attribution.probes.mimicaiSuccessful}/{detail.summary.attribution.probes.mimicaiTotal}
          <span className="mt-0.5 block font-normal text-muted-foreground">
            窗口内记录 {detail.summary.gatewayProbeCount + detail.summary.mimicaiProbeCount} 条物理探测；启动预检只确认链路，不计入损耗测算。
          </span>
        </>
      ),
    },
  ]

  return (
    <ManageContent
      title={detail?.name ?? '实时监控'}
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

          <MonitorOverviewCard
            detail={detail}
            protocolTitle={
              selectedProtocol?.title
              ?? detail.experimentSpecification.gatewayEndpoint.protocol
            }
            protocolIconKey={selectedProtocol?.iconKey}
          />

          <section aria-label="监控核心概览">
            <MetricBand
              items={[
                {
                  key: 'latency',
                  label: `${gatewayLossLabel(gatewayName)} · 均值`,
                  value: formatSignedMilliseconds(latencyLoss?.averageMilliseconds ?? null),
                  accent: 'var(--chart-cat-2)',
                  icon: TimerIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedMilliseconds(latencyLoss?.p50Milliseconds ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedMilliseconds(latencyLoss?.p95Milliseconds ?? null),
                    },
                    {
                      label: 'P99',
                      value: formatSignedMilliseconds(latencyLoss?.p99Milliseconds ?? null),
                    },
                  ],
                },
                {
                  key: 'generation',
                  label: '生成速度损失 · 均值',
                  value: formatSignedRatio(generationSpeedLoss?.average ?? null),
                  accent: 'var(--chart-cat-1)',
                  icon: ZapIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedRatio(generationSpeedLoss?.p50 ?? null),
                    },
                    {
                      label: 'P95',
                      value: formatSignedRatio(generationSpeedLoss?.p95 ?? null),
                    },
                  ],
                },
                {
                  key: 'throughput',
                  label: '吞吐速度损失 · 均值',
                  value: formatSignedRatio(throughputSpeedLoss?.average ?? null),
                  accent: 'var(--chart-cat-5)',
                  icon: GaugeIcon,
                  details: [
                    {
                      label: 'P50',
                      value: formatSignedRatio(throughputSpeedLoss?.p50 ?? null),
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

          {detail.errors.length === 0 ? null : <ErrorDistribution detail={detail} />}

          <MonitorSampleTable
            detail={detail}
            labels={labels}
            refreshing={loading || refreshing}
            protocolTitle={selectedProtocol?.title}
            protocolIconKey={selectedProtocol?.iconKey}
          />

          <SurfaceCard
            title="采样配置"
            description="请求内容、模拟基准、超时与批前探测策略"
            bodyClassName="p-4"
          >
            <DescriptionList
              variant="label-strips"
              columns={2}
              items={configurationItems}
            />
          </SurfaceCard>
        </div>
      )}

    </ManageContent>
  )
}
