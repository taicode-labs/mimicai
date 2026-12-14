import { useMemo } from 'react'
import {
  Activity,
  BarChart3,
  Database,
  Gauge,
  Info,
  LayoutDashboard,
  ListChecks,
  Network,
  type LucideIcon,
} from 'lucide-react'

import { useNavigate } from '@taicode/common-web/core'

import type { CommandPaletteAction } from '@taicode/common-web/components/command-palette'
import type { NavigationGroup } from '@taicode/common-web/components/manage-sidebar-navigation'

export const navigationGroups: readonly NavigationGroup[] = [
  {
    key: 'workspace',
    title: '工作台',
    items: [
      { title: '概览', url: '/overview', icon: LayoutDashboard },
    ],
  },
  {
    key: 'observe',
    title: '观测',
    items: [
      { title: '请求观测', url: '/observations', icon: Activity },
    ],
  },
  {
    key: 'testing',
    title: '测试',
    items: [
      { title: '网关管理', url: '/gateways', icon: Network },
      { title: '测试任务', url: '/tasks', icon: ListChecks },
      { title: '测试报告', url: '/reports', icon: BarChart3 },
    ],
  },
  {
    key: 'assets',
    title: '资源',
    items: [
      { title: '测试数据', url: '/datasets', icon: Database },
      { title: '时延预设', url: '/profiles', icon: Gauge },
    ],
  },
]

const COMMAND_NAVIGATION_GROUPS: readonly NavigationGroup[] = [
  ...navigationGroups,
  {
    items: [
      { title: '关于我们', url: '/about', icon: Info },
    ],
  },
]

export function useNavigationCommands(): readonly CommandPaletteAction[] {
  const navigate = useNavigate()

  return useMemo(() => COMMAND_NAVIGATION_GROUPS.flatMap((group) => (
    group.items.map((item) => {
      const icon = item.icon as LucideIcon | undefined
      return {
        id: `navigate:${item.url}`,
        title: item.title,
        description: group.title ?? '其他',
        group: '页面',
        icon,
        keywords: [item.url, '打开', '前往', '导航', 'navigate'],
        run: () => navigate({ to: item.url }),
      }
    })
  )), [navigate])
}
