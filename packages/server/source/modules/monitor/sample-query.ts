import {
  observationGatewayAvailabilitySql,
  observationGenerationDurationSql,
  observationLatencySql,
  observationPlanTotalDurationSql,
} from '@modules/observation'
import { Prisma } from '@prisma/generated/client'

export interface MonitorSampleQueryScope {
  readonly monitorId: string
  readonly windowStart: Date
  readonly windowEnd: Date
  readonly methodologyVersion: string
  readonly formalObservationIdsSql?: Prisma.Sql
}

const GATEWAY_PROBE_MISSING_MESSAGE = '对照批次缺少经目标网关空任务探测'
const MIMICAI_PROBE_MISSING_MESSAGE = '对照批次缺少MimicAI 自测探测'
const GATEWAY_PROBE_FAILED_MESSAGE = '经目标网关空任务探测失败，该批正式请求不参与损耗测算'
const MIMICAI_PROBE_FAILED_MESSAGE = 'MimicAI 自测探测失败，该批正式请求不参与损耗测算'
const PROBE_CONTEXT_MISMATCH_MESSAGE = '空任务探测与正式请求的测试上下文不一致'
const PROBE_DURATION_INVALID_MESSAGE = '空任务探测总耗时不是有效的非负数'
const PLAN_ASSOCIATION_INVALID_MESSAGE = '请求未关联到不可变模拟基准，无法计算损耗'
const PLAN_REQUEST_PROTOCOL_MISMATCH_MESSAGE = '不可变模拟计划的请求协议与请求观测不一致'
const RESPONSE_PROTOCOL_MISMATCH_MESSAGE = '指定响应样本的协议与实际响应协议不一致'

/**
 * Builds monitor-scoped sample rows directly from raw observations.
 *
 * Each formal observation is paired with its two probes by comparisonGroupId in
 * PostgreSQL. The result is safe to aggregate by bucket without loading a
 * window-sized ID or relation graph into Node.
 */
