import type React from 'react'
import { useEffect, useState } from 'react'
import { InfoIcon } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenuButton,
  ColorThemeSwitcher,
  ThemeSwitcher,
  useSidebar,
} from '@taicode/common-web/ui'
import { useRoutePath } from '@taicode/common-web/core'
import { CommandPaletteTrigger } from '@taicode/common-web/components/command-palette'
import { ManageSidebarNavigation } from '@taicode/common-web/components/manage-sidebar-navigation'
import { RouterNavigationLink } from '@taicode/common-web/components/navigation-link'

import { AboutDialog } from '@root/base/about-dialog'

import { navigationGroups } from './navigation'

export function AppSidebar(params: React.ComponentProps<typeof Sidebar>) {
  const { ...props } = params
  const pathname = useRoutePath()
  const { isMobile, setOpenMobile } = useSidebar()
  const [aboutOpen, setAboutOpen] = useState(false)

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
            <span className="text-ui-md font-bold">MIMICAI</span>
          </RouterNavigationLink>
        </div>
      </SidebarHeader>
      <div className="px-3 pb-2">
        <CommandPaletteTrigger />
      </div>
      <SidebarContent>
        <ManageSidebarNavigation
          groups={navigationGroups}
          linkComponent={RouterNavigationLink}
        />
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t border-sidebar-border px-2 py-2.5">
        <SidebarMenuButton
          type="button"
          size="sm"
          tooltip="关于 MimicAI"
          className="text-muted-foreground"
          onClick={() => setAboutOpen(true)}
        >
          <InfoIcon aria-hidden="true" />
          <span className="min-w-0 truncate">关于 MimicAI</span>
        </SidebarMenuButton>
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
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </Sidebar>
  )
}
