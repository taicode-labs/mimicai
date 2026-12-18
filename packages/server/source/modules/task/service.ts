import { UserError } from '@errors'
import type { ExperimentSpecificationService } from '@modules/experiment'
import {
  experimentSpecificationService,
  experimentSpecificationViewInclude,
  experimentSpecificationViewOf,
} from '@modules/experiment'
import { AttributionConclusionSchema } from '@modules/measurement'
import {
  refreshRunListProjection,
  type RunListProjectionData,
} from '@modules/report/projection'
import { RunTurboOutcomeSchema } from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type { TaskScheduleInput } from './schedule-modes'
import {
  advanceTaskSchedule,
  resolveTaskSchedule,
  scheduledTaskModes,
} from './schedule-modes'
import type {
  CreateTestTaskBody,
  TaskLastRun,
  TestTaskView,
  UpdateTestTaskBody,
} from './schema'

export type TaskService = ReturnType<typeof createTaskService>

const taskInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const

export type TaskRow = Prisma.TestTaskGetPayload<{ include: typeof taskInclude }>

const taskListInclude = {
  ...taskInclude,
  runs: {
    orderBy: { createdTime: 'desc' },
    take: 1,
    include: { listProjection: true },
  },
} as const

type TaskListRow = Prisma.TestTaskGetPayload<{ include: typeof taskListInclude }>
type RunWithProjection = Prisma.ExperimentRunGetPayload<{
  include: { listProjection: true }
}>
type UpdateTaskInput = UpdateTestTaskBody & { readonly taskId: string }

function projectionDataOf(run: RunWithProjection): RunListProjectionData | null {
  if (run.listProjection === null) return null
  return {
    conclusion: AttributionConclusionSchema.parse(run.listProjection.conclusion),
    turbo: run.listProjection.turbo === null
      ? null
      : RunTurboOutcomeSchema.parse(run.listProjection.turbo),
    requestCount: run.listProjection.requestCount,
    formalRequestCount: run.listProjection.formalRequestCount,
    probeRequestCount: run.listProjection.probeRequestCount,
    warmupRequestCount: run.listProjection.warmupRequestCount,
  }
}

function lastRunView(run: RunWithProjection, projection: RunListProjectionData): TaskLastRun {
  return {
    runId: run.id,
    status: run.status,
    startedTime: run.startedTime?.toISOString() ?? null,
    finishedTime: run.finishedTime?.toISOString() ?? null,
    errorMessage: run.errorMessage,
    requestCount: projection.requestCount,
    formalRequestCount: projection.formalRequestCount,
    probeRequestCount: projection.probeRequestCount,
    warmupRequestCount: projection.warmupRequestCount,
    conclusion: projection.conclusion,
    turbo: projection.turbo,
  }
}

function taskView(task: TaskRow, lastRun: TaskLastRun | null): TestTaskView {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    builtIn: task.builtIn,
    mode: task.mode,
    cronExpression: task.cronExpression,
    runTime: task.runTime?.toISOString() ?? null,
    enabled: task.enabled,
    nextRunTime: task.nextRunTime?.toISOString() ?? null,
    lastRun,
    experimentSpecification: experimentSpecificationViewOf(task.experimentSpecification),
    createdTime: task.createdTime.toISOString(),
    updatedTime: task.updatedTime.toISOString(),
  }
}

function scheduleInputOf(task: TaskRow): TaskScheduleInput {
  return {
    mode: task.mode,
    cronExpression: task.cronExpression,
    runTime: task.runTime,
    enabled: task.enabled,
  }
}

