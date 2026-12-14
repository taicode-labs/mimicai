import { Fragment, useEffect, useState } from 'react'
import {
  ActivityIcon,
  ArrowRightIcon,
  BarChart3Icon,
  CheckCircle2Icon,
  DatabaseIcon,
  GaugeIcon,
  ListChecksIcon,
  PlayIcon,
  RefreshCwIcon,
  ServerIcon,
  TimerIcon,
  ZapIcon,
} from 'lucide-react'

import { useNavigate, useServiceState } from '@taicode/common-web/core'
import { CopyButton, Stat, StatGroup, SurfaceCard } from '@taicode/common-web/components'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'
import { Alert, AlertDescription, AlertTitle, Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { formatMs, formatPercent, formatSpeed } from '@root/format'
import { useServices } from '@root/services/core'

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
    title: '安装测试数据',
    description: '从内置、官方仓库或本地上传的 cassette 中选择并安装一组请求。',
    to: '/datasets',
    action: '管理测试数据',
  },
  {
    title: '配置网关上游',
    description: '把目标网关的 AI 上游指向 MimicAI，转发时保留 MimicAI 的请求头。',
    to: '/profiles',
    action: '配置时延预设',
  },
  {
    title: '创建测试任务',
    description: '填写目标网关地址、模型、测试数据与负载，按需配置 API Key 和基础延迟探测。',
    to: '/tasks',
    action: '前往测试任务',
  },
  {
    title: '运行并分析报告',
    description: '手动运行或等待定时触发，MimicAI 会自动打开报告并持续刷新到任务结束。',
    to: '/reports',
    action: '查看测试报告',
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

export function OverviewPage() {
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { observations, tasks, reports, datasets } = useServiceState(mimicaiService)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    void Promise.allSettled([
      mimicaiService.loadObservations(24),
      mimicaiService.loadTasks(),
      mimicaiService.loadReports(),
      mimicaiService.loadDatasets(),
    ])
  }, [mimicaiService])

  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.allSettled([
        mimicaiService.loadObservations(observations.hours),
        mimicaiService.loadTasks(),
        mimicaiService.loadReports(),
        mimicaiService.loadDatasets(),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  const summary = observations.summary
  const installedDatasets = datasets.data?.list.filter((dataset) => dataset.installed).length
  const hasPartialError = observations.error !== null
    || tasks.error !== null
    || reports.error !== null
    || datasets.error !== null

  return (
    <ManageContent
      title="概览"
      description="查看最近回放情况，并快速把目标网关接入 MimicAI 测试链路。"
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
          label="最近请求"
          value={observations.loaded ? (summary?.total ?? 0) : '-'}
          hint={summary === null
            ? '最近 24 小时'
            : `最近 24 小时 · 成功 ${summary.success} · 未命中 ${summary.miss}`}
          icon={ActivityIcon}
        />
        <Stat
          label="匹配成功率"
          value={formatPercent(summary?.matchRate ?? null)}
          hint={summary === null ? '等待回放请求' : `错误 ${summary.error} 条`}
          tone={summary?.error ? 'warning' : summary === null ? 'default' : 'success'}
          icon={CheckCircle2Icon}
        />
        <Stat
          label="延迟 P50"
          value={formatMs(summary?.latencyP50Ms ?? null)}
          hint={`P95 ${formatMs(summary?.latencyP95Ms ?? null)}`}
          icon={TimerIcon}
        />
        <Stat
          label="平均生成速度"
          value={formatSpeed(summary?.generationSpeedAvg ?? null)}
          hint={`吞吐速度 ${formatSpeed(summary?.throughputSpeedAvg ?? null)}`}
          icon={ZapIcon}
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
              请求会完整经过目标网关；MimicAI 记录逐请求数据，并在报告中扣除自身注入的延迟和基础链路耗时。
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
              <p className="mt-0.5 text-ui-xs text-muted-foreground">四步完成一次经过目标网关的可重复测试。</p>
            </div>
            <Button asChild size="sm">
              <RouterNavigationLink to="/tasks">
                新建测试任务
                <ArrowRightIcon />
              </RouterNavigationLink>
            </Button>
          </div>

          <ol className="grid gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
            {SETUP_STEPS.map((step, index) => (
              <li key={step.title} className="min-w-0 border-t border-border pt-3">
                <div className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[0.6875rem] font-semibold text-muted-foreground">
                    {index + 1}
                  </span>
                  <h4 className="min-w-0 truncate text-ui-sm font-medium text-foreground">{step.title}</h4>
                </div>
                <p className="mt-1.5 min-h-10 text-ui-xs leading-5 text-muted-foreground">{step.description}</p>
                <RouterNavigationLink
                  to={step.to}
                  className="mt-1 inline-flex items-center gap-1 text-ui-xs font-medium text-(--cf-primary) outline-none transition-colors hover:underline focus-visible:rounded-(--radius-ui-xs) focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {step.action}
                  <ArrowRightIcon className="size-3" aria-hidden="true" />
                </RouterNavigationLink>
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
            hint={datasets.data === null ? '等待加载' : `共 ${datasets.data.list.length} 个可用数据集`}
            icon={DatabaseIcon}
            onClick={() => navigate({ to: '/datasets' })}
          />
          <Stat
            label="时延预设"
            value={tasks.loaded ? tasks.profiles.length : '-'}
            hint="可复用延迟与速度"
            icon={GaugeIcon}
            onClick={() => navigate({ to: '/profiles' })}
          />
        </StatGroup>
      </section>
    </ManageContent>
  )
}
