import { UserError } from '@errors'
import {
  loadTestAnalysisSnapshots,
  type TestAnalysisSnapshotPayload,
} from '@modules/report/projection'
import type { TestSpecificationService } from '@modules/specification'
import {
  testSpecificationService,
  testSpecificationViewInclude,
  testSpecificationViewOf,
} from '@modules/specification'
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
  TaskLastExecution,
  TestTaskView,
  UpdateTestTaskBody,
} from './schema'

export type TaskService = ReturnType<typeof createTaskService>

const taskInclude = {
  testSpecification: {
    include: testSpecificationViewInclude,
  },
} as const

export type TaskRow = Prisma.TestTaskGetPayload<{ include: typeof taskInclude }>

const taskListInclude = {
  ...taskInclude,
  executions: {
    orderBy: { createdTime: 'desc' },
    take: 1,
    select: {
      id: true,
      status: true,
      startedTime: true,
      finishedTime: true,
      errorMessage: true,
      testSpecification: {
        select: {
          digest: true,
          executionConfiguration: true,
        },
      },
    },
  },
} as const satisfies Prisma.TestTaskInclude

type TaskListRow = Prisma.TestTaskGetPayload<{ include: typeof taskListInclude }>
type LatestExecution = TaskListRow['executions'][number]
type UpdateTaskInput = UpdateTestTaskBody & { readonly taskId: string }

function lastExecutionView(execution: LatestExecution, snapshot: TestAnalysisSnapshotPayload): TaskLastExecution {
  return {
    executionId: execution.id,
    status: execution.status,
    startedTime: execution.startedTime?.toISOString() ?? null,
    finishedTime: execution.finishedTime?.toISOString() ?? null,
    errorMessage: execution.errorMessage,
    requestCount: snapshot.requestCount,
    formalRequestCount: snapshot.formalRequestCount,
    probeRequestCount: snapshot.probeRequestCount,
    conclusion: snapshot.conclusion,
    turbo: snapshot.turbo,
  }
}

function taskView(task: TaskRow, lastExecution: TaskLastExecution | null): TestTaskView {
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
    lastExecution,
    testSpecification: testSpecificationViewOf(task.testSpecification),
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

export function createTaskService(db: Database, specifications: TestSpecificationService) {
  async function lastExecutionOf(taskId: string): Promise<TaskLastExecution | null> {
    const execution = await db.testExecution.findFirst({
      where: { taskId },
      orderBy: { createdTime: 'desc' },
      select: {
        id: true,
        status: true,
        startedTime: true,
        finishedTime: true,
        errorMessage: true,
        testSpecification: {
          select: {
            digest: true,
            executionConfiguration: true,
          },
        },
      },
    })
    if (execution === null) return null
    const snapshots = await loadTestAnalysisSnapshots(db, [execution])
    const snapshot = snapshots.get(execution.id)
    if (snapshot === undefined) {
      throw new Error(`Missing test analysis snapshot for execution ${execution.id}`)
    }
    return lastExecutionView(execution, snapshot)
  }

  async function listTasks(): Promise<TestTaskView[]> {
    const tasks = await db.testTask.findMany({
      include: taskListInclude,
      orderBy: { createdTime: 'desc' },
    })
    const snapshots = await loadTestAnalysisSnapshots(
      db,
      tasks.flatMap((task) => {
        const execution = task.executions[0]
        return execution === undefined ? [] : [execution]
      }),
    )
    return tasks.map((task: TaskListRow) => {
      const execution = task.executions[0]
      if (execution === undefined) return taskView(task, null)
      const snapshot = snapshots.get(execution.id)
      if (snapshot === undefined) {
        throw new Error(`Missing test analysis snapshot for execution ${execution.id}`)
      }
      return taskView(task, lastExecutionView(execution, snapshot))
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
    const definition = await specifications.resolve(body.testSpecification)
    const schedule = resolveTaskSchedule({
      mode: body.mode ?? 'manual',
      cronExpression: body.cronExpression?.trim() || null,
      runTime: body.runTime === undefined ? null : new Date(body.runTime),
      enabled: body.enabled ?? true,
    })

    const task = await db.$transaction(async (tx) => {
      const specification = await specifications.ensure(definition, {}, tx)
      return tx.testTask.create({
        data: {
          name: body.name,
          description: body.description?.trim() || null,
          testSpecificationId: specification.id,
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

    const definition = body.testSpecification === undefined
      ? null
      : await specifications.resolve(
          body.testSpecification,
          specifications.definitionOf(existing.testSpecification),
        )

    const task = await db.$transaction(async (tx) => {
      const specification = definition === null
        ? existing.testSpecification
        : await specifications.ensure(
            definition,
            { lineageId: existing.testSpecification.lineageId },
            tx,
          )
      return tx.testTask.update({
        where: { id: body.taskId },
        data: {
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.description === undefined
            ? {}
            : { description: body.description.trim() || null }),
          testSpecificationId: specification.id,
          mode: schedule.mode,
          cronExpression: schedule.cronExpression,
          runTime: schedule.runTime,
          enabled: schedule.enabled,
          nextRunTime: schedule.nextRunTime,
        },
        include: taskInclude,
      })
    })
    return taskView(task, await lastExecutionOf(task.id))
  }

  async function removeTask(taskId: string): Promise<boolean> {
    const task = await requireTask(taskId)
    if (task.builtIn) {
      throw new UserError('BUILT_IN_TASK_READ_ONLY', { taskId: task.id }, '内置自测任务不可删除')
    }
    await db.$transaction(async (tx) => {
      await tx.testTask.delete({ where: { id: taskId } })
      await specifications.pruneLineage(task.testSpecification.lineageId, tx)
    })
    return true
  }

  async function busy(taskId: string): Promise<boolean> {
    const running = await db.testExecution.findFirst({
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
  uses: [databaseStore, testSpecificationService] as const,
  create: (ctx) => createTaskService(
    ctx.stores.database,
    ctx.services.testSpecification,
  ),
})
