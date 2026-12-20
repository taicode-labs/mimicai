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

import { AboutDialog } from '@root/base/about-dialog'
import { translate, LocaleLink } from '@root/locale'
import { LanguageSwitcher } from '@root/base/layout/shared/language-switcher'

import { useNavigationGroups } from './navigation'

export function AppSidebar(params: React.ComponentProps<typeof Sidebar>) {
  const { ...props } = params
  const pathname = useRoutePath()
  const { isMobile, setOpenMobile } = useSidebar()
  const [aboutOpen, setAboutOpen] = useState(false)
  const navigationGroups = useNavigationGroups()

  useEffect(() => {
    if (isMobile) setOpenMobile(false)
  }, [isMobile, pathname, setOpenMobile])

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="gap-2 px-3 pb-2 pt-2.5">
        <div className="flex h-(--control-sm) items-center gap-2">
          <LocaleLink
            to="/overview"
            className="flex items-center gap-2 rounded-(--radius-ui-sm) text-foreground outline-none transition-opacity duration-(--motion-fast) hover:opacity-75 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-ui-md font-bold">MIMICAI</span>
          </LocaleLink>
        </div>
      </SidebarHeader>
      <div className="px-3 pb-2">
        <CommandPaletteTrigger label={translate("快速搜索...")} />
      </div>
      <SidebarContent>
        <ManageSidebarNavigation
          groups={navigationGroups}
          linkComponent={LocaleLink}
        />
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t border-sidebar-border px-2 py-2.5">
        <SidebarMenuButton
          type="button"
          size="sm"
          tooltip={translate("关于 MimicAI")}
          className="text-muted-foreground"
          onClick={() => setAboutOpen(true)}
        >
          <InfoIcon aria-hidden="true" />
          <span className="min-w-0 truncate">{translate("关于 MimicAI")}</span>
        </SidebarMenuButton>
        {isMobile ? (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-ui-xs font-medium text-muted-foreground">{translate("外观")}</span>
            <div className="flex items-center gap-1">
              <LanguageSwitcher />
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
