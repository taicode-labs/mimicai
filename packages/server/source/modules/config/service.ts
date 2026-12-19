import { runtimeConfig } from '@root/configs'
import { defineService } from '@taicode/common-server'

import type { PublicConfigView } from './schema'

export const configService = defineService({
  name: 'config',
  uses: [runtimeConfig] as const,
  create: (ctx) => ({
    getPublic(): PublicConfigView {
      return {
        mimicaiBaseUrl: ctx.configs.runtime.publicBaseUrl,
      }
    },
    async dispose() {},
  }),
})
