import type React from 'react'
import { useEffect } from 'react'
import { InfoIcon, SearchIcon } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  ThemeSwitcher,
  useSidebar,
} from '@taicode/common-web/ui'
import { useRoutePath } from '@taicode/common-web/core'
import { useCommandPalette } from '@taicode/common-web/components/command-palette'
import { ManageSidebarNavigation } from '@taicode/common-web/components/manage-sidebar-navigation'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'

import { ColorThemeSwitcher } from './color-theme-switcher'
import { navigationGroups } from './navigation'

const FOOTER_NAVIGATION_GROUPS = [
  {
    items: [
      { title: '关于我们', url: '/about', icon: InfoIcon },
    ],
  },
] as const

export function AppSidebar(params: React.ComponentProps<typeof Sidebar>) {
  const { ...props } = params
  const pathname = useRoutePath()
  const commandPalette = useCommandPalette()
  const { isMobile, setOpenMobile } = useSidebar()

  useEffect(() => {
    if (isMobile) setOpenMobile(false)
  }, [isMobile, pathname, setOpenMobile])

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="gap-2 px-3 pb-2 pt-2.5">
        <div className="flex h-(--control-sm) items-center gap-2">
          <RouterNavigationLink
            to="/overview"
            className="flex items-center gap-2 rounded-(--radius-ui-sm) text-foreground outline-none transition-opacity duration-(--motion-fast) hover:opacity-75 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-ui-md font-bold tracking-[0.08em]">MIMICAI</span>
          </RouterNavigationLink>
        </div>
      </SidebarHeader>
      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={commandPalette.open}
          className="flex h-(--control-sm) w-full items-center gap-2 rounded-(--radius-ui-md) bg-card px-2.5 text-left text-ui-sm text-muted-foreground shadow-[0_0_0_1px_var(--cf-line-overlay),0_1px_2px_rgb(0_0_0/0.05)] outline-none transition-colors duration-(--motion-fast) hover:bg-(--cf-surface-recessed) focus-visible:ring-2 focus-visible:ring-ring"
          aria-haspopup="dialog"
          aria-expanded={commandPalette.isOpen}
        >
          <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">快速搜索...</span>
          <kbd className="shrink-0 rounded-(--radius-ui-xs) border border-border bg-muted px-1.5 py-0.5 text-ui-2xs text-muted-foreground">⌘K</kbd>
        </button>
      </div>
      <SidebarContent>
        <ManageSidebarNavigation
          groups={navigationGroups}
          linkComponent={RouterNavigationLink}
        />
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t border-sidebar-border px-2 py-2.5">
        <ManageSidebarNavigation
          groups={FOOTER_NAVIGATION_GROUPS}
          linkComponent={RouterNavigationLink}
        />
        {isMobile ? (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-ui-xs font-medium text-muted-foreground">外观</span>
            <div className="flex items-center gap-1">
              <ColorThemeSwitcher />
              <ThemeSwitcher />
            </div>
          </div>
        ) : null}
      </SidebarFooter>
    </Sidebar>
  )
}
