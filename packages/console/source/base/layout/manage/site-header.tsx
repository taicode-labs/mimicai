import { ManageHeader } from '@taicode/common-web/components/manage-header'
import { RouteBreadcrumb } from '@taicode/common-web/components/route-breadcrumb'
import { ColorThemeSwitcher, ThemeSwitcher } from '@taicode/common-web/ui'

export function SiteHeader() {
  return (
    <ManageHeader
      breadcrumb={<RouteBreadcrumb translateTitle={(title) => title} />}
      actions={(
        <>
          <ColorThemeSwitcher />
          <ThemeSwitcher />
        </>
      )}
    />
  )
}
