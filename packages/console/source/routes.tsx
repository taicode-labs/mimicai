import { useEffect } from 'react'

import { defineRoute, useNavigate } from '@taicode/common-web/core'

import { ManageLayout } from '@root/base/layout/manage/layout'
import {
  datasetsListSearch,
  gatewaysListSearch,
  monitorDetailSearch,
  monitorsListSearch,
  profilesListSearch,
  reportDetailSearch,
  reportsListSearch,
  tasksListSearch,
} from '@root/base/route-search'
import { DatasetsPage } from '@root/pages/datasets'
import { GatewaysPage } from '@root/pages/gateways'
import { MonitorDetailPage } from '@root/pages/monitors/detail'
import { MonitorsPage } from '@root/pages/monitors'
import { OverviewPage } from '@root/pages/overview'
import { ProfilesPage } from '@root/pages/profiles'
import { ReportsPage } from '@root/pages/reports'
import { ReportDetailPage } from '@root/pages/reports/detail'
import { TasksPage } from '@root/pages/tasks'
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
        children: [
          defineRoute({
            path: '',
            title: '实时监控',
            search: monitorsListSearch,
            component: MonitorsPage,
          }),
          defineRoute({
            path: 'detail',
            title: ({ data }) => data?.name || '实时监控详情',
            search: monitorDetailSearch,
            loader: {
              uses: [mimicai],
              load: ({ search, services }) => (
                services.mimicai.getMonitor(search.monitorId, search.days)
              ),
            },
            component: MonitorDetailPage,
          }),
        ],
      }),
      defineRoute({
        path: 'reports',
        title: '测试报告',
        children: [
          defineRoute({
            path: '',
            title: '测试报告',
            search: reportsListSearch,
            component: ReportsPage,
          }),
          defineRoute({
            path: 'detail',
            title: ({ data }) => data?.taskName || '测试报告详情',
            search: reportDetailSearch,
            loader: {
              uses: [mimicai],
              load: ({ search, services }) => (
                services.mimicai.getRun(search.runId)
              ),
            },
            component: ReportDetailPage,
          }),
        ],
      }),
      defineRoute({
        path: 'datasets',
        title: '测试数据',
        search: datasetsListSearch,
        component: DatasetsPage,
      }),
      defineRoute({
        path: 'profiles',
        title: '时延预设',
        search: profilesListSearch,
        component: ProfilesPage,
      }),
    ],
  }),
] as const
