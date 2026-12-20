import { UserError } from '@errors'
import {
  experimentSpecificationViewInclude,
  experimentSpecificationViewOf,
} from '@modules/experiment'
import { AttributionConclusionSchema } from '@modules/measurement'
import {
  loadRunObservationFacts,
  observationDetailsInclude,
  refreshRunAnalysis,
  refreshRunAnalysisFromFacts,
} from '@modules/observation'
import {
  RunEnvironmentSchema,
  RunTurboOutcomeSchema,
} from '@modules/runner/schema'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import { createCsv } from './csv'
import { createMarkdown } from './markdown'
import { measurementOf } from './measurement'
import {
  metricRowsByRun,
  refreshRunListProjection,
  type RunListProjectionData,
  summarizeRunMetrics,
} from './projection'
import {
  availabilityBucketsOf,
  phaseCounts,
  queryRequestSummaries,
  requestView,
  runRequestPhaseOf,
  sortRequestViews,
} from './requests'
import type {
  QueryTestRunBody,
  QueryTestRunRequestBody,
  RunExportBody,
  TestRunBase,
  TestRunDetail,
  TestRunListItem,
  TestRunRequestSummary,
  TestRunRequestView,
  TestRunSortKey,
} from './schema'
import type { RunSummaryMetrics } from './summary'

export type ReportService = ReturnType<typeof createReportService>

const PREVIEW_LIMIT = 500
const BASELINE_PREVIEW_LIMIT = 200

const runViewInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const satisfies Prisma.ExperimentRunInclude

type RunViewSource = Prisma.ExperimentRunGetPayload<{ include: typeof runViewInclude }>
type RunExportInput = RunExportBody & { readonly runId: string }

const RUN_STATUSES = ['Pending', 'Running', 'Success', 'Failed', 'Cancelled'] as const
const RUN_TRIGGERS = ['manual', 'schedule'] as const

function runOrderByOf(key: TestRunSortKey, order: 'ASC' | 'DESC'): Prisma.ExperimentRunOrderByWithRelationInput {
  const direction = order.toLowerCase() as 'asc' | 'desc'
  if (key === 'requestCount') throw new Error('requestCount must be ordered through RunListProjection')
  return { [key]: direction } as Prisma.ExperimentRunOrderByWithRelationInput
}

function runProjectionOrderByOf(key: TestRunSortKey, order: 'ASC' | 'DESC'): Prisma.RunListProjectionOrderByWithRelationInput {
  const direction = order.toLowerCase() as 'asc' | 'desc'
  if (key === 'requestCount') return { requestCount: direction }
  return { run: { [key]: direction } } as Prisma.RunListProjectionOrderByWithRelationInput
}

const RUN_LIST_SELECT = {
  id: true,
  taskId: true,
  taskName: true,
  trigger: true,
  status: true,
  startedTime: true,
  finishedTime: true,
  environment: true,
  errorMessage: true,
  createdTime: true,
  listProjection: true,
} as const satisfies Prisma.ExperimentRunSelect

