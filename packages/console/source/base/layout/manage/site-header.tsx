import { RouteBreadcrumb } from '@taicode/common-web/components/route-breadcrumb'
import { SidebarTrigger, ThemeSwitcher } from '@taicode/common-web/ui'

import { ColorThemeSwitcher } from './color-theme-switcher'

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 flex h-(--layout-header-height) shrink-0 items-center gap-2 border-b border-border bg-background">
      <div className="flex w-full items-center justify-between gap-2 px-4 lg:gap-3">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-1">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <div className="min-w-0 flex-1">
            <RouteBreadcrumb translateTitle={(title) => title} />
          </div>
        </div>

        <div className="flex h-8 shrink-0 items-center gap-1">
          <ColorThemeSwitcher />
          <ThemeSwitcher />
        </div>
      </div>
    </header>
  )
}
