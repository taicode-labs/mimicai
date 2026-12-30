import {
  DEFAULT_ATTRIBUTION_POLICY,
  parseGatewayAvailabilityOutcome,
} from '@modules/measurement'
import {
  observationGatewayAvailabilitySql,
  observationGenerationDurationSql,
  observationLatencySql,
} from '@modules/observation'
import { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { monitorSampleCtes } from './sample-query'
import {
  type MonitorSampleAttributionStatus,
  type MonitorSampleSortKey,
  MonitorSampleSummarySchema,
  type QueryMonitorSampleBody,
} from './schema'

interface MonitorSampleQueryScope {
  readonly monitorId: string
  readonly windowStart: Date
  readonly windowEnd: Date
}

const CANDIDATE_SORT_KEYS = new Set<MonitorSampleSortKey>([
  'startedTime',
  'sequence',
  'succeeded',
  'latencyMilliseconds',
])
const OBSERVATION_SORT_KEYS = new Set<MonitorSampleSortKey>([
  'startedTime',
  'sequence',
  'succeeded',
])

interface MonitorSampleRow {
  readonly id: string
  readonly monitorId: string
  readonly phase: 'monitor' | 'probe'
  readonly stage: string
  readonly trigger: string
  readonly sequence: number
  readonly sampleSequence: number | null
  readonly scheduledTime: Date | string
  readonly startedTime: Date | string
  readonly finishedTime: Date | string
  readonly method: string
  readonly path: string
  readonly requestProtocol: string
  readonly responseSource: string | null
  readonly expectedResponseProtocol: string | null
  readonly responseProtocol: string | null
  readonly model: string
  readonly streaming: boolean
  readonly comparisonGroupId: string | null
  readonly probeEndpoint: string | null
  readonly probePurpose: string | null
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly succeeded: boolean
  readonly gatewayAvailability: string
  readonly latencyMilliseconds: number | null
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly errorCode: string | null
  readonly attributionStatus: MonitorSampleAttributionStatus
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
  readonly totalCount?: number
}

function sampleRowsCte(scope: MonitorSampleQueryScope, probeObservationIdsSql?: Prisma.Sql): Prisma.Sql {
  const probeSource = probeObservationIdsSql === undefined
    ? Prisma.sql`FROM "Observation" observation`
    : Prisma.sql`
        FROM (${probeObservationIdsSql}) probe_candidate
        JOIN "Observation" observation
          ON observation.id = probe_candidate.id
      `
  return Prisma.sql`
    sample_rows AS (
      SELECT
        sample.id,
        sample."monitorId",
        'monitor'::text AS phase,
        sample.stage,
        observation.trigger::text AS trigger,
        observation.sequence,
        observation.sequence AS "sampleSequence",
        COALESCE(observation."scheduledTime", sample."startedTime") AS "scheduledTime",
        sample."startedTime",
        sample."finishedTime",
        sample.method,
        sample.path,
        sample.protocol AS "requestProtocol",
        sample."responseSource",
        sample."expectedResponseProtocol",
        sample."responseProtocol",
        sample.model,
        sample.streaming,
        sample."comparisonGroupId",
        NULL::text AS "probeEndpoint",
        NULL::text AS "probePurpose",
        sample."requestBytes",
        sample."responseBytes",
        observation."statusCode",
        sample.succeeded,
        sample."gatewayAvailability",
        sample."latencyMilliseconds",
        sample."totalDurationMilliseconds",
        sample."inputUnits",
        sample."outputUnits",
        sample."generationSpeed",
        sample."throughputSpeed",
        sample."errorCode",
        CASE
          WHEN NOT sample.succeeded THEN 'unavailable'
          WHEN sample."sampleValidity" = 'Valid' THEN 'valid'
          WHEN sample."sampleValidity" = 'Degraded' THEN 'degraded'
          ELSE 'invalid'
        END AS "attributionStatus",
        sample."mimicaiServiceLatencyMilliseconds",
        sample."gatewayEmptyLatencyMilliseconds",
        sample."gatewayPayloadLatencyMilliseconds",
        sample."gatewayLatencyMilliseconds",
        sample."gatewayDurationMilliseconds",
        sample."generationSpeedLoss",
        sample."throughputSpeedLoss"
      FROM monitor_samples sample
      JOIN "Observation" observation
        ON observation.id = sample.id

      UNION ALL

      SELECT
        observation.id,
        observation."monitorId",
        'probe'::text AS phase,
        observation.stage,
        observation.trigger::text AS trigger,
        observation.sequence,
        paired_monitor.sequence AS "sampleSequence",
        COALESCE(observation."scheduledTime", observation."startedTime") AS "scheduledTime",
        observation."startedTime",
        observation."finishedTime",
        observation.method,
        observation.path,
        observation.protocol AS "requestProtocol",
        plan.source AS "responseSource",
        plan."expectedResponseProtocol",
        plan."responseProtocol",
        observation.model,
        observation.streaming,
        observation."comparisonGroupId",
        CASE observation."probeEndpoint"
          WHEN 'TargetGateway' THEN 'gateway'
          WHEN 'MimicaiService' THEN 'mimicai'
          ELSE NULL
        END AS "probeEndpoint",
        LOWER(comparison_group.purpose::text) AS "probePurpose",
        observation."requestBytes",
        observation."responseBytes",
        observation."statusCode",
        observation.succeeded,
        ${observationGatewayAvailabilitySql()} AS "gatewayAvailability",
        ${observationLatencySql()} AS "latencyMilliseconds",
        COALESCE(timing."totalDurationMilliseconds", 0) AS "totalDurationMilliseconds",
        usage."inputUnits",
        usage."outputUnits",
        CASE
          WHEN observation.succeeded
            AND ${observationGenerationDurationSql()} > 0
            AND usage."outputUnits" > 0
            THEN usage."outputUnits"
              / (${observationGenerationDurationSql()} / 1000.0)
          ELSE NULL
        END AS "generationSpeed",
        CASE
          WHEN observation.succeeded
            AND timing."totalDurationMilliseconds" > 0
            AND usage."inputUnits" IS NOT NULL
            AND usage."outputUnits" IS NOT NULL
            AND usage."inputUnits" + usage."outputUnits" > 0
            THEN (usage."inputUnits" + usage."outputUnits")
              / (timing."totalDurationMilliseconds" / 1000.0)
          ELSE NULL
        END AS "throughputSpeed",
        observation."errorCode",
        'not_applicable'::text AS "attributionStatus",
        NULL::double precision AS "mimicaiServiceLatencyMilliseconds",
        NULL::double precision AS "gatewayEmptyLatencyMilliseconds",
        NULL::double precision AS "gatewayPayloadLatencyMilliseconds",
        NULL::double precision AS "gatewayLatencyMilliseconds",
        NULL::double precision AS "gatewayDurationMilliseconds",
        NULL::double precision AS "generationSpeedLoss",
        NULL::double precision AS "throughputSpeedLoss"
      ${probeSource}
      LEFT JOIN "ObservationPlan" plan
        ON plan."observationId" = observation.id
      LEFT JOIN "ObservationTiming" timing
        ON timing."observationId" = observation.id
      LEFT JOIN "ObservationUsage" usage
        ON usage."observationId" = observation.id
      LEFT JOIN "ComparisonGroup" comparison_group
        ON comparison_group.id = observation."comparisonGroupId"
      LEFT JOIN LATERAL (
        SELECT paired.sequence
        FROM "Observation" paired
        WHERE observation.phase = 'Probe'
          AND paired."comparisonGroupId" = observation."comparisonGroupId"
          AND paired."monitorId" = observation."monitorId"
          AND paired.phase = 'Monitor'
        ORDER BY paired.sequence
        LIMIT 1
      ) paired_monitor ON true
      WHERE observation."monitorId" = ${scope.monitorId}
        AND observation.phase = 'Probe'
        AND observation."startedTime" >= ${scope.windowStart}
        AND observation."startedTime" <= ${scope.windowEnd}
    )`
}

/**
 * Builds the lightweight row set used to filter, count, sort and paginate
 * monitor observations before any loss attribution is computed.
 *
 * Loss attribution is deliberately absent here: it is only needed for the
 * current page (and only for formal monitor observations).
 */
function candidateRowsCte(scope: MonitorSampleQueryScope): Prisma.Sql {
  return Prisma.sql`
    candidate_rows AS MATERIALIZED (
      SELECT
        observation.id,
        observation."monitorId",
        CASE observation.phase
          WHEN 'Monitor' THEN 'monitor'
          ELSE 'probe'
        END AS phase,
        observation.stage,
        observation.trigger::text AS trigger,
        observation.sequence,
        CASE
          WHEN observation.phase = 'Monitor' THEN observation.sequence
          ELSE paired_monitor.sequence
        END AS "sampleSequence",
        COALESCE(observation."scheduledTime", observation."startedTime") AS "scheduledTime",
        observation."startedTime",
        observation."finishedTime",
        observation.method,
        observation.path,
        observation.protocol AS "requestProtocol",
        plan.source AS "responseSource",
        plan."expectedResponseProtocol",
        plan."responseProtocol",
        observation.model,
        observation.streaming,
        observation."comparisonGroupId",
        CASE
          WHEN observation.phase <> 'Probe' THEN NULL
          WHEN observation."probeEndpoint" = 'TargetGateway' THEN 'gateway'
          WHEN observation."probeEndpoint" = 'MimicaiService' THEN 'mimicai'
          ELSE NULL
        END AS "probeEndpoint",
        CASE
          WHEN observation.phase = 'Probe'
            THEN LOWER(comparison_group.purpose::text)
          ELSE NULL
        END AS "probePurpose",
        observation."requestBytes",
        observation."responseBytes",
        observation."statusCode",
        observation.succeeded,
        ${observationGatewayAvailabilitySql()} AS "gatewayAvailability",
        CASE
          WHEN observation.phase = 'Monitor' AND NOT observation.succeeded THEN NULL
          ELSE ${observationLatencySql()}
        END AS "latencyMilliseconds",
        COALESCE(timing."totalDurationMilliseconds", 0) AS "totalDurationMilliseconds",
        usage."inputUnits",
        usage."outputUnits",
        observation."errorCode"
      FROM "Observation" observation
      LEFT JOIN "ObservationPlan" plan
        ON plan."observationId" = observation.id
      LEFT JOIN "ObservationTiming" timing
        ON timing."observationId" = observation.id
      LEFT JOIN "ObservationUsage" usage
        ON usage."observationId" = observation.id
      LEFT JOIN "ComparisonGroup" comparison_group
        ON comparison_group.id = observation."comparisonGroupId"
      LEFT JOIN LATERAL (
        SELECT paired.sequence
        FROM "Observation" paired
        WHERE paired."comparisonGroupId" = observation."comparisonGroupId"
          AND paired."monitorId" = observation."monitorId"
          AND paired.phase = 'Monitor'
        ORDER BY paired.sequence
        LIMIT 1
      ) paired_monitor ON true
      WHERE observation."monitorId" = ${scope.monitorId}
        AND observation.phase IN ('Monitor', 'Probe')
        AND observation."startedTime" >= ${scope.windowStart}
        AND observation."startedTime" <= ${scope.windowEnd}
    )
  `
}

function observationWhereSql(scope: MonitorSampleQueryScope, options: QueryMonitorSampleBody): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`observation."monitorId" = ${scope.monitorId}`,
    Prisma.sql`observation."startedTime" >= ${scope.windowStart}`,
    Prisma.sql`observation."startedTime" <= ${scope.windowEnd}`,
  ]
  if (options.filter.phases === undefined) {
    conditions.push(Prisma.sql`observation.phase IN ('Monitor', 'Probe')`)
  } else {
    conditions.push(Prisma.sql`
      observation.phase IN (${Prisma.join(options.filter.phases.map((phase) => (
        Prisma.sql`${phase === 'monitor' ? 'Monitor' : 'Probe'}`
      )))})
    `)
  }
  if (options.filter.result !== undefined) {
    conditions.push(Prisma.sql`observation.succeeded = ${options.filter.result === 'succeeded'}`)
  }
  return Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
}