export function createReportService(db: Database) {
  function viewOf(run: RunViewSource, environment: ReturnType<typeof RunEnvironmentSchema.parse>, experimentSpecification: ReturnType<typeof experimentSpecificationViewOf>, summary: RunSummaryMetrics, counts: ReturnType<typeof phaseCounts>): TestRunBase {
    return {
      id: run.id,
      taskId: run.taskId,
      taskName: run.taskName,
      trigger: run.trigger,
      status: run.status,
      startedTime: run.startedTime?.toISOString() ?? null,
      finishedTime: run.finishedTime?.toISOString() ?? null,
      environment,
      experimentSpecification,
      summary,
      errorMessage: run.errorMessage,
      createdTime: run.createdTime.toISOString(),
      ...counts,
    }
  }

  async function listRuns(
    options: QueryTestRunBody,
  ): Promise<{ total: number; list: TestRunListItem[] }> {
    const keyword = options.filter.keyword?.trim()
    const where: Prisma.ExperimentRunWhereInput = {
      ...(options.filter.taskId === undefined ? {} : { taskId: options.filter.taskId }),
      ...(options.filter.gatewayId === undefined
        ? {}
        : {
            environment: {
              path: ['gatewayId'],
              equals: options.filter.gatewayId,
            },
          }),
      ...(options.filter.status === undefined ? {} : { status: options.filter.status }),
      ...(keyword === undefined
        ? {}
        : {
            OR: [
              { id: { contains: keyword, mode: 'insensitive' } },
              { taskName: { contains: keyword, mode: 'insensitive' } },
              {
                environment: {
                  path: ['gatewayName'],
                  string_contains: keyword,
                  mode: 'insensitive',
                },
              },
              {
                environment: {
                  path: ['requestProtocol'],
                  string_contains: keyword,
                  mode: 'insensitive',
                },
              },
              ...(RUN_STATUSES.some((value) => value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
                ? [{
                    status: {
                      in: RUN_STATUSES.filter((value) => (
                        value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
                      )),
                    },
                  }]
                : []),
              ...(RUN_TRIGGERS.some((value) => value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
                ? [{
                    trigger: {
                      in: RUN_TRIGGERS.filter((value) => (
                        value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
                      )),
                    },
                  }]
                : []),
            ],
          }),
    }
    const requestedSorts = options.sort ?? [{ key: 'createdTime' as const, order: 'DESC' as const }]
    const tieBreakerOrder = (requestedSorts.at(-1)?.order ?? 'DESC').toLowerCase() as 'asc' | 'desc'
    const skip = (options.paging.index - 1) * options.paging.size
    const preRefreshedIds = new Set<string>()
    let total: number
    let runs: Array<Prisma.ExperimentRunGetPayload<{ select: typeof RUN_LIST_SELECT }>>

    if (requestedSorts.some(({ key }) => key === 'requestCount')) {
      const staleRuns = await db.experimentRun.findMany({
        select: { id: true },
        where: {
          AND: [
            where,
            {
              OR: [
                { listProjection: { is: null } },
                { status: { in: ['Pending', 'Running'] } },
              ],
            },
          ],
        },
      })
      await Promise.all(staleRuns.map(async ({ id }) => {
        preRefreshedIds.add(id)
        await refreshRunListProjection(db, id)
      }))
      const projectionOrderBy = [
        ...requestedSorts.map(({ key, order }) => runProjectionOrderByOf(key, order)),
        { run: { id: tieBreakerOrder } },
      ] as Prisma.RunListProjectionOrderByWithRelationInput[]
      const [count, projections] = await Promise.all([
        db.experimentRun.count({ where }),
        db.runListProjection.findMany({
          where: { run: where },
          orderBy: projectionOrderBy,
          skip,
          take: options.paging.size,
          include: {
            run: { select: RUN_LIST_SELECT },
          },
        }),
      ])
      total = count
      runs = projections.map((projection) => ({
        ...projection.run,
        listProjection: projection,
      }))
    } else {
      const orderBy = [
        ...requestedSorts.map(({ key, order }) => runOrderByOf(key, order)),
        { id: tieBreakerOrder },
      ] as Prisma.ExperimentRunOrderByWithRelationInput[]
      const [count, rows] = await Promise.all([
        db.experimentRun.count({ where }),
        db.experimentRun.findMany({
          where,
          orderBy,
          skip,
          take: options.paging.size,
          select: RUN_LIST_SELECT,
        }),
      ])
      total = count
      runs = rows
    }

    const refreshIds = runs
      .filter((run) => (
        !preRefreshedIds.has(run.id)
        && (
          run.listProjection === null
          || run.status === 'Pending'
          || run.status === 'Running'
        )
      ))
      .map((run) => run.id)
    const refreshed = new Map<string, RunListProjectionData>()
    await Promise.all(refreshIds.map(async (runId) => {
      refreshed.set(runId, await refreshRunListProjection(db, runId))
    }))

    const list = runs.map((run): TestRunListItem => {
      const environment = RunEnvironmentSchema.parse(run.environment)
      const projection = refreshed.get(run.id) ?? (
        run.listProjection === null
          ? null
          : {
              conclusion: AttributionConclusionSchema.parse(run.listProjection.conclusion),
              turbo: run.listProjection.turbo === null
                ? null
                : RunTurboOutcomeSchema.parse(run.listProjection.turbo),
              requestCount: run.listProjection.requestCount,
              formalRequestCount: run.listProjection.formalRequestCount,
              probeRequestCount: run.listProjection.probeRequestCount,
            }
      )
      if (projection === null) {
        throw new Error(`Missing list projection for run ${run.id}`)
      }
      return {
        id: run.id,
        taskId: run.taskId,
        taskName: run.taskName,
        gatewayId: environment.gatewayId,
        gatewayName: environment.gatewayName,
        requestProtocol: environment.requestProtocol,
        trigger: run.trigger,
        status: run.status,
        startedTime: run.startedTime?.toISOString() ?? null,
        finishedTime: run.finishedTime?.toISOString() ?? null,
        createdTime: run.createdTime.toISOString(),
        errorMessage: run.errorMessage,
        requestCount: projection.requestCount,
        formalRequestCount: projection.formalRequestCount,
        probeRequestCount: projection.probeRequestCount,
        conclusion: projection.conclusion,
        turbo: projection.turbo,
      }
    })
    return { total, list }
  }

  async function requireRun(runId: string) {
    const run = await db.experimentRun.findUnique({
      where: { id: runId },
      include: runViewInclude,
    })
    if (run === null) throw new UserError('TEST_RUN_NOT_FOUND', { runId })
    return run
  }

  async function queryRunRequests(runId: string, options: QueryTestRunRequestBody): Promise<{ total: number; list: TestRunRequestSummary[] }> {
    await requireRun(runId)
    const rows = await loadRunObservationFacts(db, runId)
    const analysis = await refreshRunAnalysisFromFacts(db, runId, rows)
    return queryRequestSummaries(rows, analysis.observations, options)
  }

  async function getRunRequest(observationId: string): Promise<TestRunRequestView> {
    const row = await db.observation.findUnique({
      where: { id: observationId },
      include: observationDetailsInclude,
    })
    if (row === null || row.runId === null) {
      throw new UserError('TEST_RUN_REQUEST_NOT_FOUND', { observationId })
    }
    const phase = runRequestPhaseOf(row.phase)
    if (phase === null) {
      throw new UserError('TEST_RUN_REQUEST_NOT_FOUND', { observationId })
    }
    const attribution = phase === 'formal'
      ? (await refreshRunAnalysis(db, row.runId)).observations.get(row.id) ?? null
      : null
    return requestView(row, phase, attribution)
  }

  async function getRun(runId: string): Promise<TestRunDetail> {
    const run = await requireRun(runId)
    const environment = RunEnvironmentSchema.parse(run.environment)
    const experimentSpecification = experimentSpecificationViewOf(run.experimentSpecification)
    const facts = await loadRunObservationFacts(db, runId)
    const analysis = await refreshRunAnalysisFromFacts(db, runId, facts)
    const metrics = metricRowsByRun(facts).get(runId) ?? []
    const probe = facts
      .filter((row) => row.phase === 'Probe')
      .sort((left, right) => left.sequence - right.sequence)
      .slice(0, BASELINE_PREVIEW_LIMIT)
    const formal = facts
      .filter((row) => row.phase === 'Formal')
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, PREVIEW_LIMIT)
    const counts = {
      requestCount: facts.length,
      formalRequestCount: facts.filter((row) => row.phase === 'Formal').length,
      probeRequestCount: facts.filter((row) => row.phase === 'Probe').length,
    }
    const previewRows = sortRequestViews([
      ...probe.map((row) => requestView(row, 'probe', null)),
      ...formal.map((row) => requestView(
        row,
        'formal',
        analysis.observations.get(row.id) ?? null,
      )),
    ])
    return {
      ...viewOf(
        run,
        environment,
        experimentSpecification,
        summarizeRunMetrics(experimentSpecification.executionConfiguration, metrics, analysis),
        counts,
      ),
      requests: previewRows,
      availabilityBuckets: availabilityBucketsOf(facts),
    }
  }

  async function exportRun(body: RunExportInput): Promise<{
    filename: string
    contentType: string
    content: string
  }> {
    const run = await requireRun(body.runId)
    const environment = RunEnvironmentSchema.parse(run.environment)
    const experimentSpecification = experimentSpecificationViewOf(run.experimentSpecification)
    const facts = await loadRunObservationFacts(db, body.runId)
    const analysis = await refreshRunAnalysisFromFacts(db, body.runId, facts)
    const sources = {
      probe: facts.filter((row) => row.phase === 'Probe'),
      formal: facts.filter((row) => row.phase === 'Formal'),
    }
    const rows = [
      ...sortRequestViews(
        sources.probe.map((row) => requestView(row, 'probe', null)),
      ),
      ...sortRequestViews(
        sources.formal.map((row) => requestView(
          row,
          'formal',
          analysis.observations.get(row.id) ?? null,
        )),
      ),
    ]
    const metrics = metricRowsByRun([
      ...sources.probe,
      ...sources.formal,
    ]).get(body.runId) ?? []
    const summary = summarizeRunMetrics(experimentSpecification.executionConfiguration, metrics, analysis)
    const view = viewOf(run, environment, experimentSpecification, summary, phaseCounts(rows))
    const suffix = run.id.slice(0, 8)
    if (body.format === 'csv') {
      const healthByUnit = new Map(
        analysis.units.map((unit) => [unit.key, unit.instrumentHealth]),
      )
      return {
        filename: `mimicai-report-${suffix}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: createCsv(
          rows,
          measurementOf(environment.requestProtocol).usageUnit,
          healthByUnit,
        ),
      }
    }
    return {
      filename: `mimicai-report-${suffix}.md`,
      contentType: 'text/markdown; charset=utf-8',
      content: createMarkdown(view, summary),
    }
  }

  return {
    listRuns,
    getRun,
    queryRunRequests,
    getRunRequest,
    exportRun,
    async dispose() {},
  }
}

export const reportService = defineService({
  name: 'report',
  uses: [databaseStore] as const,
  create: (ctx) => createReportService(ctx.stores.database),
})
