import { defineWebShell } from '@taicode/common-web/core'
import { OfflineIndicator } from '@taicode/common-web/components/offline-indicator'

export const shell = defineWebShell({
  create: () => function ConsoleShell({ children }) {
    return (
      <>
        <OfflineIndicator />
        {children}
      </>
    )
  },
})