function observationSortExpression(key: 'startedTime' | 'sequence' | 'succeeded'): Prisma.Sql {
  switch (key) {
    case 'startedTime':
      return Prisma.sql`candidate."startedTime"`
    case 'sequence':
      return Prisma.sql`candidate.sequence`
    case 'succeeded':
      return Prisma.sql`CASE WHEN candidate.succeeded THEN 1 ELSE 0 END`
    default:
      throw new Error(`Unsupported observation candidate sort key: ${key satisfies never}`)
  }
}

function nullsOrder(key: MonitorSampleSortKey): Prisma.Sql {
  return key === 'startedTime' || key === 'sequence' || key === 'succeeded'
    ? Prisma.empty
    : Prisma.sql`NULLS LAST`
}

function filterSql(options: QueryMonitorSampleBody): Prisma.Sql {
  const conditions: Prisma.Sql[] = []
  const filter = options.filter
  if (filter.keyword !== undefined) {
    const keyword = `%${filter.keyword.toLocaleLowerCase()}%`
    conditions.push(Prisma.sql`
      LOWER(CONCAT_WS(
        ' ',
        f.id,
        f.method,
        f.path,
        f.model,
        f."requestProtocol",
        f."responseSource",
        f."expectedResponseProtocol",
        f."responseProtocol",
        f.stage,
        f.phase,
        f."probeEndpoint",
        f."probePurpose",
        f."gatewayAvailability",
        f."errorCode",
        COALESCE(f."statusCode"::text, ''),
        CASE WHEN f.succeeded THEN '成功 succeeded success' ELSE '失败 failed failure' END,
        CASE f.phase
          WHEN 'monitor' THEN '实时监控采样 正式 monitor'
          ELSE '空任务探测 probe'
        END,
        CASE f."probePurpose"
          WHEN 'startup' THEN '启动预检 startup'
          WHEN 'measurement' THEN '批前测量 measurement'
          ELSE ''
        END,
        CASE f."probeEndpoint"
          WHEN 'gateway' THEN '经目标网关空任务 gateway'
          WHEN 'mimicai' THEN 'MimicAI 自测探测 mimicai'
          ELSE ''
        END,
        '#' || (COALESCE(f."sampleSequence", f.sequence) + 1)::text,
        '请求 ' || (COALESCE(f."sampleSequence", f.sequence) + 1)::text
      )) LIKE ${keyword}
    `)
  }
  if (filter.phases !== undefined) {
    conditions.push(Prisma.sql`
      f.phase IN (${Prisma.join(filter.phases.map((phase) => Prisma.sql`${phase}`))})
    `)
  }
  if (filter.probeEndpoint !== undefined) {
    conditions.push(Prisma.sql`f."probeEndpoint" = ${filter.probeEndpoint}`)
  }
  if (filter.probePurpose !== undefined) {
    conditions.push(Prisma.sql`f."probePurpose" = ${filter.probePurpose}`)
  }
  if (filter.result !== undefined) {
    conditions.push(Prisma.sql`f.succeeded = ${filter.result === 'succeeded'}`)
  }
  if (filter.attribution !== undefined) {
    conditions.push(Prisma.sql`f."attributionStatus" = ${filter.attribution}`)
  }
  return conditions.length === 0
    ? Prisma.empty
    : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
}

