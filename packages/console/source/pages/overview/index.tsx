import { Fragment, useEffect, useState } from 'react'
import {
  ActivityIcon,
  ArrowRightIcon,
  BarChart3Icon,
  CheckCircle2Icon,
  DatabaseIcon,
  ListChecksIcon,
  PlayIcon,
  RadioTowerIcon,
  RefreshCwIcon,
  ServerIcon,
  TimerIcon,
} from 'lucide-react'

import { useNavigate, useServiceState } from '@taicode/common-web/core'
import { CopyButton, Stat, StatGroup, SurfaceCard } from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { formatMs, formatPercent, formatSpeed } from '@root/format'
import { useServices } from '@root/services/core'

import type { MonitorView } from '@root/services/mimicai'

const UPSTREAM_ADDRESSES = [
  {
    label: '同一 Compose 网络',
    value: 'http://mimicai:8451',
    hint: '目标网关也运行在 Compose 中时使用',
  },
  {
    label: '宿主机访问容器',
    value: 'http://host.docker.internal:8451',
    hint: '网关运行在宿主机或其他容器网络时使用',
  },
] as const

const SETUP_STEPS = [
  {
    title: '创建目标网关',
    description: '登记网关名称、加密 API Key 与各协议入口，并把网关自己的 AI 上游指向 MimicAI。',
    links: [{ label: '管理网关', to: '/gateways' }],
  },
  {
    title: '准备测试资源',
    description: '安装内置、官方或上传的 cassette，并按需配置可复用的延迟、生成速度预设。',
    links: [
      { label: '测试数据', to: '/datasets' },
      { label: '时延预设', to: '/profiles' },
    ],
  },
  {
    title: '创建测试任务',
    description: '从已有网关中选择目标网关，再配置协议、模型、测试数据、负载与基础延迟探测。',
    links: [{ label: '管理测试任务', to: '/tasks' }],
  },
  {
    title: '运行并分析报告',
    description: '手动运行或等待定时触发，MimicAI 会自动打开报告并持续刷新到任务结束。',
    links: [{ label: '测试报告', to: '/reports' }],
  },
  {
    title: '持续监控网关',
    description: '按均匀间隔持续采样关键网关，滚动统计最近 n 天的成功率、网关延迟与速度。',
    links: [{ label: '实时监控', to: '/monitors' }],
  },
] as const

const FLOW_STEPS = [
  {
    title: '测试任务',
    description: '按并发、请求数和协议向目标网关发起请求。',
    icon: ListChecksIcon,
  },
  {
    title: '目标网关',
    description: '被测网关按真实转发链路请求上游。',
    icon: ServerIcon,
  },
  {
    title: 'MimicAI 回放',
    description: '回放正式数据；基础探测复用同一协议入口。',
    icon: ActivityIcon,
  },
  {
    title: '延迟校正',
    description: '逐请求扣除注入延迟与基础延迟 P50。',
    icon: TimerIcon,
  },
  {
    title: '实时报告',
    description: '持续刷新曲线、请求明细与 Markdown / CSV 导出。',
    icon: BarChart3Icon,
  },
] as const

function weightedAverage(
  monitors: readonly MonitorView[],
  value: (monitor: MonitorView) => number | null,
  weight: (monitor: MonitorView) => number,
): number | null {
  let sum = 0
  let totalWeight = 0
  for (const monitor of monitors) {
    const current = value(monitor)
    const currentWeight = weight(monitor)
    if (current === null || currentWeight <= 0) continue
    sum += current * currentWeight
    totalWeight += currentWeight
  }
  return totalWeight === 0 ? null : sum / totalWeight
}

