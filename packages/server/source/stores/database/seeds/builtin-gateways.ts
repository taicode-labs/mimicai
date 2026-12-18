import type { RuntimeEnv } from '@root/configs/runtime'
import { listBuiltinProtocols } from '@root/protocols'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

export const BUILTIN_GATEWAY_ID = 'system-mimicai'
export const BUILTIN_GATEWAY_NAME = 'MimicAI 内置'

export const builtInGatewaysSeed = defineStoreSeed<Database, RuntimeEnv>({
  name: 'builtin-gateways',
  environments: ALL_SEED_ENVIRONMENTS,
  async load(db, ctx) {
    const baseUrl = `http://127.0.0.1:${ctx.env.API_PORT}`
    const endpoints = listBuiltinProtocols().map((protocol) => ({
      protocol: protocol.id,
      baseUrl,
    }))

    await db.$transaction(async (tx) => {
      await tx.gateway.upsert({
        where: { id: BUILTIN_GATEWAY_ID },
        update: {
          name: BUILTIN_GATEWAY_NAME,
          description: 'MimicAI 内置自测网关，覆盖当前已注册的全部协议。',
          mimicaiBaseUrl: baseUrl,
          defaultModel: 'mimicai-demo',
          builtIn: true,
        },
        create: {
          id: BUILTIN_GATEWAY_ID,
          name: BUILTIN_GATEWAY_NAME,
          description: 'MimicAI 内置自测网关，覆盖当前已注册的全部协议。',
          mimicaiBaseUrl: baseUrl,
          defaultModel: 'mimicai-demo',
          builtIn: true,
        },
      })
      for (const endpoint of endpoints) {
        await tx.gatewayEndpoint.upsert({
          where: {
            gatewayEndpointProtocolKey: {
              gatewayId: BUILTIN_GATEWAY_ID,
              protocol: endpoint.protocol,
            },
          },
          update: { baseUrl: endpoint.baseUrl },
          create: { ...endpoint, gatewayId: BUILTIN_GATEWAY_ID },
        })
      }
    })
  },
})