function sortExpression(key: MonitorSampleSortKey): Prisma.Sql {
  switch (key) {
    case 'startedTime':
      return Prisma.sql`f."startedTime"`
    case 'sequence':
      return Prisma.sql`f.sequence`
    case 'succeeded':
      return Prisma.sql`CASE WHEN f.succeeded THEN 1 ELSE 0 END`
    case 'latencyMilliseconds':
      return Prisma.sql`f."latencyMilliseconds"`
    case 'latencyOrProbeDurationMilliseconds':
      return Prisma.sql`
        CASE
          WHEN f.phase = 'probe'
            THEN COALESCE(f."totalDurationMilliseconds", f."latencyMilliseconds")
          ELSE f."gatewayLatencyMilliseconds"
        END
      `
    case 'mimicaiServiceLatencyMilliseconds':
      return Prisma.sql`f."mimicaiServiceLatencyMilliseconds"`
    case 'gatewayEmptyLatencyMilliseconds':
      return Prisma.sql`f."gatewayEmptyLatencyMilliseconds"`
    case 'gatewayPayloadLatencyMilliseconds':
      return Prisma.sql`f."gatewayPayloadLatencyMilliseconds"`
    case 'gatewayLatencyMilliseconds':
      return Prisma.sql`f."gatewayLatencyMilliseconds"`
    case 'gatewayDurationMilliseconds':
      return Prisma.sql`f."gatewayDurationMilliseconds"`
    case 'speedLoss':
      return Prisma.sql`COALESCE(f."generationSpeedLoss", f."throughputSpeedLoss")`
    case 'generationSpeedLoss':
      return Prisma.sql`f."generationSpeedLoss"`
    case 'throughputSpeedLoss':
      return Prisma.sql`f."throughputSpeedLoss"`
  }
  throw new Error(`Unsupported monitor sample sort key: ${key satisfies never}`)
}