export function OverviewPage() {
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { monitors, gateways, tasks, reports, datasets } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadMonitors(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
      mimicaiService.loadReports(),
      mimicaiService.loadDatasets(),
    ])
  }, [mimicaiService])

  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.allSettled([
        mimicaiService.loadMonitors(),
        mimicaiService.loadGateways(),
        mimicaiService.loadTasks(),
        mimicaiService.loadReports(),
        mimicaiService.loadDatasets(),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  const enabledMonitors = monitors.monitors.filter((monitor) => monitor.enabled)
  const sampleTotal = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.total, 0)
  const sampleSuccess = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.success, 0)
  const sampleFailed = monitors.monitors.reduce((sum, monitor) => sum + monitor.summary.failed, 0)
  const monitorSuccessRate = sampleTotal === 0 ? null : sampleSuccess / sampleTotal
  const gatewayLatencyAverage = weightedAverage(
    monitors.monitors,
    (monitor) => monitor.summary.gatewayLatencyAvgMs,
    (monitor) => monitor.summary.success,
  )
  const generationSpeedAverage = weightedAverage(
    monitors.monitors,
    (monitor) => monitor.summary.generationSpeedAvg,
    (monitor) => monitor.summary.success,
  )
  const installedDatasets = datasets.data?.list.filter((dataset) => dataset.installed).length
  const hasPartialError = monitors.error !== null
    || gateways.error !== null
    || tasks.error !== null
    || reports.error !== null
    || datasets.error !== null

  return (
    <ManageContent
      title="概览"
      description="查看测试与实时监控状态，并快速把目标网关接入 MimicAI 测试链路。"
      toolbar={(
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={() => { void refresh() }}
        >
          <RefreshCwIcon className={refreshing ? 'animate-spin' : undefined} />
          刷新
        </Button>
      )}
    >
      {hasPartialError ? (
        <Alert variant="destructive">
          <AlertTitle>部分概览指标加载失败</AlertTitle>
          <AlertDescription>其余模块仍可正常使用，点击刷新可重试失败的请求。</AlertDescription>
        </Alert>
      ) : null}

      <StatGroup columns={4}>
        <Stat
          label="启用监控"
          value={monitors.loaded ? `${enabledMonitors.length}/${monitors.monitors.length}` : '-'}
          hint={monitors.loaded
            ? `${enabledMonitors.length} 个按固定间隔持续采样`
            : '等待加载实时监控'}
          icon={RadioTowerIcon}
          onClick={() => navigate({ to: '/monitors' })}
        />
        <Stat
          label="窗口内样本"
          value={monitors.loaded ? sampleTotal : '-'}
          hint={monitors.loaded
            ? `成功 ${sampleSuccess} · 失败 ${sampleFailed}`
            : '按各监控配置的窗口汇总'}
          icon={ActivityIcon}
          onClick={() => navigate({ to: '/monitors' })}
        />
        <Stat
          label="监控成功率"
          value={formatPercent(monitorSuccessRate)}
          hint={sampleTotal === 0 ? '等待监控采样' : `最近 ${sampleTotal} 次正式采样`}
          tone={sampleFailed > 0 ? 'warning' : sampleTotal > 0 ? 'success' : 'default'}
          icon={CheckCircle2Icon}
          onClick={() => navigate({ to: '/monitors' })}
        />
        <Stat
          label="平均网关延迟"
          value={formatMs(gatewayLatencyAverage)}
          hint={sampleSuccess === 0
            ? '等待成功样本'
            : `加权生成速度 ${formatSpeed(generationSpeedAverage)}`}
          icon={TimerIcon}
          onClick={() => navigate({ to: '/monitors' })}
        />
      </StatGroup>

      <SurfaceCard
        title="接入自己的网关"
        description="目标网关作为被测链路，MimicAI 作为固定节奏的上游"
        bodyClassName="space-y-6 p-4 sm:p-5"
      >
        <section className="min-w-0 space-y-3">
          <div>
            <h3 className="text-ui-sm font-semibold text-foreground">MimicAI 如何完成一次测试</h3>
            <p className="mt-0.5 text-ui-xs text-muted-foreground">
              请求会完整经过目标网关；MimicAI 记录逐请求数据，并在报告和监控中扣除自身注入的延迟与基础链路耗时。
            </p>
          </div>

          <ol className="grid gap-1.5 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-stretch lg:gap-2">
            {FLOW_STEPS.map((step, index) => {
              const Icon = step.icon
              return (
                <Fragment key={step.title}>
                  <li className="min-w-0 rounded-(--radius-ui-md) bg-muted px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 truncate text-ui-xs font-semibold text-foreground">
                        {step.title}
                      </span>
                    </div>
                    <p className="mt-1.5 text-ui-2xs leading-4 text-muted-foreground">
                      {step.description}
                    </p>
                  </li>
                  {index < FLOW_STEPS.length - 1 ? (
                    <li aria-hidden="true" className="flex items-center justify-center text-muted-foreground">
                      <ArrowRightIcon className="size-3.5 rotate-90 lg:rotate-0" />
                    </li>
                  ) : null}
                </Fragment>
              )
            })}
          </ol>

          <div className="rounded-(--radius-ui-md) bg-muted/55 px-3 py-2.5 text-ui-xs leading-5 text-muted-foreground">
            基础延迟探测不增加空接口：MimicAI 在正式协议入口收到{' '}
            <code className="font-mono text-foreground">x-mimicai-baseline: 1</code>{' '}
            后立即返回合法的最小响应，目标网关不需要额外适配路径。
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="min-w-0 rounded-(--radius-ui-md) bg-muted/40 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-ui-xs font-semibold text-foreground">
                <ListChecksIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                固定测试任务
              </div>
              <p className="mt-1 text-ui-2xs leading-4 text-muted-foreground">
                按并发与固定请求数发起测试，逐请求实时落库，可导出 Markdown 报告与 CSV 原始数据。
              </p>
            </div>
            <div className="min-w-0 rounded-(--radius-ui-md) bg-muted/40 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-ui-xs font-semibold text-foreground">
                <RadioTowerIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                实时监控
              </div>
              <p className="mt-1 text-ui-2xs leading-4 text-muted-foreground">
                按均匀时间网格持续发送单请求，滚动统计最近 n 天表现，不补发停机期间的积压请求。
              </p>
            </div>
          </div>
        </section>

        <div className="grid gap-6 border-t border-border pt-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <section className="min-w-0 space-y-3">
            <div className="flex items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-(--radius-ui-md) bg-muted text-muted-foreground">
                <ServerIcon className="size-3.5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-ui-sm font-semibold text-foreground">网关上游地址</h3>
                <p className="text-ui-xs text-muted-foreground">将目标网关的上游 base URL 改为以下地址。</p>
              </div>
            </div>

            <div className="divide-y divide-border rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35">
              {UPSTREAM_ADDRESSES.map((item) => (
                <div key={item.label} className="flex min-w-0 items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-ui-2xs text-muted-foreground">{item.label}</div>
                    <code className="mt-0.5 block truncate font-mono text-ui-sm font-medium text-foreground" title={item.value}>
                      {item.value}
                    </code>
                    <div className="mt-0.5 truncate text-ui-2xs text-muted-foreground">{item.hint}</div>
                  </div>
                  <CopyButton
                    value={item.value}
                    iconOnly
                    variant="ghost"
                    size="icon-xs"
                    label={`复制${item.label}地址`}
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="min-w-0 space-y-3">
            <div className="flex items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-(--radius-ui-md) bg-muted text-muted-foreground">
                <PlayIcon className="size-3.5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-ui-sm font-semibold text-foreground">测试任务指向网关</h3>
                <p className="text-ui-xs text-muted-foreground">任务中的目标网关填写被测网关地址，而不是 MimicAI。</p>
              </div>
            </div>

            <Alert variant="muted" className="h-auto">
              <AlertTitle>转发约束</AlertTitle>
              <AlertDescription>
                保留 <code className="font-mono">x-mimicai-profile</code>、{' '}
                <code className="font-mono">x-mimicai-cassette</code> 等请求头。基础延迟探测复用当前协议路径，
                通过 <code className="font-mono">x-mimicai-baseline: 1</code> 立即返回合法最小响应，不需要额外的空接口。
              </AlertDescription>
            </Alert>
          </section>
        </div>

        <section className="border-t border-border pt-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-ui-sm font-semibold text-foreground">接入流程</h3>
              <p className="mt-0.5 text-ui-xs text-muted-foreground">
                从接入网关到固定任务或持续监控，按步骤建立可重复的测试链路。
              </p>
            </div>
            <Button asChild size="sm">
              <RouterNavigationLink to="/tasks">
                新建测试任务
                <ArrowRightIcon />
              </RouterNavigationLink>
            </Button>
          </div>

          <ol className="grid gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-5">
            {SETUP_STEPS.map((step, index) => (
              <li key={step.title} className="min-w-0 border-t border-border pt-3">
                <div className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[0.6875rem] font-semibold text-muted-foreground">
                    {index + 1}
                  </span>
                  <h4 className="min-w-0 truncate text-ui-sm font-medium text-foreground">{step.title}</h4>
                </div>
                <p className="mt-1.5 min-h-10 text-ui-xs leading-5 text-muted-foreground">{step.description}</p>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {step.links.map((link) => (
                    <RouterNavigationLink
                      key={link.to}
                      to={link.to}
                      className="inline-flex items-center gap-1 text-ui-xs font-medium text-(--cf-primary) outline-none transition-colors hover:underline focus-visible:rounded-(--radius-ui-xs) focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {link.label}
                      <ArrowRightIcon className="size-3" aria-hidden="true" />
                    </RouterNavigationLink>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </SurfaceCard>

      <section className="space-y-3">
        <div>
          <h2 className="text-ui-sm font-semibold text-foreground">测试资源</h2>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">点击指标进入对应的管理页面。</p>
        </div>
        <StatGroup columns={4}>
          <Stat
            label="目标网关"
            value={gateways.loaded ? gateways.gateways.length : '-'}
            hint="统一维护名称、协议入口与加密鉴权"
            icon={ServerIcon}
            onClick={() => navigate({ to: '/gateways' })}
          />
          <Stat
            label="测试任务"
            value={tasks.loaded ? tasks.tasks.length : '-'}
            hint="已有任务"
            icon={ListChecksIcon}
            onClick={() => navigate({ to: '/tasks' })}
          />
          <Stat
            label="测试报告"
            value={reports.loaded ? reports.runs.length : '-'}
            hint="历史运行"
            icon={PlayIcon}
            onClick={() => navigate({ to: '/reports' })}
          />
          <Stat
            label="已安装数据"
            value={datasets.loaded ? (installedDatasets ?? 0) : '-'}
            hint={datasets.data === null
              ? '等待加载'
              : `共 ${datasets.data.list.length} 个可用 · 时延预设 ${tasks.profiles.length} 个`}
            icon={DatabaseIcon}
            onClick={() => navigate({ to: '/datasets' })}
          />
        </StatGroup>
      </section>
    </ManageContent>
  )
}
