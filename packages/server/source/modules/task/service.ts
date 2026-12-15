import { UserError } from '@errors'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import { resolveExecutionPath } from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { ProfileService } from '@modules/profile/service'
import { profileService } from '@modules/profile/service'
import type { Prisma } from '@prisma/generated/client'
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
  gatewayEndpoint: {
    select: {
      id: true,
      protocol: true,
      gateway: { select: { id: true, name: true } },
    },
  },
  datasetRevision: {
    select: {
      id: true,
      protocol: true,
      requestPath: true,
      dataset: { select: { name: true } },
    },
  },
  timingPreset: {
    select: { id: true, name: true },
  },
} as const

export type TaskRow = Prisma.TestTaskGetPayload<{ include: typeof taskInclude }>

interface TaskLastRun {
  status: 'Pending' | 'Running' | 'Success' | 'Failed' | 'Cancelled'
  startedTime: Date | null
}

type UpdateTaskInput = UpdateTestTaskBody & { readonly taskId: string }

function nextCronTime(expression: string, from = new Date()): Date {
  return CronExpressionParser.parse(expression, { currentDate: from }).next().toDate()
}

function validCron(expression: string): void {
  try {
    CronExpressionParser.parse(expression, { currentDate: new Date() })
  } catch {
    throw new UserError(
      'INVALID_CRON',
      { cron: expression },
      `Cron 表达式「${expression}」格式不正确`,
    )
  }
}