function sampleOf(row: MonitorSampleRow) {
  const responseSource = row.responseSource === 'generated'
    || row.responseSource === 'sample'
    || row.responseSource === 'emptyTask'
    ? row.responseSource
    : null
  const probeEndpoint = row.probeEndpoint === 'gateway' || row.probeEndpoint === 'mimicai'
    ? row.probeEndpoint
    : null
  const probePurpose = row.probePurpose === 'startup' || row.probePurpose === 'measurement'
    ? row.probePurpose
    : null
  return MonitorSampleSummarySchema.parse({
    ...row,
    scheduledTime: new Date(row.scheduledTime).toISOString(),
    startedTime: new Date(row.startedTime).toISOString(),
    finishedTime: new Date(row.finishedTime).toISOString(),
    responseSource,
    probeEndpoint,
    probePurpose,
    gatewayAvailability: parseGatewayAvailabilityOutcome(row.gatewayAvailability),
  })
}

export async function queryMonitorSamples(db: Database, monitorId: string, windowStart: Date, windowEnd: Date, options: QueryMonitorSampleBody): Promise<{ total: number; list: ReturnType<typeof sampleOf>[] }> {
  const sort = options.sort?.[0] ?? { key: 'startedTime' as const, order: 'DESC' as const }
  const direction = sort.order === 'ASC' ? Prisma.sql`ASC` : Prisma.sql`DESC`
  const scope = { monitorId, windowStart, windowEnd }
  const skip = (options.paging.index - 1) * options.paging.size
  const canUseObservationPage = OBSERVATION_SORT_KEYS.has(sort.key)
    && options.filter.keyword === undefined
    && options.filter.probeEndpoint === undefined
    && options.filter.probePurpose === undefined
    && options.filter.attribution === undefined

  if (canUseObservationPage) {
    const where = observationWhereSql(scope, options)
    const sortOfObservation = sort.key === 'startedTime'
      ? Prisma.sql`observation."startedTime"`
      : sort.key === 'sequence'
        ? Prisma.sql`observation.sequence`
        : Prisma.sql`CASE WHEN observation.succeeded THEN 1 ELSE 0 END`
    const rows = await db.$queryRaw<MonitorSampleRow[]>(Prisma.sql`
      WITH
        total_count AS MATERIALIZED (
          SELECT COUNT(*)::int AS total_count
          FROM "Observation" observation
          ${where}
        ),
        page_candidates AS MATERIALIZED (
          SELECT
            observation.id,
            CASE observation.phase
              WHEN 'Monitor' THEN 'monitor'
              ELSE 'probe'
            END AS phase,
            observation.sequence,
            observation."startedTime",
            observation.succeeded
          FROM "Observation" observation
          ${where}
          ORDER BY ${sortOfObservation} ${direction} ${nullsOrder(sort.key)},
            observation."startedTime" DESC,
            observation.sequence DESC,
            observation.id DESC
          LIMIT ${options.paging.size}
          OFFSET ${skip}
        ),
        ${monitorSampleCtes({
          ...scope,
          methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
          formalObservationIdsSql: Prisma.sql`
            SELECT id
            FROM page_candidates
            WHERE phase = 'monitor'
          `,
        })},
        ${sampleRowsCte(
          scope,
          Prisma.sql`
            SELECT id
            FROM page_candidates
            WHERE phase = 'probe'
          `,
        )}
      SELECT
        f.*,
        total_count.total_count AS "totalCount"
      FROM total_count
      JOIN page_candidates candidate
        ON true
      JOIN sample_rows f
        ON f.id = candidate.id
      ORDER BY ${observationSortExpression(sort.key as 'startedTime' | 'sequence' | 'succeeded')} ${direction} ${nullsOrder(sort.key)},
        candidate."startedTime" DESC,
        candidate.sequence DESC,
        candidate.id DESC
    `)
    if (rows.length > 0) {
      return {
        total: rows[0]?.totalCount ?? 0,
        list: rows.map(sampleOf),
      }
    }
    if (options.paging.index <= 1) return { total: 0, list: [] }
    const [{ total }] = await db.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS total
      FROM "Observation" observation
      ${where}
    `)
    return { total: total ?? 0, list: [] }
  }

  const canUseCandidatePage = options.filter.attribution === undefined
    && CANDIDATE_SORT_KEYS.has(sort.key)

  if (canUseCandidatePage) {
    const filteredCte = Prisma.sql`
      ${candidateRowsCte(scope)},
      filtered_candidates AS MATERIALIZED (
        SELECT f.*
        FROM candidate_rows f
        ${filterSql(options)}
      )
    `
    const rows = await db.$queryRaw<MonitorSampleRow[]>(Prisma.sql`
      WITH
        ${candidateRowsCte(scope)},
        filtered_candidates AS MATERIALIZED (
          SELECT
            f.*,
            COUNT(*) OVER()::int AS total_count,
            ROW_NUMBER() OVER (
              ORDER BY ${sortExpression(sort.key)} ${direction} ${nullsOrder(sort.key)},
                f."startedTime" DESC,
                f.sequence DESC,
                f.id DESC
            )::int AS page_order
          FROM candidate_rows f
          ${filterSql(options)}
        ),
        page_candidates AS MATERIALIZED (
          SELECT *
          FROM filtered_candidates
          ORDER BY page_order
          LIMIT ${options.paging.size}
          OFFSET ${skip}
        ),
        ${monitorSampleCtes({
          ...scope,
          methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
          formalObservationIdsSql: Prisma.sql`
            SELECT id
            FROM page_candidates
            WHERE phase = 'monitor'
          `,
        })},
        ${sampleRowsCte(
          scope,
          Prisma.sql`
            SELECT id
            FROM page_candidates
            WHERE phase = 'probe'
          `,
        )}
      SELECT
        f.*,
        candidate.total_count AS "totalCount"
      FROM page_candidates candidate
      JOIN sample_rows f
        ON f.id = candidate.id
      ORDER BY candidate.page_order
    `)
    if (rows.length > 0) {
      return {
        total: rows[0]?.totalCount ?? 0,
        list: rows.map(sampleOf),
      }
    }
    if (options.paging.index <= 1) return { total: 0, list: [] }
    const [{ total }] = await db.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      WITH
        ${filteredCte}
      SELECT COUNT(*)::int AS total
      FROM filtered_candidates
    `)
    return { total: total ?? 0, list: [] }
  }

  const ctes = Prisma.sql`
    ${monitorSampleCtes({
      monitorId,
      windowStart,
      windowEnd,
      methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
    })},
    ${sampleRowsCte(scope)},
    filtered AS (
      SELECT * FROM sample_rows f
      ${filterSql(options)}
    )
  `
  const rows = await db.$queryRaw<MonitorSampleRow[]>(Prisma.sql`
    WITH ${ctes}
    SELECT
      f.*,
      COUNT(*) OVER()::int AS "totalCount"
    FROM filtered f
    ORDER BY ${sortExpression(sort.key)} ${direction} ${nullsOrder(sort.key)},
      f."startedTime" DESC,
      f.sequence DESC,
      f.id DESC
    LIMIT ${options.paging.size}
    OFFSET ${skip}
  `)
  if (rows.length > 0) {
    return {
      total: rows[0]?.totalCount ?? 0,
      list: rows.map(sampleOf),
    }
  }
  if (options.paging.index <= 1) return { total: 0, list: [] }
  const [{ total }] = await db.$queryRaw<Array<{ total: number }>>(Prisma.sql`
    WITH ${ctes}
    SELECT COUNT(*)::int AS total
    FROM filtered
  `)
  return { total: total ?? 0, list: [] }
}

export async function queryMonitorSamplesForExport(db: Database, monitorId: string, windowStart: Date, windowEnd: Date): Promise<ReturnType<typeof sampleOf>[]> {
  const scope = { monitorId, windowStart, windowEnd }
  const rows = await db.$queryRaw<MonitorSampleRow[]>(Prisma.sql`
    WITH
      ${monitorSampleCtes({
        ...scope,
        methodologyVersion: DEFAULT_ATTRIBUTION_POLICY.version,
      })},
      ${sampleRowsCte(scope)}
    SELECT f.*
    FROM sample_rows f
    ORDER BY f."startedTime" DESC, f.sequence DESC, f.id DESC
  `)
  return rows.map(sampleOf)
}
