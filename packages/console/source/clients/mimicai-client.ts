import { defineClient } from '@taicode/common-web/core'
import { errorInterceptor } from '@taicode/common-web/utils/http-error'

import { createClient, createConfig } from './generated/client'

import type { Client } from './generated/client'
import type { ConsoleEnv } from '@root/env'

export type MimicaiClient = Client

export const mimicaiClient = defineClient<'mimicai', MimicaiClient, [], ConsoleEnv>({
  name: 'mimicai',
  create: ({ env, fetch }) => {
    const client = createClient(createConfig({
      baseUrl: env.apiBaseUrl,
      throwOnError: true,
      fetch,
    }))
    client.interceptors.response.use(errorInterceptor)
    return client
  },
})
