import { useMemo } from 'react'
import {
  BarChart3,
  Database,
  Gauge,
  LayoutDashboard,
  ListChecks,
  Network,
  RadioTower,
  type LucideIcon,
} from 'lucide-react'

import type { CommandPaletteAction } from '@taicode/common-web/components/command-palette'
import type { NavigationGroup } from '@taicode/common-web/components/manage-sidebar-navigation'
import { translate, useLocaleNavigate, useTranslation } from '@root/locale'

export function useNavigationGroups(): readonly NavigationGroup[] {
  const { locale } = useTranslation()
  return useMemo(() => [
    {
      key: 'run',
      title: translate('运行'),
      items: [
        { title: translate('概览'), url: '/overview', icon: LayoutDashboard },
        { title: translate('实时监控'), url: '/monitors', icon: RadioTower },
        { title: translate('测试任务'), url: '/tasks', icon: ListChecks },
        { title: translate('测试报告'), url: '/reports', icon: BarChart3 },
      ],
    },
    {
      key: 'configure',
      title: translate('配置'),
      items: [
        { title: translate('网关'), url: '/gateways', icon: Network },
        { title: translate('测试数据'), url: '/datasets', icon: Database },
        { title: translate('时延预设'), url: '/timing-presets', icon: Gauge },
      ],
    },
  ], [locale])
}

export function useNavigationCommands(): readonly CommandPaletteAction[] {
  const navigate = useLocaleNavigate()
  const navigationGroups = useNavigationGroups()

  return useMemo(() => navigationGroups.flatMap((group) => (
    group.items.map((item) => {
      const icon = item.icon as LucideIcon | undefined
      return {
        id: `navigate:${item.url}`,
        title: item.title,
        description: group.title ?? translate("其他"),
        group: translate('页面'),
        icon,
        keywords: [item.url, translate('打开'), translate('前往'), translate('导航'), 'navigate'],
        run: () => navigate({ to: item.url }),
      }
    })
  )), [navigate, navigationGroups])
}
