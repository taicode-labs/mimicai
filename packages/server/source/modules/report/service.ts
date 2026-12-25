import { UserError } from '@errors'
import {
  loadExecutionObservationFacts,
  observationDetailsInclude,
  refreshExecutionAnalysis,
  refreshExecutionAnalysisFromFacts,
} from '@modules/observation'
import { TestExecutionEnvironmentSchema } from '@modules/runner/schema'
import {
  testSpecificationViewInclude,
  testSpecificationViewOf,
} from '@modules/specification'
import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import { createCsv } from './csv'
import { createMarkdown } from './markdown'
import { measurementOf } from './measurement'
import {
  loadTestAnalysisSnapshots,
  metricRowsByExecution,
  summarizeExecutionMetrics,
} from './projection'
import {
  availabilityBucketsOf,
  executionRequestPhaseOf,
  phaseCounts,
  queryRequestSummaries,
  requestView,
  sortRequestViews,
} from './requests'
import type {
  QueryTestExecutionBody,
  QueryTestExecutionRequestBody,
  TestExecutionBase,
  TestExecutionDetail,
  TestExecutionExportBody,
  TestExecutionListItem,
  TestExecutionRequestSummary,
  TestExecutionRequestView,
  TestExecutionSortKey,
} from './schema'
import type { TestExecutionSummaryMetrics } from './summary'

export type ReportService = ReturnType<typeof createReportService>

const PREVIEW_LIMIT = 500
const BASELINE_PREVIEW_LIMIT = 200

const executionViewInclude = {
  testSpecification: {
    include: testSpecificationViewInclude,
  },
} as const satisfies Prisma.TestExecutionInclude

type ExecutionViewSource = Prisma.TestExecutionGetPayload<{ include: typeof executionViewInclude }>
type ExecutionExportInput = TestExecutionExportBody & { readonly executionId: string }

const EXECUTION_STATUSES = ['Pending', 'Running', 'Success', 'Failed', 'Cancelled'] as const
const EXECUTION_TRIGGERS = ['manual', 'schedule'] as const

function executionOrderByOf(key: TestExecutionSortKey, order: 'ASC' | 'DESC'): Prisma.TestExecutionOrderByWithRelationInput {
  const direction = order.toLowerCase() as 'asc' | 'desc'
  if (key === 'requestCount') return { observations: { _count: direction } }
  return { [key]: direction } as Prisma.TestExecutionOrderByWithRelationInput
}

const EXECUTION_LIST_SELECT = {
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
  testSpecification: {
    select: {
      digest: true,
      executionConfiguration: true,
    },
  },
} as const satisfies Prisma.TestExecutionSelect