export function monitorSampleCtes(scope: MonitorSampleQueryScope): Prisma.Sql {
  const {
    monitorId,
    windowStart,
    windowEnd,
    methodologyVersion,
    formalObservationIdsSql,
  } = scope
  const formalCandidateJoin = formalObservationIdsSql === undefined
    ? Prisma.empty
    : Prisma.sql`
        JOIN (${formalObservationIdsSql}) formal_candidate
          ON formal_candidate.id = observation.id
      `

  return Prisma.sql`
    formal_base AS (
      SELECT
        observation.id,
        observation."monitorId" AS monitor_id,
        observation."comparisonGroupId" AS comparison_group_id,
        'unit:' || observation."contextDigest" AS unit_key,
        observation.path,
        observation.model,
        observation.stage,
        observation.method,
        observation.protocol,
        observation.streaming,
        observation.concurrency,
        observation."requestDigest" AS request_digest,
        observation."connectionMode" AS connection_mode,
        observation."trigger" AS trigger,
        observation."errorCode" AS error_code,
        observation.succeeded,
        ${observationGatewayAvailabilitySql()} AS gateway_availability,
        observation."requestBytes" AS request_bytes,
        observation."responseBytes" AS response_bytes,
        observation."startedTime" AS started_time,
        observation."finishedTime" AS finished_time,
        ${observationLatencySql()} AS latency_milliseconds,
        ${observationGenerationDurationSql()} AS generation_duration_milliseconds,
        timing."totalDurationMilliseconds" AS total_duration_milliseconds,
        usage."inputUnits" AS input_units,
        usage."outputUnits" AS output_units,
        plan.id AS plan_id,
        plan.source AS plan_source,
        plan."requestProtocol" AS plan_request_protocol,
        plan."expectedResponseProtocol" AS plan_expected_response_protocol,
        plan."responseProtocol" AS plan_response_protocol,
        plan.streaming AS plan_streaming,
        plan."associationValid" AS plan_association_valid,
        plan."latencyMilliseconds" AS plan_latency_milliseconds,
        plan."generationSpeed" AS plan_generation_speed,
        ${observationPlanTotalDurationSql()} AS plan_total_duration_milliseconds,
        plan."inputUnits" AS plan_input_units,
        plan."outputUnits" AS plan_output_units,
        gateway_probe.id AS gateway_probe_id,
        gateway_probe.succeeded AS gateway_probe_succeeded,
        gateway_probe."monitorId" AS gateway_probe_monitor_id,
        gateway_probe.stage AS gateway_probe_stage,
        gateway_probe.concurrency AS gateway_probe_concurrency,
        gateway_probe."connectionMode" AS gateway_probe_connection_mode,
        gateway_probe.protocol AS gateway_probe_protocol,
        gateway_probe.model AS gateway_probe_model,
        gateway_probe.method AS gateway_probe_method,
        gateway_probe.path AS gateway_probe_path,
        gateway_probe.streaming AS gateway_probe_streaming,
        gateway_timing."totalDurationMilliseconds" AS gateway_probe_total_duration_milliseconds,
        mimicai_probe.id AS mimicai_probe_id,
        mimicai_probe.succeeded AS mimicai_probe_succeeded,
        mimicai_probe."monitorId" AS mimicai_probe_monitor_id,
        mimicai_probe.stage AS mimicai_probe_stage,
        mimicai_probe.concurrency AS mimicai_probe_concurrency,
        mimicai_probe."connectionMode" AS mimicai_probe_connection_mode,
        mimicai_probe.protocol AS mimicai_probe_protocol,
        mimicai_probe.model AS mimicai_probe_model,
        mimicai_probe.method AS mimicai_probe_method,
        mimicai_probe.path AS mimicai_probe_path,
        mimicai_probe.streaming AS mimicai_probe_streaming,
        mimicai_timing."totalDurationMilliseconds" AS mimicai_probe_total_duration_milliseconds
      FROM "Observation" observation
      ${formalCandidateJoin}
      LEFT JOIN "ObservationPlan" plan
        ON plan."observationId" = observation.id
      LEFT JOIN "ObservationTiming" timing
        ON timing."observationId" = observation.id
      LEFT JOIN "ObservationUsage" usage
        ON usage."observationId" = observation.id
      LEFT JOIN "Observation" gateway_probe
        ON gateway_probe."comparisonGroupId" = observation."comparisonGroupId"
        AND gateway_probe.phase = 'Probe'
        AND gateway_probe."probeEndpoint" = 'TargetGateway'
      LEFT JOIN "ObservationTiming" gateway_timing
        ON gateway_timing."observationId" = gateway_probe.id
      LEFT JOIN "Observation" mimicai_probe
        ON mimicai_probe."comparisonGroupId" = observation."comparisonGroupId"
        AND mimicai_probe.phase = 'Probe'
        AND mimicai_probe."probeEndpoint" = 'MimicaiService'
      LEFT JOIN "ObservationTiming" mimicai_timing
        ON mimicai_timing."observationId" = mimicai_probe.id
      WHERE observation."monitorId" = ${monitorId}
        AND observation.phase = 'Monitor'
        AND observation."startedTime" >= ${windowStart}
        AND observation."startedTime" <= ${windowEnd}
    ),
    relevant_issue_ids AS (
      SELECT id FROM formal_base
      UNION
      SELECT gateway_probe_id
      FROM formal_base
      WHERE gateway_probe_id IS NOT NULL
      UNION
      SELECT mimicai_probe_id
      FROM formal_base
      WHERE mimicai_probe_id IS NOT NULL
    ),
    issue_aggregates AS (
      SELECT
        issue."observationId",
        jsonb_agg(
          jsonb_build_object(
            'code', issue."code",
            'severity', lower(issue."severity"::text),
            'message', COALESCE(issue."message", issue."code")
          )
          ORDER BY issue."sequence"
        ) AS issues
      FROM "ObservationIssue" issue
      JOIN relevant_issue_ids relevant
        ON relevant.id = issue."observationId"
      GROUP BY issue."observationId"
    ),
    monitor_inputs AS (
      SELECT
        base.*,
        COALESCE(formal_issue.issues, '[]'::jsonb) AS formal_issues,
        COALESCE(gateway_issue.issues, '[]'::jsonb) AS gateway_probe_issues,
        COALESCE(mimicai_issue.issues, '[]'::jsonb) AS mimicai_probe_issues
      FROM formal_base base
      LEFT JOIN issue_aggregates formal_issue
        ON formal_issue."observationId" = base.id
      LEFT JOIN issue_aggregates gateway_issue
        ON gateway_issue."observationId" = base.gateway_probe_id
      LEFT JOIN issue_aggregates mimicai_issue
        ON mimicai_issue."observationId" = base.mimicai_probe_id
    ),
    plan_assessed AS (
      SELECT
        base.*,
        COALESCE((
          SELECT bool_or(issue->>'severity' = 'error')
          FROM jsonb_array_elements(base.formal_issues) AS issue
        ), false) AS original_formal_has_error,
        jsonb_array_length(base.formal_issues) > 0 AS original_formal_has_issue,
        EXISTS (
          SELECT 1
          FROM jsonb_array_elements(base.formal_issues) AS issue
          WHERE issue->>'code' = 'PLAN_ASSOCIATION_INVALID'
        ) AS original_association_issue_present,
        (
          base.plan_id IS NOT NULL
          AND base.plan_request_protocol IS DISTINCT FROM base.protocol
        ) AS plan_request_protocol_mismatch,
        (
          base.plan_id IS NOT NULL
          AND base.plan_source = 'sample'
          AND base.plan_expected_response_protocol IS DISTINCT FROM base.plan_response_protocol
        ) AS response_protocol_mismatch,
        (
          base.plan_id IS NOT NULL
          AND COALESCE(base.plan_association_valid, false)
          AND base.plan_request_protocol IS NOT DISTINCT FROM base.protocol
          AND (
            base.plan_source <> 'sample'
            OR base.plan_expected_response_protocol IS NOT DISTINCT FROM base.plan_response_protocol
          )
        ) AS valid_plan,
        (
          base.plan_id IS NOT NULL
          AND COALESCE(base.plan_association_valid, false)
          AND base.plan_request_protocol IS NOT DISTINCT FROM base.protocol
          AND (
            base.plan_source <> 'sample'
            OR base.plan_expected_response_protocol IS NOT DISTINCT FROM base.plan_response_protocol
          )
          AND base.plan_response_protocol IS NOT NULL
          AND base.plan_response_protocol IS DISTINCT FROM base.plan_request_protocol
        ) AS protocol_converted,
        CASE
          WHEN base.plan_id IS NULL THEN NULL
          WHEN base.plan_streaming
            THEN base.plan_latency_milliseconds
          ELSE base.plan_total_duration_milliseconds
        END AS planned_latency_milliseconds,
        CASE
          WHEN base.plan_id IS NOT NULL
            AND base.plan_generation_speed > 0
            AND base.plan_output_units > 0
            THEN base.plan_generation_speed
          ELSE NULL
        END AS planned_generation_speed,
        CASE
          WHEN base.plan_id IS NOT NULL
            AND base.plan_input_units IS NOT NULL
            AND base.plan_output_units IS NOT NULL
            AND base.plan_total_duration_milliseconds > 0
            AND base.plan_input_units + base.plan_output_units > 0
            THEN (base.plan_input_units + base.plan_output_units)
              / (base.plan_total_duration_milliseconds / 1000.0)
          ELSE NULL
        END AS planned_throughput_speed,
        CASE
          WHEN base.succeeded THEN base.latency_milliseconds
          ELSE NULL
        END AS observed_latency_milliseconds
      FROM monitor_inputs base
    ),
    sample_prepared AS (
      SELECT
        assessed.*,
        (
          assessed.original_formal_has_error
          OR assessed.plan_request_protocol_mismatch
          OR assessed.response_protocol_mismatch
        ) AS prepared_formal_errors,
        (
          assessed.succeeded
          AND assessed.valid_plan
          AND NOT (
            assessed.original_formal_has_error
            OR assessed.plan_request_protocol_mismatch
            OR assessed.response_protocol_mismatch
          )
        ) AS formal_probe_assessable,
        (
          assessed.valid_plan
          AND assessed.succeeded
          AND NOT (
            assessed.original_formal_has_error
            OR assessed.plan_request_protocol_mismatch
            OR assessed.response_protocol_mismatch
          )
          AND assessed.observed_latency_milliseconds IS NOT NULL
          AND assessed.planned_latency_milliseconds IS NOT NULL
        ) AS formal_usable,
        CASE
          WHEN assessed.succeeded
            AND assessed.generation_duration_milliseconds > 0 THEN
            CASE
              WHEN assessed.valid_plan AND assessed.protocol_converted THEN
                CASE
                  WHEN assessed.plan_output_units > 0
                    THEN assessed.plan_output_units
                      / (assessed.generation_duration_milliseconds / 1000.0)
                  ELSE NULL
                END
              WHEN assessed.output_units > 0
                THEN assessed.output_units
                  / (assessed.generation_duration_milliseconds / 1000.0)
              ELSE NULL
            END
          ELSE NULL
        END AS comparable_generation_speed,
        CASE
          WHEN assessed.succeeded AND assessed.total_duration_milliseconds > 0 THEN
            CASE
              WHEN assessed.valid_plan AND assessed.protocol_converted THEN
                CASE
                  WHEN assessed.plan_input_units IS NOT NULL
                    AND assessed.plan_output_units IS NOT NULL
                    AND assessed.plan_input_units + assessed.plan_output_units > 0
                    THEN (assessed.plan_input_units + assessed.plan_output_units)
                      / (assessed.total_duration_milliseconds / 1000.0)
                  ELSE NULL
                END
              WHEN assessed.input_units IS NOT NULL
                AND assessed.output_units IS NOT NULL
                AND assessed.input_units + assessed.output_units > 0
                THEN (assessed.input_units + assessed.output_units)
                  / (assessed.total_duration_milliseconds / 1000.0)
              ELSE NULL
            END
          ELSE NULL
        END AS comparable_throughput_speed,
        COALESCE(
          assessed.gateway_probe_id IS NOT NULL
          AND assessed.gateway_probe_monitor_id IS NOT NULL
          AND assessed.gateway_probe_stage IS NOT DISTINCT FROM assessed.stage
          AND assessed.gateway_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
          AND assessed.gateway_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
          AND assessed.gateway_probe_protocol IS NOT DISTINCT FROM assessed.protocol
          AND assessed.gateway_probe_model IS NOT DISTINCT FROM assessed.model
          AND assessed.gateway_probe_method IS NOT DISTINCT FROM assessed.method
          AND assessed.gateway_probe_path IS NOT DISTINCT FROM assessed.path,
          false
        ) AS gateway_probe_context_matches,
        EXISTS (
          SELECT 1
          FROM jsonb_array_elements(assessed.gateway_probe_issues) AS issue
          WHERE issue->>'severity' = 'error'
        ) AS gateway_probe_has_error,
        COALESCE(
          assessed.gateway_probe_id IS NOT NULL
          AND assessed.gateway_probe_succeeded
          AND assessed.gateway_probe_monitor_id IS NOT NULL
          AND assessed.gateway_probe_stage IS NOT DISTINCT FROM assessed.stage
          AND assessed.gateway_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
          AND assessed.gateway_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
          AND assessed.gateway_probe_protocol IS NOT DISTINCT FROM assessed.protocol
          AND assessed.gateway_probe_model IS NOT DISTINCT FROM assessed.model
          AND assessed.gateway_probe_method IS NOT DISTINCT FROM assessed.method
          AND assessed.gateway_probe_path IS NOT DISTINCT FROM assessed.path
          AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(assessed.gateway_probe_issues) AS issue
            WHERE issue->>'severity' = 'error'
          )
          AND assessed.gateway_probe_total_duration_milliseconds IS NOT NULL
          AND assessed.gateway_probe_total_duration_milliseconds >= 0
          AND assessed.gateway_probe_total_duration_milliseconds <> 'NaN'::float8
          AND abs(assessed.gateway_probe_total_duration_milliseconds) <> 'Infinity'::float8,
          false
        ) AS gateway_probe_duration_valid,
        COALESCE(
          assessed.mimicai_probe_id IS NOT NULL
          AND assessed.mimicai_probe_monitor_id IS NOT NULL
          AND assessed.mimicai_probe_stage IS NOT DISTINCT FROM assessed.stage
          AND assessed.mimicai_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
          AND assessed.mimicai_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
          AND assessed.mimicai_probe_protocol IS NOT DISTINCT FROM assessed.protocol
          AND assessed.mimicai_probe_model IS NOT DISTINCT FROM assessed.model
          AND assessed.mimicai_probe_method IS NOT DISTINCT FROM assessed.method
          AND assessed.mimicai_probe_path IS NOT DISTINCT FROM assessed.path,
          false
        ) AS mimicai_probe_context_matches,
        EXISTS (
          SELECT 1
          FROM jsonb_array_elements(assessed.mimicai_probe_issues) AS issue
          WHERE issue->>'severity' = 'error'
        ) AS mimicai_probe_has_error,
        COALESCE(
          assessed.mimicai_probe_id IS NOT NULL
          AND assessed.mimicai_probe_succeeded
          AND assessed.mimicai_probe_monitor_id IS NOT NULL
          AND assessed.mimicai_probe_stage IS NOT DISTINCT FROM assessed.stage
          AND assessed.mimicai_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
          AND assessed.mimicai_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
          AND assessed.mimicai_probe_protocol IS NOT DISTINCT FROM assessed.protocol
          AND assessed.mimicai_probe_model IS NOT DISTINCT FROM assessed.model
          AND assessed.mimicai_probe_method IS NOT DISTINCT FROM assessed.method
          AND assessed.mimicai_probe_path IS NOT DISTINCT FROM assessed.path
          AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(assessed.mimicai_probe_issues) AS issue
            WHERE issue->>'severity' = 'error'
          )
          AND assessed.mimicai_probe_total_duration_milliseconds IS NOT NULL
          AND assessed.mimicai_probe_total_duration_milliseconds >= 0
          AND assessed.mimicai_probe_total_duration_milliseconds <> 'NaN'::float8
          AND abs(assessed.mimicai_probe_total_duration_milliseconds) <> 'Infinity'::float8,
          false
        ) AS mimicai_probe_duration_valid,
        CASE
          WHEN assessed.gateway_probe_id IS NULL THEN true
          WHEN NOT assessed.gateway_probe_succeeded THEN true
          ELSE (
            NOT COALESCE((
              assessed.gateway_probe_monitor_id IS NOT NULL
              AND assessed.gateway_probe_stage IS NOT DISTINCT FROM assessed.stage
              AND assessed.gateway_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
              AND assessed.gateway_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
              AND assessed.gateway_probe_protocol IS NOT DISTINCT FROM assessed.protocol
              AND assessed.gateway_probe_model IS NOT DISTINCT FROM assessed.model
              AND assessed.gateway_probe_method IS NOT DISTINCT FROM assessed.method
              AND assessed.gateway_probe_path IS NOT DISTINCT FROM assessed.path
            ), false)
            OR jsonb_array_length(assessed.gateway_probe_issues) > 0
            OR assessed.gateway_probe_total_duration_milliseconds IS NULL
            OR assessed.gateway_probe_total_duration_milliseconds < 0
            OR assessed.gateway_probe_total_duration_milliseconds = 'NaN'::float8
            OR abs(assessed.gateway_probe_total_duration_milliseconds) = 'Infinity'::float8
          )
        END AS gateway_probe_comparison_reason,
        (
          assessed.gateway_probe_id IS NOT NULL
          AND assessed.gateway_probe_succeeded
          AND (
            NOT COALESCE((
              assessed.gateway_probe_monitor_id IS NOT NULL
              AND assessed.gateway_probe_stage IS NOT DISTINCT FROM assessed.stage
              AND assessed.gateway_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
              AND assessed.gateway_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
              AND assessed.gateway_probe_protocol IS NOT DISTINCT FROM assessed.protocol
              AND assessed.gateway_probe_model IS NOT DISTINCT FROM assessed.model
              AND assessed.gateway_probe_method IS NOT DISTINCT FROM assessed.method
              AND assessed.gateway_probe_path IS NOT DISTINCT FROM assessed.path
            ), false)
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(assessed.gateway_probe_issues) AS issue
              WHERE issue->>'code' = 'CLOCK_REGRESSED'
            )
          )
        ) AS gateway_probe_comparison_error,
        CASE
          WHEN assessed.mimicai_probe_id IS NULL THEN true
          WHEN NOT assessed.mimicai_probe_succeeded THEN true
          ELSE (
            NOT COALESCE((
              assessed.mimicai_probe_monitor_id IS NOT NULL
              AND assessed.mimicai_probe_stage IS NOT DISTINCT FROM assessed.stage
              AND assessed.mimicai_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
              AND assessed.mimicai_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
              AND assessed.mimicai_probe_protocol IS NOT DISTINCT FROM assessed.protocol
              AND assessed.mimicai_probe_model IS NOT DISTINCT FROM assessed.model
              AND assessed.mimicai_probe_method IS NOT DISTINCT FROM assessed.method
              AND assessed.mimicai_probe_path IS NOT DISTINCT FROM assessed.path
            ), false)
            OR jsonb_array_length(assessed.mimicai_probe_issues) > 0
            OR assessed.mimicai_probe_total_duration_milliseconds IS NULL
            OR assessed.mimicai_probe_total_duration_milliseconds < 0
            OR assessed.mimicai_probe_total_duration_milliseconds = 'NaN'::float8
            OR abs(assessed.mimicai_probe_total_duration_milliseconds) = 'Infinity'::float8
          )
        END AS mimicai_probe_comparison_reason,
        (
          assessed.mimicai_probe_id IS NOT NULL
          AND assessed.mimicai_probe_succeeded
          AND (
            NOT COALESCE((
              assessed.mimicai_probe_monitor_id IS NOT NULL
              AND assessed.mimicai_probe_stage IS NOT DISTINCT FROM assessed.stage
              AND assessed.mimicai_probe_concurrency IS NOT DISTINCT FROM assessed.concurrency
              AND assessed.mimicai_probe_connection_mode IS NOT DISTINCT FROM assessed.connection_mode
              AND assessed.mimicai_probe_protocol IS NOT DISTINCT FROM assessed.protocol
              AND assessed.mimicai_probe_model IS NOT DISTINCT FROM assessed.model
              AND assessed.mimicai_probe_method IS NOT DISTINCT FROM assessed.method
              AND assessed.mimicai_probe_path IS NOT DISTINCT FROM assessed.path
            ), false)
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(assessed.mimicai_probe_issues) AS issue
              WHERE issue->>'code' = 'CLOCK_REGRESSED'
            )
          )
        ) AS mimicai_probe_comparison_error
      FROM plan_assessed assessed
    ),
    monitor_samples AS (
      SELECT
        prepared.id,
        prepared.monitor_id AS "monitorId",
        prepared.comparison_group_id AS "comparisonGroupId",
        prepared.unit_key AS "unitKey",
        prepared.path,
        prepared.model,
        prepared.stage,
        prepared.method,
        prepared.protocol,
        prepared.plan_source AS "responseSource",
        prepared.plan_expected_response_protocol AS "expectedResponseProtocol",
        prepared.plan_response_protocol AS "responseProtocol",
        prepared.streaming,
        prepared.concurrency,
        prepared.request_digest AS "requestDigest",
        prepared.connection_mode AS "connectionMode",
        prepared.trigger AS "trigger",
        prepared.error_code AS "errorCode",
        prepared.succeeded,
        prepared.input_units AS "inputUnits",
        prepared.output_units AS "outputUnits",
        prepared.request_bytes AS "requestBytes",
        prepared.response_bytes AS "responseBytes",
        prepared.comparable_generation_speed AS "generationSpeed",
        prepared.comparable_throughput_speed AS "throughputSpeed",
        prepared.gateway_availability AS "gatewayAvailability",
        prepared.observed_latency_milliseconds AS "latencyMilliseconds",
        COALESCE(prepared.total_duration_milliseconds, 0) AS "totalDurationMilliseconds",
        prepared.gateway_probe_id AS "gatewayProbeId",
        prepared.mimicai_probe_id AS "mimicaiProbeId",
        prepared.gateway_probe_succeeded AS "gatewayProbeSucceeded",
        prepared.mimicai_probe_succeeded AS "mimicaiProbeSucceeded",
        prepared.formal_usable AS "formalUsable",
        (
          prepared.formal_usable
          AND prepared.gateway_probe_duration_valid
          AND prepared.mimicai_probe_duration_valid
        ) AS "comparisonComplete",
        prepared.valid_plan AS "planAssociationValid",
        (
          prepared.valid_plan
          AND prepared.streaming
          AND prepared.planned_generation_speed IS NOT NULL
        ) AS "requiresGenerationSpeed",
        (
          prepared.valid_plan
          AND prepared.planned_throughput_speed IS NOT NULL
        ) AS "requiresThroughputSpeed",
        CASE
          WHEN NOT prepared.succeeded THEN 'Invalid'
          WHEN prepared.prepared_formal_errors
            OR (NOT prepared.valid_plan AND NOT prepared.original_association_issue_present)
            OR prepared.gateway_probe_comparison_error
            OR prepared.mimicai_probe_comparison_error
            THEN 'Invalid'
          WHEN prepared.original_formal_has_issue
            OR (NOT prepared.valid_plan AND NOT prepared.original_association_issue_present)
            OR prepared.gateway_probe_comparison_reason
            OR prepared.mimicai_probe_comparison_reason
            THEN 'Degraded'
          ELSE 'Valid'
        END AS "sampleValidity",
        ${methodologyVersion} AS "methodologyVersion",
        CASE
          WHEN prepared.valid_plan
            AND prepared.comparable_generation_speed IS NOT NULL
            AND prepared.planned_generation_speed IS NOT NULL
            AND prepared.comparable_generation_speed > 0
            AND prepared.planned_generation_speed > 0
            AND prepared.comparable_generation_speed <> 'NaN'::float8
            AND abs(prepared.comparable_generation_speed) <> 'Infinity'::float8
            AND prepared.planned_generation_speed <> 'NaN'::float8
            AND abs(prepared.planned_generation_speed) <> 'Infinity'::float8
            THEN 1 - (prepared.comparable_generation_speed / prepared.planned_generation_speed)
          ELSE NULL
        END AS "generationSpeedLoss",
        CASE
          WHEN prepared.valid_plan
            AND prepared.comparable_throughput_speed IS NOT NULL
            AND prepared.planned_throughput_speed IS NOT NULL
            AND prepared.comparable_throughput_speed > 0
            AND prepared.planned_throughput_speed > 0
            AND prepared.comparable_throughput_speed <> 'NaN'::float8
            AND abs(prepared.comparable_throughput_speed) <> 'Infinity'::float8
            AND prepared.planned_throughput_speed <> 'NaN'::float8
            AND abs(prepared.planned_throughput_speed) <> 'Infinity'::float8
            THEN 1 - (prepared.comparable_throughput_speed / prepared.planned_throughput_speed)
          ELSE NULL
        END AS "throughputSpeedLoss",
        prepared.planned_generation_speed AS "plannedGenerationSpeed",
        prepared.planned_throughput_speed AS "plannedThroughputSpeed",
        CASE
          WHEN prepared.formal_usable
            AND prepared.gateway_probe_duration_valid
            AND prepared.mimicai_probe_duration_valid
            THEN prepared.observed_latency_milliseconds
              - prepared.planned_latency_milliseconds
              - prepared.mimicai_probe_total_duration_milliseconds
          ELSE NULL
        END AS "gatewayLatencyMilliseconds",
        CASE
          WHEN prepared.formal_usable
            AND prepared.gateway_probe_duration_valid
            AND prepared.mimicai_probe_duration_valid
            AND prepared.total_duration_milliseconds IS NOT NULL
            AND prepared.plan_total_duration_milliseconds IS NOT NULL
            THEN prepared.total_duration_milliseconds
              - prepared.plan_total_duration_milliseconds
              - prepared.mimicai_probe_total_duration_milliseconds
          ELSE NULL
        END AS "gatewayDurationMilliseconds",
        prepared.planned_latency_milliseconds AS "plannedLatencyMilliseconds",
        CASE
          WHEN prepared.formal_usable
            AND prepared.gateway_probe_duration_valid
            AND prepared.mimicai_probe_duration_valid
            THEN prepared.gateway_probe_total_duration_milliseconds
              - prepared.mimicai_probe_total_duration_milliseconds
          ELSE NULL
        END AS "gatewayEmptyLatencyMilliseconds",
        CASE
          WHEN prepared.formal_usable
            AND prepared.gateway_probe_duration_valid
            AND prepared.mimicai_probe_duration_valid
            THEN prepared.observed_latency_milliseconds
              - prepared.planned_latency_milliseconds
              - prepared.gateway_probe_total_duration_milliseconds
          ELSE NULL
        END AS "gatewayPayloadLatencyMilliseconds",
        CASE
          WHEN prepared.formal_usable
            AND prepared.gateway_probe_duration_valid
            AND prepared.mimicai_probe_duration_valid
            THEN prepared.mimicai_probe_total_duration_milliseconds
          ELSE NULL
        END AS "mimicaiServiceLatencyMilliseconds",
        prepared.started_time AS "startedTime",
        prepared.finished_time AS "finishedTime"
      FROM sample_prepared prepared
    ),
    monitor_unit_reason_rows AS (
      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        issue->>'code' AS code,
        issue->>'severity' AS severity,
        issue->>'message' AS message
      FROM sample_prepared prepared
      CROSS JOIN LATERAL jsonb_array_elements(prepared.formal_issues) AS issue
      WHERE prepared.succeeded

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PLAN_ASSOCIATION_INVALID',
        'error',
        ${PLAN_ASSOCIATION_INVALID_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.succeeded
        AND NOT prepared.valid_plan
        AND NOT prepared.original_association_issue_present

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PLAN_REQUEST_PROTOCOL_MISMATCH',
        'error',
        ${PLAN_REQUEST_PROTOCOL_MISMATCH_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.succeeded
        AND prepared.plan_request_protocol_mismatch

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'RESPONSE_PROTOCOL_MISMATCH',
        'error',
        ${RESPONSE_PROTOCOL_MISMATCH_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.succeeded
        AND prepared.response_protocol_mismatch

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'COMPARISON_PROBE_MISSING',
        'warning',
        ${GATEWAY_PROBE_MISSING_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.gateway_probe_id IS NULL

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        issue->>'code',
        CASE
          WHEN issue->>'code' = 'CLOCK_REGRESSED' THEN 'error'
          ELSE 'warning'
        END,
        issue->>'message'
      FROM sample_prepared prepared
      CROSS JOIN LATERAL jsonb_array_elements(prepared.gateway_probe_issues) AS issue
      WHERE prepared.formal_probe_assessable
        AND prepared.gateway_probe_id IS NOT NULL

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'GATEWAY_PROBE_FAILED',
        'warning',
        ${GATEWAY_PROBE_FAILED_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.gateway_probe_id IS NOT NULL
        AND NOT prepared.gateway_probe_succeeded

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PROBE_CONTEXT_MISMATCH',
        'error',
        ${PROBE_CONTEXT_MISMATCH_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.gateway_probe_id IS NOT NULL
        AND prepared.gateway_probe_succeeded
        AND NOT prepared.gateway_probe_context_matches

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PROBE_DURATION_INVALID',
        'warning',
        ${PROBE_DURATION_INVALID_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.gateway_probe_id IS NOT NULL
        AND prepared.gateway_probe_succeeded
        AND prepared.gateway_probe_context_matches
        AND NOT prepared.gateway_probe_has_error
        AND prepared.gateway_probe_total_duration_milliseconds IS NOT NULL
        AND (
          prepared.gateway_probe_total_duration_milliseconds < 0
          OR prepared.gateway_probe_total_duration_milliseconds = 'NaN'::float8
          OR abs(prepared.gateway_probe_total_duration_milliseconds) = 'Infinity'::float8
        )

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'COMPARISON_PROBE_MISSING',
        'warning',
        ${MIMICAI_PROBE_MISSING_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.mimicai_probe_id IS NULL

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        issue->>'code',
        CASE
          WHEN issue->>'code' = 'CLOCK_REGRESSED' THEN 'error'
          ELSE 'warning'
        END,
        issue->>'message'
      FROM sample_prepared prepared
      CROSS JOIN LATERAL jsonb_array_elements(prepared.mimicai_probe_issues) AS issue
      WHERE prepared.formal_probe_assessable
        AND prepared.mimicai_probe_id IS NOT NULL

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'MIMICAI_PROBE_FAILED',
        'warning',
        ${MIMICAI_PROBE_FAILED_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.mimicai_probe_id IS NOT NULL
        AND NOT prepared.mimicai_probe_succeeded

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PROBE_CONTEXT_MISMATCH',
        'error',
        ${PROBE_CONTEXT_MISMATCH_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.mimicai_probe_id IS NOT NULL
        AND prepared.mimicai_probe_succeeded
        AND NOT prepared.mimicai_probe_context_matches

      UNION ALL

      SELECT
        prepared.id,
        prepared.unit_key,
        prepared.started_time,
        'PROBE_DURATION_INVALID',
        'warning',
        ${PROBE_DURATION_INVALID_MESSAGE}
      FROM sample_prepared prepared
      WHERE prepared.formal_probe_assessable
        AND prepared.mimicai_probe_id IS NOT NULL
        AND prepared.mimicai_probe_succeeded
        AND prepared.mimicai_probe_context_matches
        AND NOT prepared.mimicai_probe_has_error
        AND prepared.mimicai_probe_total_duration_milliseconds IS NOT NULL
        AND (
          prepared.mimicai_probe_total_duration_milliseconds < 0
          OR prepared.mimicai_probe_total_duration_milliseconds = 'NaN'::float8
          OR abs(prepared.mimicai_probe_total_duration_milliseconds) = 'Infinity'::float8
        )
    )
  `
}
