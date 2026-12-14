import { useCore } from '@taicode/common-web/core'

import type { app } from '@root/app'

export function useServices() {
  return useCore<typeof app>().services
}
