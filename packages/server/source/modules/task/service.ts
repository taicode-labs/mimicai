import { UserError } from '@errors'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import type { Prisma } from '@prisma/generated/client'
import {
  DEFAULT_PROTOCOL_ID,
  getProtocolAdapter,
  inferProtocolFromPath,
  normalizeProtocolPath,
} from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'
import { CronExpressionParser } from 'cron-parser'

import type {
  CreateTestTaskBody,
  TestTaskView,
  UpdateTestTaskBody,
} from './schema'

export type TaskService = ReturnType<typeof createTaskService>
const taskInclude = {
  gateway: { select: { name: true } },
} as const
export type TaskRow = Prisma.TestTaskGetPayload<{ include: typeof taskInclude }>

function nextCronTime(expression: string, from = new Date()): Date {
  return CronExpressionParser.parse(expression, { currentDate: from }).next().toDate()
}

function validCron(expression: string): void {
  CronExpressionParser.parse(expression, { currentDate: new Date() })
}

function jsonRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function taskView(
  task: TaskRow,
  lastRun: { status: string; startedTime: Date | null } | null,
): TestTaskView {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    gatewayId: task.gatewayId,
    gatewayName: task.gateway.name,
    builtIn: task.builtIn,
    protocol: task.protocol,
    protocolConfig: jsonRecord(task.protocolConfig),
    model: task.model,
    path: task.path,
    prompt: task.prompt,
    cassetteName: task.cassetteName,
    profileName: task.profileName,
    streaming: task.streaming,
    concurrency: task.concurrency,
    totalRequests: task.totalRequests,
    warmupRequests: task.warmupRequests,
    timeoutMs: task.timeoutMs,
    expectedLatencyMs: task.expectedLatencyMs,
    expectedGenerationSpeed: task.expectedGenerationSpeed,
    baselineRequests: task.baselineRequests,
    mode: task.mode,
    cron: task.cron,
    enabled: task.enabled,
    nextRunTime: task.nextRunTime?.toISOString() ?? null,
    lastRunTime: task.lastRunTime?.toISOString() ?? null,
    lastRunStatus: lastRun?.status ?? null,
    createdTime: task.createdTime.toISOString(),
    updatedTime: task.updatedTime.toISOString(),
  }
}

function computeNextRun(
  mode: string,
  cron: string | null,
  runAt: Date | null,
  enabled: boolean,
): Date | null {
  if (!enabled) return null
  if (mode === 'manual') return null
  if (mode === 'once') return runAt ?? new Date()
  if (cron === null || cron.trim() === '') {
    throw new UserError('INVALID_CRON', { cron: '' }, 'cron 模式必须提供 cron 表达式')
  }
  validCron(cron)
  return nextCronTime(cron)
}

