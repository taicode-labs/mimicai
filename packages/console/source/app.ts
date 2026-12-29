import { defineApp } from '@taicode/common-web/core'

import { mimicaiClient } from '@root/clients'
import { i18n } from '@root/locale'
import { routes } from '@root/routes'
import { mimicai } from '@root/services/mimicai'

export const app = defineApp({
  modules: {
    clients: [mimicaiClient],
    services: [mimicai],
    routes,
  },
  runtime: { i18n },
})
