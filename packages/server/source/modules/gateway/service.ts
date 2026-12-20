import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

import { UserError } from '@errors'
import {
  createFreshConnectionDispatcher,
  type ExecutionPlanCoordinator,
  freshConnectionRequest,
} from '@modules/execution'
import { replayService } from '@modules/replay/service'
import type { Prisma } from '@prisma/generated/client'
import {
  applyMimicaiRequestControl,
  buildProtocolHeaders,
  buildTaskRequest,
  getProtocolAdapter,
  parseProtocolResponse,
} from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { parseSseText } from '@shared/sse'
import { defineService } from '@taicode/common-server'

import { createSecretBox } from './crypto'
import type {
  CreateGatewayBody,
  GatewayConnectionTestBody,
  GatewayConnectionTestView,
  GatewayEndpointInput,
  GatewayEndpointView,
  GatewayMimicaiTestBody,
  GatewayProbeResult,
  GatewayView,
  UpdateGatewayBody,
} from './schema'

export type GatewayService = ReturnType<typeof createGatewayService>

const gatewayInclude = {
  endpoints: {
    orderBy: { protocol: 'asc' },
    include: {
      _count: { select: { experimentSpecifications: true } },
      experimentSpecifications: {
        where: {
          OR: [
            { tasks: { some: {} } },
            { monitors: { some: {} } },
          ],
        },
        select: {
          _count: { select: { tasks: true, monitors: true } },
        },
      },
    },
  },
} satisfies Prisma.GatewayInclude

type GatewayRow = Prisma.GatewayGetPayload<{ include: typeof gatewayInclude }>

export interface GatewayConnection {
  readonly gatewayEndpointId: string
  readonly gatewayId: string
  readonly gatewayName: string
  readonly protocol: string
  readonly baseUrl: string
  readonly mimicaiBaseUrl: string | null
  readonly apiKey: string
}

export interface GatewayEndpointIdentity {
  readonly gatewayEndpointId: string
  readonly gatewayId: string
  readonly gatewayName: string
  readonly protocol: string
  readonly baseUrl: string
}

type UpdateGatewayInput = UpdateGatewayBody & { readonly gatewayId: string }

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function normalizeOptionalBaseUrl(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value
  return normalizeBaseUrl(value)
}

function statusUrlFor(baseUrl: string): string {
  const url = new URL(normalizeBaseUrl(baseUrl))
  const pathname = url.pathname.replace(/\/+$/, '')
  if (!pathname.endsWith('/v1') && !pathname.endsWith('/v1beta')) {
    url.pathname = `${pathname}/v1`
  }
  return url.toString()
}

function safeBodyExcerpt(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

function requestErrorMessage(cause: unknown): string {
  if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
    return '连接超时，请检查地址和网络是否可达'
  }
  if (cause instanceof Error) {
    const code = typeof cause.cause === 'object' && cause.cause !== null
      ? (cause.cause as { code?: unknown }).code
      : undefined
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return '域名无法解析，请检查地址是否正确、网络是否可达'
    }
    if (code === 'ECONNREFUSED') {
      return '连接被拒绝，请检查服务是否已启动、端口是否正确'
    }
    if (cause.message === 'fetch failed') {
      return '无法连接，请检查地址和网络是否可达'
    }
    return cause.message.slice(0, 240)
  }
  return String(cause).slice(0, 240)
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
    id: endpoint.id,
    protocol: endpoint.protocol,
    baseUrl: endpoint.baseUrl,
  }))
}

function usageOf(row: GatewayRow): {
  taskCount: number
  monitorCount: number
  experimentSpecificationCount: number
} {
  return row.endpoints.reduce((usage, endpoint) => ({
    taskCount: usage.taskCount + endpoint.experimentSpecifications.reduce(
      (count, experimentSpecification) => count + experimentSpecification._count.tasks,
      0,
    ),
    monitorCount: usage.monitorCount + endpoint.experimentSpecifications.reduce(
      (count, experimentSpecification) => count + experimentSpecification._count.monitors,
      0,
    ),
    experimentSpecificationCount: usage.experimentSpecificationCount
      + endpoint._count.experimentSpecifications,
  }), { taskCount: 0, monitorCount: 0, experimentSpecificationCount: 0 })
}

function toView(row: GatewayRow): GatewayView {
  const { taskCount, monitorCount } = usageOf(row)
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    builtIn: row.builtIn,
    apiKeySet: row.apiKeyCiphertext !== null && row.apiKeyCiphertext !== '',
    mimicaiBaseUrl: row.mimicaiBaseUrl,
    defaultModel: row.defaultModel,
    endpoints: endpointViews(row),
    taskCount,
    monitorCount,
    lastUsedTime: row.lastUsedTime?.toISOString() ?? null,
    createdTime: row.createdTime.toISOString(),
    updatedTime: row.updatedTime.toISOString(),
  }
}

