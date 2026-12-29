import { OfflineIndicator } from '@taicode/common-web/components/offline-indicator'

import { LocaleRuntime } from '@root/locale'

import type { ReactNode } from 'react'

interface ConsoleShellProps {
  readonly children?: ReactNode
}

export function ConsoleShell(props: ConsoleShellProps) {
  return (
    <LocaleRuntime>
      <OfflineIndicator />
      {props.children}
    </LocaleRuntime>
  )
}