export function createTaskService(db: Database, experiments: ExperimentSpecificationService) {
  async function lastRunOf(taskId: string): Promise<TaskLastRun | null> {
    const run = await db.experimentRun.findFirst({
      where: { taskId },
      orderBy: { createdTime: 'desc' },
      include: { listProjection: true },
    })
    if (run === null) return null
    const projection = projectionDataOf(run)
      ?? await refreshRunListProjection(db, run.id)
    return lastRunView(run, projection)
  }

  async function listTasks(): Promise<TestTaskView[]> {
    const tasks = await db.testTask.findMany({
      include: taskListInclude,
      orderBy: { createdTime: 'desc' },
    })
    const staleRuns = tasks.flatMap((task) => {
      const run = task.runs[0]
      return run !== undefined && (
        run.listProjection === null
        || run.status === 'Pending'
        || run.status === 'Running'
      )
        ? [run]
        : []
    })
    const refreshed = new Map<string, RunListProjectionData>()
    await Promise.all(staleRuns.map(async (run) => {
      refreshed.set(run.id, await refreshRunListProjection(db, run.id))
    }))
    return tasks.map((task: TaskListRow) => {
      const run = task.runs[0]
      if (run === undefined) return taskView(task, null)
      const projection = refreshed.get(run.id) ?? projectionDataOf(run)
      if (projection === null) {
        throw new Error(`Missing task run projection for ${run.id}`)
      }
      return taskView(task, lastRunView(run, projection))
    })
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

  async function createTask(body: CreateTestTaskBody): Promise<TestTaskView> {
    await ensureNameAvailable(body.name)
    const definition = await experiments.resolve(body.experimentSpecification)
    const schedule = resolveTaskSchedule({
      mode: body.mode ?? 'manual',
      cronExpression: body.cronExpression?.trim() || null,
      runTime: body.runTime === undefined ? null : new Date(body.runTime),
      enabled: body.enabled ?? true,
    })

    const task = await db.$transaction(async (tx) => {
      const specification = await experiments.ensure(definition, {}, tx)
      return tx.testTask.create({
        data: {
          name: body.name,
          description: body.description?.trim() || null,
          experimentSpecificationId: specification.id,
          mode: schedule.mode,
          cronExpression: schedule.cronExpression,
          runTime: schedule.runTime,
          enabled: schedule.enabled,
          nextRunTime: schedule.nextRunTime,
        },
        include: taskInclude,
      })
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

    const schedulingChanged = body.mode !== undefined
      || body.cronExpression !== undefined
      || body.runTime !== undefined
      || body.enabled !== undefined
    const schedule = schedulingChanged
      ? resolveTaskSchedule({
          mode: body.mode ?? existing.mode,
          cronExpression: body.cronExpression === undefined
            ? existing.cronExpression
            : body.cronExpression.trim() || null,
          runTime: body.runTime === undefined
            ? existing.runTime
            : new Date(body.runTime),
          enabled: body.enabled ?? existing.enabled,
        })
      : {
          ...scheduleInputOf(existing),
          nextRunTime: existing.nextRunTime,
        }

    const definition = body.experimentSpecification === undefined
      ? null
      : await experiments.resolve(
          body.experimentSpecification,
          experiments.definitionOf(existing.experimentSpecification),
        )

    const task = await db.$transaction(async (tx) => {
      const specification = definition === null
        ? existing.experimentSpecification
        : await experiments.ensure(
            definition,
            { lineageId: existing.experimentSpecification.lineageId },
            tx,
          )
      return tx.testTask.update({
        where: { id: body.taskId },
        data: {
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.description === undefined
            ? {}
            : { description: body.description.trim() || null }),
          experimentSpecificationId: specification.id,
          mode: schedule.mode,
          cronExpression: schedule.cronExpression,
          runTime: schedule.runTime,
          enabled: schedule.enabled,
          nextRunTime: schedule.nextRunTime,
        },
        include: taskInclude,
      })
    })
    return taskView(task, await lastRunOf(task.id))
  }

  async function removeTask(taskId: string): Promise<boolean> {
    const task = await requireTask(taskId)
    if (task.builtIn) {
      throw new UserError('BUILT_IN_TASK_READ_ONLY', { taskId: task.id }, '内置自测任务不可删除')
    }
    await db.$transaction(async (tx) => {
      await tx.testTask.delete({ where: { id: taskId } })
      await experiments.pruneLineage(task.experimentSpecification.lineageId, tx)
    })
    return true
  }

  async function busy(taskId: string): Promise<boolean> {
    const running = await db.experimentRun.findFirst({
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
        mode: { in: [...scheduledTaskModes()] },
        nextRunTime: { not: null, lte: now },
      },
      orderBy: { nextRunTime: 'asc' },
      take: 20,
    })
  }

  async function advanceScheduledTask(task: TaskRow): Promise<void> {
    const schedule = advanceTaskSchedule(scheduleInputOf(task))
    await db.testTask.update({
      where: { id: task.id },
      data: {
        nextRunTime: schedule.nextRunTime,
        ...(schedule.enabled === task.enabled ? {} : { enabled: schedule.enabled }),
      },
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
    async dispose() {},
  }
}

export const taskService = defineService({
  name: 'task',
  uses: [databaseStore, experimentSpecificationService] as const,
  create: (ctx) => createTaskService(
    ctx.stores.database,
    ctx.services.experimentSpecification,
  ),
})
