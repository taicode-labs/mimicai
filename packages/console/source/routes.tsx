import { useEffect } from 'react'

import { defineRoute, useNavigate } from '@taicode/common-web/core'

import {
  DatasetsPage,
  GatewayEditPage,
  GatewayOnboardingPage,
  GatewaysPage,
  MonitorDetailPage,
  MonitorsPage,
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
        path: 'gateways/new',
        title: '接入目标网关',
        component: GatewayOnboardingPage,
      }),
      defineRoute({
        path: 'gateways/:gatewayId/edit',
        title: '编辑网关接入',
        component: GatewayEditPage,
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
    ],
  }),
] as const
