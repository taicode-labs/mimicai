import { browserPlatform, defineWeb } from '@taicode/common-web/core'

import { mimicaiClient } from '@root/clients'
import { routes } from '@root/routes'
import { mimicai } from '@root/services/mimicai'
import { shell } from '@root/shell'

export const app = defineWeb(browserPlatform, {
  clients: [mimicaiClient],
  services: [mimicai],
  routes,
  shell,
})
