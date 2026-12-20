import { ManageHeader } from '@taicode/common-web/components/manage-header'
import { RouteBreadcrumb } from '@taicode/common-web/components/route-breadcrumb'
import { ColorThemeSwitcher, ThemeSwitcher } from '@taicode/common-web/ui'

import { LanguageSwitcher } from '@root/base/layout/shared/language-switcher'
import { translateText } from '@root/locale'

export function SiteHeader() {
  return (
    <ManageHeader
      breadcrumb={<RouteBreadcrumb translateTitle={translateText} />}
      actions={(
        <>
          <LanguageSwitcher />
          <ColorThemeSwitcher />
          <ThemeSwitcher />
        </>
      )}
    />
  )
}