function taskView(task: TaskRow, lastRun: TaskLastRun | null): TestTaskView {
  const path = resolveExecutionPath(task.gatewayEndpoint.protocol, {
    model: task.model,
    streaming: task.streaming,
    recordedPath: task.datasetRevision?.requestPath ?? null,
  })
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    gatewayEndpointId: task.gatewayEndpointId,
    gatewayId: task.gatewayEndpoint.gateway.id,
    gatewayName: task.gatewayEndpoint.gateway.name,
    builtIn: task.builtIn,
    protocol: task.gatewayEndpoint.protocol,
    model: task.model,
    path,
    prompt: task.prompt,
    cassetteId: task.datasetRevisionId,
    cassetteName: task.datasetRevision?.dataset.name ?? null,
    timingProfileId: task.timingPresetId,
    timingProfileName: task.timingPreset?.name ?? null,
    streaming: task.streaming,
    concurrency: task.concurrency,
    turbo: task.turbo,
    requestsPerStage: task.requestsPerStage,
    warmupRequests: task.warmupRequests,
    timeoutMs: task.timeoutMs,
    expectedLatencyMs: task.expectedLatencyMs,
    expectedLatencyJitter: task.expectedLatencyJitter,
    expectedGenerationSpeed: task.expectedGenerationSpeed,
    expectedGenerationSpeedJitter: task.expectedGenerationSpeedJitter,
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

function computeNextRun(mode: 'manual' | 'once' | 'cron', cron: string | null, runAt: Date | null, enabled: boolean): Date | null {
  if (mode === 'manual') return null
  if (mode === 'cron') {
    if (cron === null || cron.trim() === '') {
      throw new UserError('INVALID_CRON', { cron: '' }, 'cron 模式必须提供 cron 表达式')
    }
    validCron(cron)
    return enabled ? nextCronTime(cron) : null
  }
  if (!enabled) return null
  return runAt ?? new Date()
}

export function createTaskService(db: Database, cassettes: CassetteService, profiles: ProfileService, gateways: GatewayService) {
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

  async function ensureNameAvailable(name: string, exceptId?: string): Promise<void> {
    const duplicate = await db.testTask.findFirst({
      where: {
        name,
        ...(exceptId === undefined ? {} : { id: { not: exceptId } }),
      },
      select: { id: true },
    })
    if (duplicate !== null) {
      throw new UserError('TEST_TASK_NAME_EXISTS', { name }, `任务名称「${name}」已存在`)
    }
  }

  async function resolveCassette(cassetteId: string | null | undefined) {
    if (cassetteId === null || cassetteId === undefined) return null
    return cassettes.getById(cassetteId)
  }

  async function resolveExpectations(body: Pick<CreateTestTaskBody, 'timingProfileId' | 'expectedLatencyMs' | 'expectedLatencyJitter' | 'expectedGenerationSpeed' | 'expectedGenerationSpeedJitter'>, existing?: TaskRow) {
    const timingProfileId = body.timingProfileId === undefined
      ? existing?.timingPresetId ?? null
      : body.timingProfileId
    const profile = timingProfileId === null ? null : await profiles.requireById(timingProfileId)
    const profileChanged = body.timingProfileId !== undefined
      && body.timingProfileId !== (existing?.timingPresetId ?? null)
    const profileDefaults = profileChanged ? profile : null

    return {
      timingProfileId,
      expectedLatencyMs: body.expectedLatencyMs
        ?? profileDefaults?.latencyMs
        ?? existing?.expectedLatencyMs
        ?? profile?.latencyMs
        ?? 800,
      expectedLatencyJitter: body.expectedLatencyJitter
        ?? profileDefaults?.latencyJitter
        ?? existing?.expectedLatencyJitter
        ?? profile?.latencyJitter
        ?? 0,
      expectedGenerationSpeed: body.expectedGenerationSpeed
        ?? profileDefaults?.generationSpeed
        ?? existing?.expectedGenerationSpeed
        ?? profile?.generationSpeed
        ?? 40,
      expectedGenerationSpeedJitter: body.expectedGenerationSpeedJitter
        ?? profileDefaults?.generationSpeedJitter
        ?? existing?.expectedGenerationSpeedJitter
        ?? profile?.generationSpeedJitter
        ?? 0,
    }
  }

  async function createTask(body: CreateTestTaskBody): Promise<TestTaskView> {
    await ensureNameAvailable(body.name)
    const endpoint = await gateways.requireEndpointById(body.gatewayEndpointId)
    const cassetteId = body.cassetteId ?? null
    const cassette = await resolveCassette(cassetteId)
    const protocol = endpoint.protocol
    if (cassette !== null && cassette.protocol !== protocol) {
      throw new UserError(
        'PROTOCOL_CASSETTE_MISMATCH',
        { protocol, cassetteProtocol: cassette.protocol },
        '网关协议入口与测试数据协议不一致',
      )
    }

    const responseMode = body.streaming ?? true
    resolveExecutionPath(protocol, {
      model: body.model,
      streaming: responseMode,
      recordedPath: cassette?.requestPath ?? null,
    })
    const expectations = await resolveExpectations(body)
    const mode = body.mode ?? 'manual'
    const cron = body.cron?.trim() || null
    const runAt = body.runAt === undefined ? null : new Date(body.runAt)
    const enabled = body.enabled ?? true
    const nextRunTime = computeNextRun(mode, cron, runAt, enabled)

    const task = await db.testTask.create({
      data: {
        name: body.name,
        description: body.description ?? null,
        gatewayEndpointId: endpoint.gatewayEndpointId,
        model: body.model,
        prompt: body.prompt ?? null,
        datasetRevisionId: cassetteId,
        timingPresetId: expectations.timingProfileId,
        streaming: responseMode,
        concurrency: body.concurrency ?? 1,
        turbo: body.turbo ?? false,
        requestsPerStage: body.requestsPerStage ?? 10,
        warmupRequests: body.warmupRequests ?? 0,
        timeoutMs: body.timeoutMs ?? 120_000,
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedLatencyJitter: expectations.expectedLatencyJitter,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        expectedGenerationSpeedJitter: expectations.expectedGenerationSpeedJitter,
        baselineRequests: body.baselineRequests ?? 3,
        mode,
        cron,
        enabled,
        nextRunTime,
      },
      include: taskInclude,
    })
    return taskView(task, null)
  }

  async function updateTask(body: UpdateTaskInput): Promise<TestTaskView> {
    const existing = await requireTask(body.taskId)
    if (existing.builtIn) {
      throw new UserError('BUILT_IN_TASK_READ_ONLY', { taskId: existing.id }, '内置自测任务不可修改')
    }
    if (body.name !== undefined) {
      await ensureNameAvailable(body.name, existing.id)
    }

    const endpoint = await gateways.requireEndpointById(
      body.gatewayEndpointId ?? existing.gatewayEndpointId,
    )
    const cassetteId = body.cassetteId === undefined ? existing.datasetRevisionId : body.cassetteId
    const cassette = await resolveCassette(cassetteId)
    const protocol = endpoint.protocol
    if (cassette !== null && cassette.protocol !== protocol) {
      throw new UserError(
        'PROTOCOL_CASSETTE_MISMATCH',
        { protocol, cassetteProtocol: cassette.protocol },
        '网关协议入口与测试数据协议不一致',
      )
    }

    const responseMode = body.streaming ?? existing.streaming
    const model = body.model ?? existing.model
    resolveExecutionPath(protocol, {
      model,
      streaming: responseMode,
      recordedPath: cassette?.requestPath ?? null,
    })

    const mode = body.mode ?? existing.mode
    const cron = body.cron === undefined ? existing.cron : body.cron.trim() || null
    const runAt = body.runAt === undefined
      ? existing.mode === 'once' ? existing.nextRunTime : null
      : new Date(body.runAt)
    const enabled = body.enabled ?? existing.enabled
    const schedulingChanged = body.mode !== undefined
      || body.cron !== undefined
      || body.runAt !== undefined
      || body.enabled !== undefined
    const nextRunTime = schedulingChanged
      ? computeNextRun(mode, cron, runAt, enabled)
      : existing.nextRunTime
    const expectations = await resolveExpectations(body, existing)

    const task = await db.testTask.update({
      where: { id: body.taskId },
      data: {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.description === undefined ? {} : { description: body.description ?? null }),
        gatewayEndpointId: endpoint.gatewayEndpointId,
        ...(body.model === undefined ? {} : { model }),
        ...(body.prompt === undefined ? {} : { prompt: body.prompt ?? null }),
        datasetRevisionId: cassetteId,
        timingPresetId: expectations.timingProfileId,
        streaming: responseMode,
        ...(body.concurrency === undefined ? {} : { concurrency: body.concurrency }),
        ...(body.turbo === undefined ? {} : { turbo: body.turbo }),
        ...(body.requestsPerStage === undefined ? {} : { requestsPerStage: body.requestsPerStage }),
        ...(body.warmupRequests === undefined ? {} : { warmupRequests: body.warmupRequests }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        expectedLatencyMs: expectations.expectedLatencyMs,
        expectedLatencyJitter: expectations.expectedLatencyJitter,
        expectedGenerationSpeed: expectations.expectedGenerationSpeed,
        expectedGenerationSpeedJitter: expectations.expectedGenerationSpeedJitter,
        ...(body.baselineRequests === undefined
          ? {}
          : { baselineRequests: body.baselineRequests }),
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