export function createReportService(db: Database) {
  function viewOf(execution: ExecutionViewSource, environment: ReturnType<typeof TestExecutionEnvironmentSchema.parse>, testSpecification: ReturnType<typeof testSpecificationViewOf>, summary: TestExecutionSummaryMetrics, counts: ReturnType<typeof phaseCounts>): TestExecutionBase {
    return {
      id: execution.id,
      taskId: execution.taskId,
      taskName: execution.taskName,
      trigger: execution.trigger,
      status: execution.status,
      startedTime: execution.startedTime?.toISOString() ?? null,
      finishedTime: execution.finishedTime?.toISOString() ?? null,
      environment,
      testSpecification,
      summary,
      errorMessage: execution.errorMessage,
      createdTime: execution.createdTime.toISOString(),
      ...counts,
    }
  }

  async function listExecutions(
    options: QueryTestExecutionBody,
  ): Promise<{ total: number; list: TestExecutionListItem[] }> {
    const keyword = options.filter.keyword?.trim()
    const where: Prisma.TestExecutionWhereInput = {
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
              ...(EXECUTION_STATUSES.some((value) => value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
                ? [{
                    status: {
                      in: EXECUTION_STATUSES.filter((value) => (
                        value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
                      )),
                    },
                  }]
                : []),
              ...(EXECUTION_TRIGGERS.some((value) => value.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
                ? [{
                    trigger: {
                      in: EXECUTION_TRIGGERS.filter((value) => (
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
    const orderBy = [
      ...requestedSorts.map(({ key, order }) => executionOrderByOf(key, order)),
      { id: tieBreakerOrder },
    ] as Prisma.TestExecutionOrderByWithRelationInput[]
    const [total, executions] = await Promise.all([
      db.testExecution.count({ where }),
      db.testExecution.findMany({
        where,
        orderBy,
        skip,
        take: options.paging.size,
        select: EXECUTION_LIST_SELECT,
      }),
    ])
    const snapshots = await loadTestAnalysisSnapshots(db, executions)

    const list = executions.map((execution): TestExecutionListItem => {
      const environment = TestExecutionEnvironmentSchema.parse(execution.environment)
      const snapshot = snapshots.get(execution.id)
      if (snapshot === undefined) {
        throw new Error(`Missing test analysis snapshot for execution ${execution.id}`)
      }
      return {
        id: execution.id,
        taskId: execution.taskId,
        taskName: execution.taskName,
        gatewayId: environment.gatewayId,
        gatewayName: environment.gatewayName,
        requestProtocol: environment.requestProtocol,
        trigger: execution.trigger,
        status: execution.status,
        startedTime: execution.startedTime?.toISOString() ?? null,
        finishedTime: execution.finishedTime?.toISOString() ?? null,
        createdTime: execution.createdTime.toISOString(),
        errorMessage: execution.errorMessage,
        requestCount: snapshot.requestCount,
        formalRequestCount: snapshot.formalRequestCount,
        probeRequestCount: snapshot.probeRequestCount,
        conclusion: snapshot.conclusion,
        turbo: snapshot.turbo,
      }
    })
    return { total, list }
  }

  async function requireExecution(executionId: string) {
    const execution = await db.testExecution.findUnique({
      where: { id: executionId },
      include: executionViewInclude,
    })
    if (execution === null) {
      throw new UserError('TEST_EXECUTION_NOT_FOUND', { executionId })
    }
    return execution
  }

  async function queryExecutionRequests(executionId: string, options: QueryTestExecutionRequestBody): Promise<{ total: number; list: TestExecutionRequestSummary[] }> {
    await requireExecution(executionId)
    const rows = await loadExecutionObservationFacts(db, executionId)
    const analysis = await refreshExecutionAnalysisFromFacts(db, executionId, rows)
    return queryRequestSummaries(rows, analysis.observations, options)
  }

  async function getExecutionRequest(observationId: string): Promise<TestExecutionRequestView> {
    const row = await db.observation.findUnique({
      where: { id: observationId },
      include: observationDetailsInclude,
    })
    if (row === null || row.executionId === null) {
      throw new UserError('TEST_EXECUTION_REQUEST_NOT_FOUND', { observationId })
    }
    const phase = executionRequestPhaseOf(row.phase)
    if (phase === null) {
      throw new UserError('TEST_EXECUTION_REQUEST_NOT_FOUND', { observationId })
    }
    const attribution = phase === 'formal'
      ? (await refreshExecutionAnalysis(db, row.executionId)).observations.get(row.id) ?? null
      : null
    return requestView(row, phase, attribution)
  }

  async function getExecution(executionId: string): Promise<TestExecutionDetail> {
    const execution = await requireExecution(executionId)
    const environment = TestExecutionEnvironmentSchema.parse(execution.environment)
    const testSpecification = testSpecificationViewOf(execution.testSpecification)
    const terminal = execution.status === 'Success'
      || execution.status === 'Failed'
      || execution.status === 'Cancelled'
    const persistedAnalysis = terminal
      ? (await loadTestAnalysisSnapshots(db, [execution])).get(execution.id) ?? null
      : null
    const facts = await loadExecutionObservationFacts(db, executionId)
    const analysis = await refreshExecutionAnalysisFromFacts(db, executionId, facts)
    const metrics = metricRowsByExecution(facts).get(executionId) ?? []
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
    const summary = persistedAnalysis?.summary
      ?? summarizeExecutionMetrics(testSpecification.executionConfiguration, metrics, analysis)
    return {
      ...viewOf(
        execution,
        environment,
        testSpecification,
        summary,
        counts,
      ),
      requests: previewRows,
      availabilityBuckets: availabilityBucketsOf(facts),
    }
  }

  async function exportExecution(body: ExecutionExportInput): Promise<{
    filename: string
    contentType: string
    content: string
  }> {
    const execution = await requireExecution(body.executionId)
    const environment = TestExecutionEnvironmentSchema.parse(execution.environment)
    const testSpecification = testSpecificationViewOf(execution.testSpecification)
    const facts = await loadExecutionObservationFacts(db, body.executionId)
    const analysis = await refreshExecutionAnalysisFromFacts(db, body.executionId, facts)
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
    const metrics = metricRowsByExecution([
      ...sources.probe,
      ...sources.formal,
    ]).get(body.executionId) ?? []
    const summary = summarizeExecutionMetrics(testSpecification.executionConfiguration, metrics, analysis)
    const view = viewOf(execution, environment, testSpecification, summary, phaseCounts(rows))
    const suffix = execution.id.slice(0, 8)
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
    listExecutions,
    getExecution,
    queryExecutionRequests,
    getExecutionRequest,
    exportExecution,
    async dispose() {},
  }
}

export const reportService = defineService({
  name: 'report',
  uses: [databaseStore] as const,
  create: (ctx) => createReportService(ctx.stores.database),
})
