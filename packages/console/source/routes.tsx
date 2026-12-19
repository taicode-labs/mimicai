import { useEffect } from 'react'

import { defineRoute, useNavigate } from '@taicode/common-web/core'

import {
  AvailabilityColorsPage,
  DatasetsPage,
  GatewaysPage,
  MonitorDetailPage,
  MonitorLatencyDiagnosticsPage,
  MonitorMetricCardsPage,
  MonitorOverviewCardsPage,
  MonitorsPage,
  MonitorStatControlsPage,
  OverviewPage,
  ReportDetailPage,
  ReportsPage,
  TasksPage,
  TimingPresetsPage,
} from '@root/base/lazy-pages'
import { ManageLayout } from '@root/base/layout/manage/layout'
import {
  datasetsListSearch,
  gatewaysListSearch,
  monitorDetailSearch,
  monitorsListSearch,
  reportsListSearch,
  tasksListSearch,
  timingPresetsListSearch,
} from '@root/base/route-search'
import { mimicai } from '@root/services/mimicai'

import type { ReactNode } from 'react'

interface ManageRouteLayoutProps {
  readonly children?: ReactNode
}

function ManageRouteLayout(props: ManageRouteLayoutProps) {
  return <ManageLayout>{props.children}</ManageLayout>
}

function IndexRedirect() {
  const navigate = useNavigate()

  useEffect(() => {
    navigate({ to: '/overview', replace: true })
  }, [navigate])

  return null
}

export const routes = [
  defineRoute({
    path: '/:locale?',
    title: 'MimicAI',
    component: ManageRouteLayout,
    children: [
      defineRoute({
        path: '',
        title: '概览',
        component: IndexRedirect,
      }),
      defineRoute({
        path: 'overview',
        title: '概览',
        component: OverviewPage,
      }),
      defineRoute({
        path: 'gateways',
        title: '网关管理',
        search: gatewaysListSearch,
        component: GatewaysPage,
      }),
      defineRoute({
        path: 'tasks',
        title: '测试任务',
        search: tasksListSearch,
        component: TasksPage,
      }),
      defineRoute({
        path: 'monitors',
        title: '实时监控',
        search: monitorsListSearch,
        component: MonitorsPage,
      }),
      defineRoute({
        path: 'monitors/:monitorId',
        title: ({ data }) => data?.name || '实时监控详情',
        search: monitorDetailSearch,
        loader: {
          uses: [mimicai],
          load: ({ params, search, services }) => (
            services.mimicai.getMonitor(params.monitorId, search.days)
          ),
        },
        component: MonitorDetailPage,
      }),
      defineRoute({
        path: 'reports',
        title: '测试报告',
        search: reportsListSearch,
        component: ReportsPage,
      }),
      defineRoute({
        path: 'reports/:runId',
        title: ({ data }) => data?.taskName || '测试报告详情',
        loader: {
          uses: [mimicai],
          load: ({ params, services }) => (
            services.mimicai.getRun(params.runId)
          ),
        },
        component: ReportDetailPage,
      }),
      defineRoute({
        path: 'datasets',
        title: '测试数据',
        search: datasetsListSearch,
        component: DatasetsPage,
      }),
      defineRoute({
        path: 'timing-presets',
        title: '时延预设',
        search: timingPresetsListSearch,
        component: TimingPresetsPage,
      }),
      defineRoute({
        path: 'design/availability-colors',
        title: '可用性柱状图配色候选',
        component: AvailabilityColorsPage,
      }),
      defineRoute({
        path: 'design/monitor-stat-controls',
        title: '统计口径控件候选',
        component: MonitorStatControlsPage,
      }),
      defineRoute({
        path: 'design/monitor-overview-cards',
        title: '监控卡片方案候选',
        component: MonitorOverviewCardsPage,
      }),
      defineRoute({
        path: 'design/monitor-metric-cards',
        title: '监控指标卡片方案候选',
        component: MonitorMetricCardsPage,
      }),
      defineRoute({
        path: 'design/monitor-latency-diagnostics',
        title: '延迟拆分诊断方案候选',
        component: MonitorLatencyDiagnosticsPage,
      }),
    ],
  }),
] as const