export function createGatewayService(db: Database, planCoordinator: ExecutionPlanCoordinator) {
  const secrets = createSecretBox()
  const dispatcher = createFreshConnectionDispatcher()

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

  async function markUsed(gatewayId: string, usedTime = new Date()): Promise<void> {
    await db.gateway.update({
      where: { id: gatewayId },
      data: { lastUsedTime: usedTime },
    })
  }

  async function requireGateway(gatewayId: string): Promise<GatewayRow> {
    const row = await db.gateway.findUnique({
      where: { id: gatewayId },
      include: gatewayInclude,
    })
    if (row === null) throw new UserError('GATEWAY_NOT_FOUND', { gatewayId }, '目标网关不存在')
    return row
  }

  async function requireEndpointById(gatewayEndpointId: string): Promise<GatewayEndpointIdentity> {
    const row = await db.gatewayEndpoint.findUnique({
      where: { id: gatewayEndpointId },
      select: {
        id: true,
        protocol: true,
        baseUrl: true,
        gateway: { select: { id: true, name: true } },
      },
    })
    if (row === null) {
      throw new UserError('GATEWAY_ENDPOINT_NOT_FOUND', { gatewayEndpointId }, '目标网关协议入口不存在')
    }
    return {
      gatewayEndpointId: row.id,
      gatewayId: row.gateway.id,
      gatewayName: row.gateway.name,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
    }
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
        mimicaiBaseUrl: normalizeOptionalBaseUrl(body.mimicaiBaseUrl) ?? null,
        defaultModel: body.defaultModel?.trim() || null,
        endpoints: { create: endpoints },
      },
      include: gatewayInclude,
    })
    return toView(row)
  }

  async function update(body: UpdateGatewayInput): Promise<GatewayView> {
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
          ...(body.mimicaiBaseUrl === undefined
            ? {}
            : { mimicaiBaseUrl: normalizeOptionalBaseUrl(body.mimicaiBaseUrl) ?? null }),
          ...(body.defaultModel === undefined ? {} : { defaultModel: body.defaultModel?.trim() || null }),
        },
      })
      if (endpoints !== undefined) {
        const existingByProtocol = new Map(
          existing.endpoints.map((endpoint) => [endpoint.protocol, endpoint]),
        )
        const incomingProtocols = new Set(endpoints.map((endpoint) => endpoint.protocol))
        const removed = existing.endpoints.filter((endpoint) => !incomingProtocols.has(endpoint.protocol))
        const inUse = removed.filter((endpoint) => endpoint._count.experimentSpecifications > 0)
        if (inUse.length > 0) {
          throw new UserError(
            'GATEWAY_ENDPOINT_IN_USE',
            {
              gatewayId: existing.id,
              protocols: inUse.map((endpoint) => endpoint.protocol),
            },
            `协议入口「${inUse.map((endpoint) => endpoint.protocol).join('、')}」仍被任务、监控或历史实验规格引用，不能移除`,
          )
        }

        for (const endpoint of endpoints) {
          const current = existingByProtocol.get(endpoint.protocol)
          if (current === undefined) {
            await tx.gatewayEndpoint.create({
              data: { ...endpoint, gatewayId: existing.id },
            })
          } else if (current.baseUrl !== endpoint.baseUrl) {
            await tx.gatewayEndpoint.update({
              where: { id: current.id },
              data: { baseUrl: endpoint.baseUrl },
            })
          }
        }
        if (removed.length > 0) {
          await tx.gatewayEndpoint.deleteMany({
            where: { id: { in: removed.map((endpoint) => endpoint.id) } },
          })
        }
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
    const { taskCount, monitorCount, experimentSpecificationCount } = usageOf(existing)
    if (experimentSpecificationCount > 0) {
      throw new UserError(
        'GATEWAY_IN_USE',
        {
          gatewayId: existing.id,
          taskCount,
          monitorCount,
          experimentSpecificationCount,
        },
        `网关「${existing.name}」仍被 ${taskCount} 个测试任务、${monitorCount} 个实时监控和 ${experimentSpecificationCount} 个实验规格（含历史版本）引用，请先删除相关配置`,
      )
    }
    await db.gateway.delete({ where: { id: existing.id } })
    return true
  }

  async function resolveEndpointConnection(gatewayEndpointId: string): Promise<GatewayConnection> {
    const row = await db.gatewayEndpoint.findUnique({
      where: { id: gatewayEndpointId },
      select: {
        id: true,
        protocol: true,
        baseUrl: true,
        gateway: {
          select: {
            id: true,
            name: true,
            mimicaiBaseUrl: true,
            apiKeyCiphertext: true,
          },
        },
      },
    })
    if (row === null) {
      throw new UserError('GATEWAY_ENDPOINT_NOT_FOUND', { gatewayEndpointId }, '目标网关协议入口不存在')
    }
    let apiKey = ''
    if (row.gateway.apiKeyCiphertext !== null && row.gateway.apiKeyCiphertext !== '') {
      try {
        apiKey = await secrets.open(row.gateway.apiKeyCiphertext)
      } catch {
        throw new UserError(
          'GATEWAY_SECRET_UNAVAILABLE',
          { gatewayId: row.gateway.id },
          '网关 API Key 无法解密，请重新配置',
        )
      }
    }
    return {
      gatewayEndpointId: row.id,
      gatewayId: row.gateway.id,
      gatewayName: row.gateway.name,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      mimicaiBaseUrl: row.gateway.mimicaiBaseUrl,
      apiKey,
    }
  }

  async function testMimicai(
    body: Pick<GatewayConnectionTestBody, 'mimicaiBaseUrl' | 'protocol'>,
  ): Promise<GatewayProbeResult> {
    const statusUrl = statusUrlFor(body.mimicaiBaseUrl)
    const started = performance.now()
    try {
      const response = await freshConnectionRequest(statusUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
        dispatcher,
      })
      const text = await response.body.text()
      const statusCode = response.statusCode
      const ok = statusCode >= 200 && statusCode < 300
      const durationMilliseconds = Math.max(0, performance.now() - started)
      if (!ok) {
        const detail = safeBodyExcerpt(text)
        return {
          succeeded: false,
          statusCode,
          durationMilliseconds,
          message: detail === ''
            ? `MimicAI 地址返回 HTTP ${statusCode}`
            : `MimicAI 地址返回 HTTP ${statusCode}：${detail}`,
        }
      }

      let payload: Record<string, unknown> | null = null
      try {
        const parsed = JSON.parse(text) as unknown
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>
        }
      } catch {
        payload = null
      }
      if (payload?.status !== 'SUCCESS') {
        return {
          succeeded: false,
          statusCode,
          durationMilliseconds,
          message: '地址已响应，但返回内容不是 MimicAI 状态信息',
        }
      }

      const data = typeof payload.data === 'object' && payload.data !== null
        ? payload.data as Record<string, unknown>
        : null
      const protocols = Array.isArray(data?.protocols) ? data.protocols : []
      const supportsProtocol = protocols.some((protocol) => (
        typeof protocol === 'object'
        && protocol !== null
        && (protocol as Record<string, unknown>).id === body.protocol
      ))
      if (!supportsProtocol) {
        return {
          succeeded: false,
          statusCode,
          durationMilliseconds,
          message: `MimicAI 已就绪，但未注册协议「${body.protocol}」`,
        }
      }
      return {
        succeeded: true,
        statusCode,
        durationMilliseconds,
        message: 'MimicAI 地址可访问，协议已就绪',
      }
    } catch (cause) {
      return {
        succeeded: false,
        statusCode: null,
        durationMilliseconds: Math.max(0, performance.now() - started),
        message: requestErrorMessage(cause),
      }
    }
  }

  async function testGateway(body: GatewayConnectionTestBody, apiKey: string): Promise<GatewayConnectionTestView['gateway']> {
    const adapter = getProtocolAdapter(body.protocol)
    if (adapter === null) {
      throw new UserError('UNSUPPORTED_PROTOCOL', { protocol: body.protocol }, `协议「${body.protocol}」尚未注册执行适配器`)
    }
    const payload = buildTaskRequest(body.protocol, {
      model: body.model,
      streaming: true,
      prompt: 'MimicAI connection check',
      sourceBody: null,
    })
    const semanticHeaders: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      'user-agent': 'mimicai-connection-test/0.1',
      ...buildProtocolHeaders(body.protocol, {
        apiKey,
        streaming: true,
      }),
    }
    const planId = randomUUID()
    const taskId = body.gatewayId?.trim()
      ? `gateway:${body.gatewayId.trim()}`
      : 'gateway:connection-test'
    const prepared = await planCoordinator.prepare({
      planId,
      taskId,
      protocol: body.protocol,
      specificationDigest: digestJson({
        kind: 'gatewayConnectionTest',
        gatewayId: body.gatewayId ?? null,
        protocol: body.protocol,
        model: body.model,
        path: payload.path,
        baseUrl: normalizeBaseUrl(body.baseUrl),
      }),
      seed: `gateway-connection-test:${planId}`,
      method: 'POST',
      path: payload.path,
      body: payload.body,
      requestDigest: requestDigest(payload.body),
      headers: semanticHeaders,
      source: 'emptyTask',
      datasetName: null,
      datasetRevisionId: null,
      timingPresetId: null,
      timing: {
        latencyMilliseconds: 0,
        generationSpeed: 10_000,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
      timeToLiveMilliseconds: 30_000,
    })
    if (!prepared.succeeded) {
      return {
        succeeded: false,
        statusCode: null,
        durationMilliseconds: 0,
        mimicaiDetected: false,
        message: `无法创建连接测试计划：${prepared.code}`,
      }
    }
    const controlled = applyMimicaiRequestControl({
      path: payload.path,
      body: payload.body,
      headers: semanticHeaders,
    }, {
      taskId,
      planId,
    })
    const url = `${normalizeBaseUrl(body.baseUrl)}${controlled.path}`
    const started = performance.now()
    try {
      const response = await freshConnectionRequest(url, {
        method: 'POST',
        headers: controlled.headers,
        body: JSON.stringify(controlled.body),
        signal: AbortSignal.timeout(10_000),
        dispatcher,
      })
      const text = await response.body.text()
      const statusCode = response.statusCode
      const ok = statusCode >= 200 && statusCode < 300
      const durationMilliseconds = Math.max(0, performance.now() - started)
      let mimicaiDetected = false
      if (ok) {
        try {
          const observation = parseProtocolResponse(body.protocol, {
            streaming: true,
            stream: parseSseText(text.trim()),
          })
          const status = planCoordinator.planStatus(planId)
          mimicaiDetected = observation.text.trim() === 'ok'
            && status !== null
            && status.claimedTime !== null
        } catch {
          mimicaiDetected = false
        }
      }

      if (!ok) {
        const detail = safeBodyExcerpt(text)
        return {
          succeeded: false,
          statusCode,
          durationMilliseconds,
          mimicaiDetected,
          message: detail === ''
            ? `目标网关返回 HTTP ${statusCode}`
            : `目标网关返回 HTTP ${statusCode}：${detail}`,
        }
      }
      if (!mimicaiDetected) {
        return {
          succeeded: false,
          statusCode,
          durationMilliseconds,
          mimicaiDetected: false,
          message: '目标网关已响应，但未检测到 MimicAI 回放特征，请确认网关上游地址',
        }
      }
      return {
        succeeded: true,
        statusCode,
        durationMilliseconds,
        mimicaiDetected: true,
        message: `网关已通过 ${adapter.descriptor.title} 接入 MimicAI`,
      }
    } catch (cause) {
      return {
        succeeded: false,
        statusCode: null,
        durationMilliseconds: Math.max(0, performance.now() - started),
        mimicaiDetected: false,
        message: requestErrorMessage(cause),
      }
    }
  }

  async function resolveTestApiKey(body: GatewayConnectionTestBody): Promise<string> {
    if (body.apiKey !== undefined) return body.apiKey?.trim() ?? ''
    if (body.gatewayId === undefined) return ''
    const gateway = await requireGateway(body.gatewayId)
    if (gateway.apiKeyCiphertext === null || gateway.apiKeyCiphertext === '') return ''
    try {
      return await secrets.open(gateway.apiKeyCiphertext)
    } catch {
      throw new UserError(
        'GATEWAY_SECRET_UNAVAILABLE',
        { gatewayId: gateway.id },
        '网关 API Key 无法解密，请重新配置后再测试',
      )
    }
  }

  async function testConnection(
    body: GatewayConnectionTestBody,
  ): Promise<GatewayConnectionTestView> {
    const apiKey = await resolveTestApiKey(body)
    const [mimicai, gateway] = await Promise.all([
      testMimicai(body),
      testGateway(body, apiKey),
    ])
    return {
      succeeded: mimicai.succeeded && gateway.succeeded,
      mimicai,
      gateway,
    }
  }

  async function testMimicaiAddress(
    body: GatewayMimicaiTestBody,
  ): Promise<GatewayProbeResult> {
    return testMimicai(body)
  }

  return {
    list,
    markUsed,
    requireGateway,
    requireEndpointById,
    create,
    update,
    remove,
    resolveEndpointConnection,
    testConnection,
    testMimicaiAddress,
    async dispose() {
      await dispatcher.close()
    },
  }
}

export const gatewayService = defineService({
  name: 'gateway',
  uses: [databaseStore, replayService] as const,
  create: (ctx) => createGatewayService(
    ctx.stores.database,
    {
      prepare: (input) => ctx.services.replay.prepare(input),
      planStatus: (planId) => ctx.services.replay.planStatus(planId),
    },
  ),
})
