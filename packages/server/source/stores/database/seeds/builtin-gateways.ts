import type { RuntimeEnv } from '@root/configs/runtime'
import { listBuiltinProtocols } from '@root/protocols'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

export const BUILTIN_GATEWAY_ID = 'system-mimicai'
export const BUILTIN_GATEWAY_NAME = 'MimicAI 内置'
export const BUILTIN_UNKNOWN_GATEWAY_ID = 'unknown-gateway'
export const BUILTIN_UNKNOWN_GATEWAY_NAME = '未知网关'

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
      const gateways = [
        {
          id: BUILTIN_GATEWAY_ID,
          name: BUILTIN_GATEWAY_NAME,
          description: 'MimicAI 内置自测网关，覆盖当前已注册的全部协议。',
          defaultModel: 'mimicai-demo',
        },
        {
          id: BUILTIN_UNKNOWN_GATEWAY_ID,
          name: BUILTIN_UNKNOWN_GATEWAY_NAME,
          description: '承接未绑定具体任务或网关的默认请求，并使用内置监控配置生成稳定模拟响应。',
          defaultModel: 'mimicai-default',
        },
      ] as const

      for (const gateway of gateways) {
        await tx.gateway.upsert({
          where: { id: gateway.id },
          update: {
            name: gateway.name,
            description: gateway.description,
            mimicaiBaseUrl: baseUrl,
            defaultModel: gateway.defaultModel,
            builtIn: true,
          },
          create: {
            id: gateway.id,
            name: gateway.name,
            description: gateway.description,
            mimicaiBaseUrl: baseUrl,
            defaultModel: gateway.defaultModel,
            builtIn: true,
          },
        })
        for (const endpoint of endpoints) {
          await tx.gatewayEndpoint.upsert({
            where: {
              gatewayEndpointProtocolKey: {
                gatewayId: gateway.id,
                protocol: endpoint.protocol,
              },
            },
            update: { baseUrl: endpoint.baseUrl },
            create: { ...endpoint, gatewayId: gateway.id },
          })
        }
      }
    })
  },
})
