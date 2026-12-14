import { UserError } from '@errors'
import type { Prisma } from '@prisma/generated/client'
import { runtimeConfig } from '@root/configs'
import { getProtocolAdapter } from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import { createSecretBox } from './crypto'
import type {
  CreateGatewayBody,
  GatewayEndpointInput,
  GatewayEndpointView,
  GatewayView,
  UpdateGatewayBody,
} from './schema'

export type GatewayService = ReturnType<typeof createGatewayService>

const gatewayInclude = {
  endpoints: { orderBy: { protocol: 'asc' as const } },
  _count: { select: { tasks: true, monitors: true } },
} as const

type GatewayRow = Prisma.GatewayGetPayload<{ include: typeof gatewayInclude }>

export interface GatewayConnection {
  readonly gatewayId: string
  readonly gatewayName: string
  readonly protocol: string
  readonly baseUrl: string
  readonly apiKey: string
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function normalizedEndpoints(endpoints: readonly GatewayEndpointInput[]): GatewayEndpointInput[] {
  const seen = new Set<string>()
  return endpoints.map((endpoint) => {
    const protocol = endpoint.protocol.trim()
    if (seen.has(protocol)) {
      throw new UserError('GATEWAY_PROTOCOL_DUPLICATE', { protocol }, `协议「${protocol}」重复配置了入口地址`)
    }
    if (getProtocolAdapter(protocol) === null) {
      throw new UserError('UNSUPPORTED_PROTOCOL', { protocol }, `协议「${protocol}」尚未注册执行适配器`)
    }
    seen.add(protocol)
    return { protocol, baseUrl: normalizeBaseUrl(endpoint.baseUrl) }
  })
}

function endpointViews(row: GatewayRow): GatewayEndpointView[] {
  return row.endpoints.map((endpoint) => ({
    protocol: endpoint.protocol,
    baseUrl: endpoint.baseUrl,
  }))
}

function toView(row: GatewayRow): GatewayView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    builtIn: row.builtIn,
    apiKeySet: row.apiKeyCiphertext !== null && row.apiKeyCiphertext !== '',
    endpoints: endpointViews(row),
    taskCount: row._count.tasks,
    monitorCount: row._count.monitors,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function createGatewayService(
  db: Database,
  runtime: { readonly encryptionKey: string | null; readonly stateDir: string },
) {
  const secrets = createSecretBox(runtime.encryptionKey, runtime.stateDir)

  async function ensureNameAvailable(name: string, exceptId?: string): Promise<void> {
    const duplicate = await db.gateway.findFirst({
      where: {
        name,
        ...(exceptId === undefined ? {} : { id: { not: exceptId } }),
      },
      select: { id: true },
    })
    if (duplicate !== null) {
      throw new UserError('GATEWAY_NAME_EXISTS', { name }, `网关名称「${name}」已存在`)
    }
  }

  async function list(): Promise<GatewayView[]> {
    const rows = await db.gateway.findMany({
      include: gatewayInclude,
      orderBy: [{ builtIn: 'desc' }, { name: 'asc' }],
    })
    return rows.map(toView)
  }

  async function requireGateway(gatewayId: string): Promise<GatewayRow> {
    const row = await db.gateway.findUnique({
      where: { id: gatewayId },
      include: gatewayInclude,
    })
    if (row === null) throw new UserError('GATEWAY_NOT_FOUND', { gatewayId }, '目标网关不存在')
    return row
  }

  async function findByEndpoint(gatewayId: string, protocol: string): Promise<GatewayEndpointView | null> {
    const row = await db.gatewayEndpoint.findUnique({
      where: { gatewayId_protocol: { gatewayId, protocol } },
      select: { protocol: true, baseUrl: true },
    })
    return row
  }

  async function requireEndpoint(gatewayId: string, protocol: string): Promise<GatewayEndpointView> {
    const gateway = await db.gateway.findUnique({
      where: { id: gatewayId },
      select: {
        name: true,
        endpoints: {
          where: { protocol },
          select: { protocol: true, baseUrl: true },
          take: 1,
        },
      },
    })
    if (gateway === null) throw new UserError('GATEWAY_NOT_FOUND', { gatewayId }, '目标网关不存在')
    const endpoint = gateway.endpoints[0]
    if (endpoint === undefined) {
      throw new UserError(
        'GATEWAY_PROTOCOL_NOT_CONFIGURED',
        { gatewayId, protocol, gatewayName: gateway.name },
        `网关「${gateway.name}」尚未配置协议「${protocol}」的请求地址`,
      )
    }
    return endpoint
  }

  async function create(body: CreateGatewayBody): Promise<GatewayView> {
    const name = body.name.trim()
    await ensureNameAvailable(name)
    const endpoints = normalizedEndpoints(body.endpoints)
    const apiKeyCiphertext = body.apiKey === undefined || body.apiKey === null || body.apiKey === ''
      ? null
      : await secrets.seal(body.apiKey)
    const row = await db.gateway.create({
      data: {
        name,
        description: body.description?.trim() || null,
        apiKeyCiphertext,
        endpoints: { create: endpoints },
      },
      include: gatewayInclude,
    })
    return toView(row)
  }

  async function update(body: UpdateGatewayBody): Promise<GatewayView> {
    const existing = await requireGateway(body.gatewayId)
    if (existing.builtIn) {
      throw new UserError('BUILT_IN_GATEWAY_READ_ONLY', { gatewayId: existing.id }, '内置网关不可修改')
    }
    if (body.name !== undefined) await ensureNameAvailable(body.name.trim(), existing.id)
    const endpoints = body.endpoints === undefined ? undefined : normalizedEndpoints(body.endpoints)
    const apiKeyCiphertext = body.apiKey === undefined
      ? undefined
      : body.apiKey === null || body.apiKey === ''
        ? null
        : await secrets.seal(body.apiKey)

    const row = await db.$transaction(async (tx) => {
      await tx.gateway.update({
        where: { id: existing.id },
        data: {
          ...(body.name === undefined ? {} : { name: body.name.trim() }),
          ...(body.description === undefined ? {} : { description: body.description?.trim() || null }),
          ...(apiKeyCiphertext === undefined ? {} : { apiKeyCiphertext }),
        },
      })
      if (endpoints !== undefined) {
        await tx.gatewayEndpoint.deleteMany({ where: { gatewayId: existing.id } })
        await tx.gatewayEndpoint.createMany({
          data: endpoints.map((endpoint) => ({ ...endpoint, gatewayId: existing.id })),
        })
      }
      return tx.gateway.findUniqueOrThrow({
        where: { id: existing.id },
        include: gatewayInclude,
      })
    })
    return toView(row)
  }

  async function remove(gatewayId: string): Promise<boolean> {
    const existing = await requireGateway(gatewayId)
    if (existing.builtIn) {
      throw new UserError('BUILT_IN_GATEWAY_READ_ONLY', { gatewayId: existing.id }, '内置网关不可删除')
    }
    if (existing._count.tasks + existing._count.monitors > 0) {
      throw new UserError(
        'GATEWAY_IN_USE',
        {
          gatewayId: existing.id,
          taskCount: existing._count.tasks,
          monitorCount: existing._count.monitors,
        },
        `网关「${existing.name}」仍被 ${existing._count.tasks} 个测试任务和 ${existing._count.monitors} 个实时监控引用，请先复制或删除相关配置`,
      )
    }
    await db.gateway.delete({ where: { id: existing.id } })
    return true
  }

  async function resolveConnection(gatewayId: string, protocol: string): Promise<GatewayConnection> {
    const gateway = await requireGateway(gatewayId)
    const endpoint = gateway.endpoints.find((candidate) => candidate.protocol === protocol)
    if (endpoint === undefined) {
      throw new UserError(
        'GATEWAY_PROTOCOL_NOT_CONFIGURED',
        { gatewayId, protocol, gatewayName: gateway.name },
        `网关「${gateway.name}」尚未配置协议「${protocol}」的请求地址`,
      )
    }
    let apiKey = ''
    if (gateway.apiKeyCiphertext !== null && gateway.apiKeyCiphertext !== '') {
      try {
        apiKey = await secrets.open(gateway.apiKeyCiphertext)
      } catch {
        throw new UserError('GATEWAY_SECRET_UNAVAILABLE', { gatewayId }, '网关 API Key 无法解密，请重新配置')
      }
    }
    return {
      gatewayId: gateway.id,
      gatewayName: gateway.name,
      protocol: endpoint.protocol,
      baseUrl: endpoint.baseUrl,
      apiKey,
    }
  }

  return {
    list,
    requireGateway,
    findByEndpoint,
    requireEndpoint,
    create,
    update,
    remove,
    resolveConnection,
    async dispose() {},
  }
}

export const gatewayService = defineService({
  name: 'gateway',
  uses: [databaseStore, runtimeConfig] as const,
  create: (ctx) => createGatewayService(ctx.stores.database, ctx.configs.runtime),
})
