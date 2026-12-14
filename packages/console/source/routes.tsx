import { useEffect } from 'react'

import { defineRoute, useNavigate } from '@taicode/common-web/core'

import { ManageLayout } from '@root/base/layout/manage/layout'
import { DatasetsPage } from '@root/pages/datasets'
import { ObservationsPage } from '@root/pages/observations'
import { ProfilesPage } from '@root/pages/profiles'
import { ReportsPage } from '@root/pages/reports'
import { TasksPage } from '@root/pages/tasks'

import type { ReactNode } from 'react'

function ManageRouteLayout(props: { readonly children?: ReactNode }) {
  return <ManageLayout>{props.children}</ManageLayout>
}

function IndexRedirect() {
  const navigate = useNavigate()

  useEffect(() => {
    navigate({ to: '/observations', replace: true })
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
        title: '请求观测',
        component: IndexRedirect,
      }),
      defineRoute({
        path: 'observations',
        title: '请求观测',
        component: ObservationsPage,
      }),
      defineRoute({
        path: 'tasks',
        title: '测试任务',
        component: TasksPage,
      }),
      defineRoute({
        path: 'reports',
        title: '测试报告',
        component: ReportsPage,
      }),
      defineRoute({
        path: 'datasets',
        title: '测试数据',
        component: DatasetsPage,
      }),
      defineRoute({
        path: 'profiles',
        title: '时延配置',
        component: ProfilesPage,
      }),
    ],
  }),
] as const
