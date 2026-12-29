import { defineRoute, useRoutePath } from '@taicode/common-web/core'

import {
  DatasetsPage,
  GatewaysPage,
  HomePage,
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
import { stripLocale, translate } from '@root/locale'
import { mimicai } from '@root/services/mimicai'
import { ConsoleShell } from '@root/shell'

import type { ReactNode } from 'react'

interface ManageRouteLayoutProps {
  readonly children?: ReactNode
}

function ManageRouteLayout(props: ManageRouteLayoutProps) {
  const path = stripLocale(useRoutePath())
  return (
    <ConsoleShell>
      {path === '/' ? props.children : <ManageLayout>{props.children}</ManageLayout>}
    </ConsoleShell>
  )
}

export const routes = [
  defineRoute({
    path: '/:locale?',
    title: 'MimicAI',
    component: ManageRouteLayout,
    children: [
      defineRoute({
        path: '',
        title: '实时监控',
        component: HomePage,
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
        title: ({ data }) => data?.name || translate("实时监控详情"),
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
        path: 'reports/:executionId',
        title: ({ data }) => data?.taskName || translate("测试报告详情"),
        loader: {
          uses: [mimicai],
          load: ({ params, services }) => (
            services.mimicai.getExecution(params.executionId)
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
