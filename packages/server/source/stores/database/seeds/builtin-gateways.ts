import { listBuiltinProtocols } from '@root/protocols'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

export const BUILTIN_GATEWAY_ID = 'system-mimicai'
export const BUILTIN_GATEWAY_NAME = 'MimicAI 内置'
const BUILTIN_GATEWAY_BASE_URL = 'http://127.0.0.1:8451'

export const builtInGatewaysSeed = defineStoreSeed<Database>({
  name: 'builtin-gateways',
  environments: ALL_SEED_ENVIRONMENTS,
  async load(db) {
    const endpoints = listBuiltinProtocols().map((protocol) => ({
      protocol: protocol.id,
      baseUrl: BUILTIN_GATEWAY_BASE_URL,
    }))

    await db.$transaction(async (tx) => {
      await tx.gateway.upsert({
        where: { id: BUILTIN_GATEWAY_ID },
        update: {
          name: BUILTIN_GATEWAY_NAME,
          description: 'MimicAI 内置自测网关，覆盖当前已注册的全部协议。',
          builtIn: true,
        },
        create: {
          id: BUILTIN_GATEWAY_ID,
          name: BUILTIN_GATEWAY_NAME,
          description: 'MimicAI 内置自测网关，覆盖当前已注册的全部协议。',
          builtIn: true,
        },
      })
      await tx.gatewayEndpoint.deleteMany({ where: { gatewayId: BUILTIN_GATEWAY_ID } })
      await tx.gatewayEndpoint.createMany({
        data: endpoints.map((endpoint) => ({ ...endpoint, gatewayId: BUILTIN_GATEWAY_ID })),
      })
    })
  },
})
