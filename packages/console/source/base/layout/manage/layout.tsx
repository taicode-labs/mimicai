import * as React from 'react'
import {
  ManageLayout as CommonManageLayout,
  ManageContent as CommonManageContent,
  ManageMain,
  ManageToolbar,
  ManageToolbarRegion,
} from '@taicode/common-web/layout/manage'
import type { ManageContentProps } from '@taicode/common-web/layout/manage'
import { useRoutePath } from '@taicode/common-web/core'

import { useNavigationCommands } from './navigation'
import { AppSidebar } from './sidebar'
import { SiteHeader } from './site-header'
import { translate } from '@root/locale'

interface ManageLayoutProps {
  readonly children: React.ReactNode
}

export function ManageLayout(props: ManageLayoutProps) {
  const routePath = useRoutePath()
  const commands = useNavigationCommands()

  React.useEffect(() => {
    window.scrollTo(0, 0)
  }, [routePath])

  return (
    <CommonManageLayout
      sidebar={<AppSidebar />}
      header={<SiteHeader />}
      commandPalette={{
        commands,
        title: translate("命令搜索"),
        description: translate("搜索页面或执行当前页面的操作"),
        placeholder: translate("搜索页面和操作..."),
        emptyText: translate("没有找到匹配的页面或操作"),
        hint: translate("↑↓ 选择 · Enter 打开 · Esc 关闭"),
      }}
    >
      {props.children}
    </CommonManageLayout>
  )
}

export function ManageContent(props: ManageContentProps) {
  return <CommonManageContent {...props} />
}

export { ManageMain, ManageToolbar, ManageToolbarRegion }
export type { ManageContentProps }
