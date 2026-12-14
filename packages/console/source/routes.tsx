import { useEffect } from 'react'

import { defineRoute, useNavigate } from '@taicode/common-web/core'

import { ManageLayout } from '@root/base/layout/manage/layout'
import { AboutPage } from '@root/pages/about'
import { DatasetsPage } from '@root/pages/datasets'
import { GatewaysPage } from '@root/pages/gateways'
import { MonitorDetailPage } from '@root/pages/monitors/detail'
import { MonitorsPage } from '@root/pages/monitors'
import { OverviewPage } from '@root/pages/overview'
import { ProfilesPage } from '@root/pages/profiles'
import { ReportsPage } from '@root/pages/reports'
import { ReportDetailPage } from '@root/pages/reports/detail'
import { TasksPage } from '@root/pages/tasks'

import type { ReactNode } from 'react'

function ManageRouteLayout(props: { readonly children?: ReactNode }) {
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
        component: GatewaysPage,
      }),
      defineRoute({
        path: 'tasks',
        title: '测试任务',
        component: TasksPage,
      }),
      defineRoute({
        path: 'monitors',
        title: '实时监控',
        component: MonitorsPage,
      }),
      defineRoute({
        path: 'monitors/:monitorId',
        title: '实时监控',
        component: MonitorDetailPage,
      }),
      defineRoute({
        path: 'reports',
        title: '测试报告',
        component: ReportsPage,
      }),
      defineRoute({
        path: 'reports/:runId',
        title: '测试报告',
        component: ReportDetailPage,
      }),
      defineRoute({
        path: 'datasets',
        title: '测试数据',
        component: DatasetsPage,
      }),
      defineRoute({
        path: 'profiles',
        title: '时延预设',
        component: ProfilesPage,
      }),
      defineRoute({
        path: 'about',
        title: '关于我们',
        component: AboutPage,
      }),
    ],
  }),
] as const