export function createTaskService(
  db: Database,
  cassettes: CassetteService,
  profiles: ProfileService,
  gateways: GatewayService,
) {
  async function lastRunOf(taskId: string) {
    return db.testRun.findFirst({
      where: { taskId },
      orderBy: { createdTime: 'desc' },
      select: { status: true, startedTime: true },
    })
  }

  async function listTasks(): Promise<TestTaskView[]> {
    const tasks = await db.testTask.findMany({
      include: taskInclude,
      orderBy: { createdTime: 'desc' },
    })
    return Promise.all(tasks.map(async (task) => taskView(task, await lastRunOf(task.id))))
  }

  async function findTask(taskId: string): Promise<TaskRow | null> {
    return db.testTask.findUnique({ where: { id: taskId }, include: taskInclude })
  }

  async function requireTask(taskId: string): Promise<TaskRow> {
    const task = await findTask(taskId)
    if (task === null) throw new UserError('TEST_TASK_NOT_FOUND', { taskId })
    return task
  }

  async function resolveCassette(name: string | undefined) {
    if (name === undefined || name.trim() === '') return null
    return cassettes.get(name.trim())
  }

  async function resolveExpectations(
    body: Pick<CreateTestTaskBody, 'profileName' | 'expectedLatencyMs' | 'expectedGenerationSpeed'>,
    existing?: TaskRow,
  ) {
    let expectedLatencyMs = body.expectedLatencyMs ?? existing?.expectedLatencyMs
    let expectedGenerationSpeed = body.expectedGenerationSpeed ?? existing?.expectedGenerationSpeed
    if (body.profileName !== undefined && body.profileName !== '') {
      const profile = await profiles.find(body.profileName)
      if (profile === null) throw new UserError('TIMING_PROFILE_NOT_FOUND', { name: body.profileName })
      expectedLatencyMs = body.expectedLatencyMs ?? profile.latencyMs
      expectedGenerationSpeed = body.expectedGenerationSpeed ?? profile.generationSpeed
    }
    return {
      expectedLatencyMs: expectedLatencyMs ?? 800,
      expectedGenerationSpeed: expectedGenerationSpeed ?? 40,
    }
  }

  function resolveProtocol(input: {
    bodyProtocol?: string
    cassetteProtocol?: string
    path: string
    fallback?: string
  }): string {
    const protocol = input.bodyProtocol
      ?? input.cassetteProtocol
      ?? inferProtocolFromPath(input.path)?.id
      ?? input.fallback
      ?? DEFAULT_PROTOCOL_ID
    if (getProtocolAdapter(protocol) === null) {
      throw new UserError('UNSUPPORTED_PROTOCOL', { protocol }, `协议「${protocol}」尚未注册执行适配器`)
    }
    if (input.bodyProtocol !== undefined && input.cassetteProtocol !== undefined
      && input.bodyProtocol !== input.cassetteProtocol) {
      throw new UserError(
        'PROTOCOL_CASSETTE_MISMATCH',
        { protocol: input.bodyProtocol, cassetteProtocol: input.cassetteProtocol },
        '任务协议与测试数据协议不一致',
      )
    }
    return protocol
  }

  function resolvePath(protocol: string, candidate: string | undefined, streaming: boolean): string {
    const adapter = getProtocolAdapter(protocol)
    const path = candidate?.trim()
      || adapter?.descriptor.requestPaths[0]
      || '/v1/chat/completions'
    return normalizeProtocolPath(path, protocol, streaming)
  }

  async function createTask(body: CreateTestTaskBody): Promise<TestTaskView> {
    const cassetteName = body.cassetteName?.trim() || null
    const cassette = await resolveCassette(cassetteName ?? undefined)
    const responseMode = body.streaming ?? true
    const protocol = resolveProtocol({
      bodyProtocol: body.protocol,
      cassetteProtocol: cassette?.protocol,
      path: body.path ?? cassette?.requestPath ?? '',
    })
    const path = resolvePath(protocol, body.path ?? cassette?.requestPath ?? undefined, responseMode)
    const expectations = await resolveExpectations(body)
    const mode = body.mode ?? 'manual'
    const cron = body.cron?.trim() || null
    const runAt = body.runAt === undefined ? null : new Date(body.runAt)
    const enabled = body.enabled ?? true
    const nextRunTime = computeNextRun(mode, cron, runAt, enabled)
    const gateway = await gateways.requireGateway(body.gatewayId)
    await gateways.requireEndpoint(gateway.id, protocol)

    const task = await db.testTask.create({
      data: {
        name: body.name,
        description: body.description ?? null,
        gatewayId: gateway.id,
        protocol,
        protocolConfig: (body.protocolConfig ?? {}) as Prisma.InputJsonValue,
        model: body.model,
        path,
        prompt: body.prompt ?? null,
        cassetteName,
        profileName: body.profileName?.trim() || null,
        streaming: responseMode,
        concurrency: body.concurrency ?? 1,
        totalRequests: body.totalRequests ?? 10,
        warmupRequests: body.warmupRequests ?? 0,
        timeoutMs: body.timeoutMs ?? 120_000,
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        baselineRequests: body.baselineRequests ?? 5,
        mode,
        cron,
        enabled,
        nextRunTime,
      },
      include: taskInclude,
    })
    return taskView(task, null)
  }

  async function updateTask(body: UpdateTestTaskBody): Promise<TestTaskView> {
    const existing = await requireTask(body.taskId)
    if (existing.builtIn) {
      throw new UserError('BUILT_IN_TASK_READ_ONLY', { taskId: existing.id }, '内置自测任务不可修改')
    }
    const cassetteName = body.cassetteName === undefined
      ? existing.cassetteName
      : body.cassetteName.trim() || null
    const cassette = await resolveCassette(cassetteName ?? undefined)
    const responseMode = body.streaming ?? existing.streaming
    const protocol = resolveProtocol({
      bodyProtocol: body.protocol,
      cassetteProtocol: cassette?.protocol,
      path: body.path ?? cassette?.requestPath ?? existing.path,
      fallback: existing.protocol,
    })
    const protocolChanged = protocol !== existing.protocol
    const fallbackPath = protocolChanged
      ? getProtocolAdapter(protocol)?.descriptor.requestPaths[0]
      : existing.path
    const candidatePath = body.path
      ?? (body.cassetteName !== undefined && cassette !== null ? cassette.requestPath ?? fallbackPath : fallbackPath)
      ?? existing.path
    const path = resolvePath(protocol, candidatePath, responseMode)
    const mode = body.mode ?? existing.mode
    const cron = body.cron === undefined ? existing.cron : body.cron.trim() || null
    const runAt = body.runAt === undefined ? null : new Date(body.runAt)
    const enabled = body.enabled ?? existing.enabled
    const expectations = await resolveExpectations({
      profileName: body.profileName ?? existing.profileName ?? undefined,
      expectedLatencyMs: body.expectedLatencyMs,
      expectedGenerationSpeed: body.expectedGenerationSpeed,
    }, existing)
    const nextRunTime = computeNextRun(mode, cron, runAt, enabled)
    const gatewayId = body.gatewayId ?? existing.gatewayId
    await gateways.requireEndpoint(gatewayId, protocol)

    const task = await db.testTask.update({
      where: { id: body.taskId },
      data: {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.description === undefined ? {} : { description: body.description ?? null }),
        ...(body.gatewayId === undefined ? {} : { gatewayId: body.gatewayId }),
        protocol,
        ...(body.protocolConfig === undefined ? {} : { protocolConfig: body.protocolConfig as Prisma.InputJsonValue }),
        ...(body.model === undefined ? {} : { model: body.model }),
        path,
        ...(body.prompt === undefined ? {} : { prompt: body.prompt ?? null }),
        ...(body.cassetteName === undefined ? {} : { cassetteName }),
        ...(body.profileName === undefined ? {} : { profileName: body.profileName?.trim() || null }),
        streaming: responseMode,
        ...(body.concurrency === undefined ? {} : { concurrency: body.concurrency }),
        ...(body.totalRequests === undefined ? {} : { totalRequests: body.totalRequests }),
        ...(body.warmupRequests === undefined ? {} : { warmupRequests: body.warmupRequests }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        ...(body.baselineRequests === undefined ? {} : { baselineRequests: body.baselineRequests }),
        mode,
        cron,
        enabled,
        nextRunTime,
      },
      include: taskInclude,
    })
    return taskView(task, await lastRunOf(task.id))
  }

  async function removeTask(taskId: string): Promise<boolean> {
    const task = await requireTask(taskId)
    if (task.builtIn) {
      throw new UserError('BUILT_IN_TASK_READ_ONLY', { taskId: task.id }, '内置自测任务不可删除')
    }
    await db.testTask.delete({ where: { id: taskId } })
    return true
  }

  async function busy(taskId: string): Promise<boolean> {
    const running = await db.testRun.findFirst({
      where: { taskId, status: { in: ['Pending', 'Running'] } },
      select: { id: true },
    })
    return running !== null
  }

  async function listDueTasks(now = new Date()): Promise<TaskRow[]> {
    return db.testTask.findMany({
      include: taskInclude,
      where: {
        enabled: true,
        mode: { in: ['once', 'cron'] },
        nextRunTime: { not: null, lte: now },
      },
      orderBy: { nextRunTime: 'asc' },
      take: 20,
    })
  }

  async function advanceScheduledTask(taskId: string, nextRunTime: Date | null): Promise<void> {
    await db.testTask.update({
      where: { id: taskId },
      data: {
        nextRunTime,
        ...(nextRunTime === null ? { enabled: false } : {}),
      },
    })
  }

  async function markRunTime(taskId: string, startedTime: Date): Promise<void> {
    await db.testTask.update({
      where: { id: taskId },
      data: { lastRunTime: startedTime },
    })
  }

  return {
    listTasks,
    findTask,
    requireTask,
    createTask,
    updateTask,
    removeTask,
    busy,
    listDueTasks,
    advanceScheduledTask,
    markRunTime,
    nextRunTime: nextCronTime,
    async dispose() {},
  }
}

export const taskService = defineService({
  name: 'task',
  uses: [databaseStore, cassetteService, profileService, gatewayService] as const,
  create: (ctx) => createTaskService(
    ctx.stores.database,
    ctx.services.cassette,
    ctx.services.profile,
    ctx.services.gateway,
  ),
})
