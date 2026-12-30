import {
  type AttributedObservation,
  type GatewayAvailabilityOutcome,
  observationSpeeds,
  summarizeGatewayAvailability,
} from '@modules/measurement'
import type {
  ObservationDetailsRow,
  ObservationFactRow,
} from '@modules/observation'
import {
  gatewayAvailabilityOfObservation,
  observationApiDetails,
  observationGenerationDurationMilliseconds,
  observationLatencyMilliseconds,
  probePurposeOf,
} from '@modules/observation'

import type {
  QueryTestExecutionRequestBody,
  TestExecutionDetail,
  TestExecutionRequestAttributionStatus,
  TestExecutionRequestSortKey,
  TestExecutionRequestSummary,
  TestExecutionRequestView,
} from './schema'
import type { TestExecutionRequestPhase } from './summary'

const AVAILABILITY_BUCKET_TARGET_COUNT = 40

export const REQUEST_PHASE_ORDER: Readonly<Record<TestExecutionRequestPhase, number>> = {
  probe: 0,
  formal: 1,
}

export interface PhaseCounts {
  requestCount: number
  formalRequestCount: number
  probeRequestCount: number
}

interface RequestPhaseRow {
  readonly phase: string
}

interface IndexedRequestSummary {
  readonly summary: TestExecutionRequestSummary
  readonly startedEpochMilliseconds: number
  readonly phaseOrder: number
  readonly searchText: string
  readonly identifiers: readonly string[]
}

function isTargetGatewayObservation(
  row: Pick<ObservationFactRow, 'phase' | 'probeEndpoint'>,
): boolean {
  return row.phase === 'Formal'
    || (row.phase === 'Probe' && row.probeEndpoint === 'TargetGateway')
}

function gatewayAvailabilityOfRunObservation(
  row: ObservationFactRow,
): GatewayAvailabilityOutcome {
  return gatewayAvailabilityOfObservation({
    targetGateway: isTargetGatewayObservation(row),
    succeeded: row.succeeded,
    errorCode: row.errorCode,
    planAssociationValid: row.plan?.associationValid ?? null,
    metadata: row.metadata,
  })
}

function latencyMillisecondsOfRunObservation(
  row: ObservationFactRow,
): number | null {
  if (row.timing === null) return null
  return observationLatencyMilliseconds({
    streaming: row.streaming,
    latencySource: row.timing.latencySource,
    firstByteMilliseconds: row.timing.firstByteMilliseconds,
    firstContentMilliseconds: row.timing.firstContentMilliseconds,
    totalDurationMilliseconds: row.timing.totalDurationMilliseconds,
  })
}

export function availabilityBucketsOf(
  rows: readonly ObservationFactRow[],
): TestExecutionDetail['availabilityBuckets'] {
  const targetRows = rows
    .filter(isTargetGatewayObservation)
    .sort((left, right) => (
      left.startedTime.getTime() - right.startedTime.getTime()
      || left.sequence - right.sequence
    ))
  if (targetRows.length === 0) return []

  const bucketSize = Math.max(
    1,
    Math.ceil(targetRows.length / AVAILABILITY_BUCKET_TARGET_COUNT),
  )
  const buckets: TestExecutionDetail['availabilityBuckets'] = []
  for (let offset = 0; offset < targetRows.length; offset += bucketSize) {
    const rowsInBucket = targetRows.slice(offset, offset + bucketSize)
    const firstRow = rowsInBucket[0]
    if (firstRow === undefined) continue
    const availability = summarizeGatewayAvailability(
      rowsInBucket.map(gatewayAvailabilityOfRunObservation),
    )
    const firstRequest = offset + 1
    const lastRequest = offset + rowsInBucket.length
    buckets.push({
      startTime: firstRow.startedTime.toISOString(),
      label: firstRequest === lastRequest
        ? `#${firstRequest}`
        : `#${firstRequest}–#${lastRequest}`,
      ...availability,
    })
  }
  return buckets
}

export function executionRequestPhaseOf(value: string): TestExecutionRequestPhase | null {
  if (value === 'Probe') return 'probe'
  if (value === 'Formal') return 'formal'
  return null
}

function requestPhaseLabel(phase: TestExecutionRequestPhase): string {
  if (phase === 'probe') return '空任务探测'
  return '正式'
}

function requestAttributionStatusLabel(status: TestExecutionRequestAttributionStatus | null): string {
  if (status === 'valid') return '损耗可用'
  if (status === 'degraded') return '测量降级'
  if (status === 'invalid') return '测量异常'
  if (status === 'unavailable') return '暂无可比损耗'
  if (status === 'not_applicable') return '不适用'
  return ''
}

function requestAvailabilityLabel(
  availability: GatewayAvailabilityOutcome,
): string {
  switch (availability) {
    case 'available':
      return '网关可用'
    case 'gateway_failed':
      return '网关故障'
    case 'simulator_unavailable':
      return '模拟环境不可用 已排除'
    case 'measurement_invalid':
      return '测量无效 已排除'
    case 'not_sent':
      return '请求未发出 已排除'
    case 'interrupted':
      return '请求中断 已排除'
    case 'inconclusive':
      return '无法判定 已排除'
    case 'not_applicable':
      return '不适用'
  }
}

function requestStageLabel(stage: string): string {
  switch (stage) {
    case 'startup':
      return '启动预检'
    case 'fixed':
      return '固定并发'
    case 'turbo':
      return 'Turbo 阶梯'
    case 'monitor':
      return '实时监控'
    default:
      return stage
  }
}

function requestProbeEndpointLabel(endpoint: ObservationFactRow['probeEndpoint']): string {
  if (endpoint === 'TargetGateway') return '经目标网关空任务'
  if (endpoint === 'MimicaiService') return 'MimicAI 自测探测'
  return ''
}

function requestPurposeLabel(
  row: Pick<ObservationFactRow, 'phase' | 'stage' | 'probeEndpoint' | 'comparisonGroup'>,
): string {
  if (row.phase === 'Probe') {
    const endpoint = requestProbeEndpointLabel(row.probeEndpoint)
    const purpose = probePurposeOf(row)
    if (purpose === 'startup') {
      return `启动预检 · ${endpoint}（仅确认链路，不参与损耗测算）`
    }
    if (purpose === 'measurement') {
      return `批前测量 · ${endpoint}（与本批正式请求共享基线）`
    }
    return `空任务探测 · ${endpoint}（未记录测算用途）`
  }
  if (row.phase === 'Monitor') return '实时监控采样'
  if (row.stage === 'turbo') return 'Turbo 阶梯正式测量'
  return '固定并发正式测量'
}

function requestAttributionStatusOf(row: ObservationFactRow, phase: TestExecutionRequestPhase, attribution: AttributedObservation | null): TestExecutionRequestAttributionStatus {
  if (phase !== 'formal') return 'not_applicable'
  if (!row.succeeded || attribution === null) return 'unavailable'
  if (!attribution.planAssociationValid || attribution.validity === 'invalid') return 'invalid'
  return attribution.validity
}

export function requestSummaryOf(row: ObservationFactRow, phase: TestExecutionRequestPhase, attribution: AttributedObservation | null): TestExecutionRequestSummary {
  const attributionStatus = requestAttributionStatusOf(row, phase, attribution)
  const attributed = attributionStatus === 'valid' || attributionStatus === 'degraded'
  return {
    id: row.id,
    phase,
    stage: row.stage,
    sequence: row.sequence,
    concurrency: row.concurrency,
    succeeded: row.succeeded,
    gatewayAvailability: gatewayAvailabilityOfRunObservation(row),
    statusCode: row.statusCode,
    errorCode: row.errorCode,
    attributionStatus,
    comparisonGroupId: row.comparisonGroupId,
    probeEndpoint: row.probeEndpoint === 'TargetGateway'
      ? 'gateway'
      : row.probeEndpoint === 'MimicaiService'
        ? 'mimicai'
        : null,
    probePurpose: probePurposeOf(row),
    latencyMilliseconds: latencyMillisecondsOfRunObservation(row),
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    mimicaiServiceLatencyMilliseconds: attributed
      ? attribution?.mimicaiServiceLatencyMilliseconds ?? null
      : null,
    gatewayEmptyLatencyMilliseconds: attributed
      ? attribution?.gatewayEmptyLatencyMilliseconds ?? null
      : null,
    gatewayPayloadLatencyMilliseconds: attributed
      ? attribution?.gatewayPayloadLatencyMilliseconds ?? null
      : null,
    gatewayLatencyMilliseconds: attributed
      ? attribution?.gatewayLatencyMilliseconds ?? null
      : null,
    gatewayDurationMilliseconds: attributed
      ? attribution?.gatewayDurationMilliseconds ?? null
      : null,
    generationSpeedLoss: attributed
      ? attribution?.generationSpeedLoss ?? null
      : null,
    throughputSpeedLoss: attributed
      ? attribution?.throughputSpeedLoss ?? null
      : null,
  }
}

function requestSearchTextOf(row: ObservationFactRow, phase: TestExecutionRequestPhase, summary: TestExecutionRequestSummary, attribution: AttributedObservation | null): string {
  const reasons = attribution?.validityReasons ?? []
  const gatewayAvailability = gatewayAvailabilityOfRunObservation(row)
  return [
    row.method,
    row.path,
    row.model,
    row.protocol,
    row.statusCode === null ? '' : 'http',
    row.errorCode ?? '',
    row.concurrency === null ? '' : '并发',
    phase,
    requestPhaseLabel(phase),
    row.stage,
    requestStageLabel(row.stage),
    requestPurposeLabel(row),
    row.probeEndpoint === null ? '' : requestProbeEndpointLabel(row.probeEndpoint),
    row.probeEndpoint === 'TargetGateway' ? '网关空任务' : '',
    row.probeEndpoint === 'MimicaiService' ? 'MimicAI 自测探测 直连 MimicAI 空任务' : '',
    row.succeeded ? '成功 succeeded success' : '失败 failed failure',
    gatewayAvailability,
    requestAvailabilityLabel(gatewayAvailability),
    summary.attributionStatus ?? '',
    requestAttributionStatusLabel(summary.attributionStatus),
    ...reasons.flatMap((reason) => [reason.code, reason.message]),
  ].join('\n').toLocaleLowerCase()
}

function requestIdentifiersOf(row: ObservationFactRow): readonly string[] {
  return [row.id, row.requestId, row.executionId ?? '']
    .filter((value) => value !== '')
    .map((value) => value.toLocaleLowerCase())
}

function sequenceNumberOfToken(token: string): number | null {
  const match = /^(?:#|请求\s*#?)\s*(\d+)$/u.exec(token)
  if (match === null) return null
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function matchesRequestKeywordToken(item: IndexedRequestSummary, token: string): boolean {
  const sequenceNumber = sequenceNumberOfToken(token)
  if (sequenceNumber !== null) {
    return item.summary.sequence + 1 === sequenceNumber
  }

  if (/^\d+$/u.test(token)) {
    const numericValue = Number(token)
    if (
      item.summary.sequence + 1 === numericValue
      || item.summary.statusCode === numericValue
      || item.summary.concurrency === numericValue
    ) {
      return true
    }
  }

  return item.searchText.includes(token)
    || (token.length >= 8 && item.identifiers.some((identifier) => identifier.includes(token)))
}

function requestSortValueOf(item: IndexedRequestSummary, key: TestExecutionRequestSortKey): number | null {
  switch (key) {
    case 'startedTime':
      return item.startedEpochMilliseconds
    case 'sequence':
      return item.summary.sequence
    case 'succeeded':
      return item.summary.succeeded ? 1 : 0
    case 'concurrency':
      return item.summary.concurrency
    case 'latencyMilliseconds':
      return item.summary.latencyMilliseconds
    case 'latencyOrProbeDurationMilliseconds':
      if (item.summary.phase === 'probe') {
        return item.summary.totalDurationMilliseconds ?? item.summary.latencyMilliseconds
      }
      return item.summary.phase === 'formal'
        ? item.summary.gatewayLatencyMilliseconds
        : null
    case 'mimicaiServiceLatencyMilliseconds':
      return item.summary.mimicaiServiceLatencyMilliseconds
    case 'gatewayEmptyLatencyMilliseconds':
      return item.summary.gatewayEmptyLatencyMilliseconds
    case 'gatewayPayloadLatencyMilliseconds':
      return item.summary.gatewayPayloadLatencyMilliseconds
    case 'gatewayLatencyMilliseconds':
      return item.summary.gatewayLatencyMilliseconds
    case 'gatewayDurationMilliseconds':
      return item.summary.gatewayDurationMilliseconds
    case 'speedLoss':
      return item.summary.generationSpeedLoss ?? item.summary.throughputSpeedLoss
    case 'generationSpeedLoss':
      return item.summary.generationSpeedLoss
    case 'throughputSpeedLoss':
      return item.summary.throughputSpeedLoss
  }
}

function compareRequestSort(left: IndexedRequestSummary, right: IndexedRequestSummary, key: TestExecutionRequestSortKey, order: 'ASC' | 'DESC'): number {
  const leftValue = requestSortValueOf(left, key)
  const rightValue = requestSortValueOf(right, key)
  if (leftValue === rightValue) return 0
  if (leftValue === null) return 1
  if (rightValue === null) return -1
  return (leftValue - rightValue) * (order === 'ASC' ? 1 : -1)
}

export function queryRequestSummaries(rows: readonly ObservationFactRow[], observations: ReadonlyMap<string, AttributedObservation>, options: QueryTestExecutionRequestBody): { total: number; list: TestExecutionRequestSummary[] } {
  const indexed: IndexedRequestSummary[] = []
  for (const row of rows) {
    const phase = executionRequestPhaseOf(row.phase)
    if (phase === null) continue
    const attribution = phase === 'formal'
      ? observations.get(row.id) ?? null
      : null
    const summary = requestSummaryOf(row, phase, attribution)
    indexed.push({
      summary,
      startedEpochMilliseconds: row.startedTime.getTime(),
      phaseOrder: REQUEST_PHASE_ORDER[phase],
      searchText: requestSearchTextOf(row, phase, summary, attribution),
      identifiers: requestIdentifiersOf(row),
    })
  }

  const phaseFilter = options.filter.phases === undefined
    ? null
    : new Set<TestExecutionRequestPhase>(options.filter.phases)
  const keywordPhrase = options.filter.keyword === undefined
    ? null
    : options.filter.keyword.toLocaleLowerCase().replace(/\s+/gu, ' ').trim()
  const sequenceNumber = keywordPhrase === null
    ? null
    : sequenceNumberOfToken(keywordPhrase)
  const keywordTokens = keywordPhrase === null || sequenceNumber !== null
    ? []
    : keywordPhrase.split(' ').filter(Boolean)
  const filtered = indexed.filter((item) => {
    if (phaseFilter !== null && !phaseFilter.has(item.summary.phase)) return false
    if (
      options.filter.probeEndpoint !== undefined
      && item.summary.probeEndpoint !== options.filter.probeEndpoint
    ) {
      return false
    }
    if (
      options.filter.probePurpose !== undefined
      && item.summary.probePurpose !== options.filter.probePurpose
    ) {
      return false
    }
    if (
      options.filter.result !== undefined
      && item.summary.succeeded !== (options.filter.result === 'succeeded')
    ) {
      return false
    }
    if (
      options.filter.attribution !== undefined
      && item.summary.attributionStatus !== options.filter.attribution
    ) {
      return false
    }
    if (
      options.filter.concurrency !== undefined
      && item.summary.concurrency !== options.filter.concurrency
    ) {
      return false
    }
    if (
      sequenceNumber !== null
      && item.summary.sequence + 1 !== sequenceNumber
    ) {
      return false
    }
    return keywordTokens.every((token) => matchesRequestKeywordToken(item, token))
  })

  const sorts = options.sort ?? [{ key: 'startedTime' as const, order: 'ASC' as const }]
  const sorted = [...filtered].sort((left, right) => {
    for (const sort of sorts) {
      const comparison = compareRequestSort(left, right, sort.key, sort.order)
      if (comparison !== 0) return comparison
    }
    return (
      left.startedEpochMilliseconds - right.startedEpochMilliseconds
      || left.phaseOrder - right.phaseOrder
      || left.summary.sequence - right.summary.sequence
      || left.summary.id.localeCompare(right.summary.id)
    )
  })
  const start = (options.paging.index - 1) * options.paging.size
  return {
    total: sorted.length,
    list: sorted
      .slice(start, start + options.paging.size)
      .map((item) => item.summary),
  }
}

export function requestView(row: ObservationDetailsRow, phase: TestExecutionRequestPhase, attribution: AttributedObservation | null): TestExecutionRequestView {
  if (row.executionId === null) {
    throw new Error('Run report observation is missing executionId')
  }
  const responseSource = row.plan?.source
  const inputUnits = row.usage?.inputUnits ?? null
  const outputUnits = row.usage?.outputUnits ?? null
  const timingFact = row.timing === null
    ? null
    : {
        streaming: row.streaming,
        latencySource: row.timing.latencySource,
        firstByteMilliseconds: row.timing.firstByteMilliseconds,
        firstContentMilliseconds: row.timing.firstContentMilliseconds,
        totalDurationMilliseconds: row.timing.totalDurationMilliseconds,
      }
  const speeds = observationSpeeds({
    protocol: row.protocol,
    succeeded: row.succeeded,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? null,
    generationDurationMilliseconds: timingFact === null
      ? null
      : observationGenerationDurationMilliseconds(timingFact),
    inputUnits,
    outputUnits,
    plan: row.plan === null
      ? null
      : {
          source: row.plan.source,
          requestProtocol: row.plan.requestProtocol,
          expectedResponseProtocol: row.plan.expectedResponseProtocol,
          responseProtocol: row.plan.responseProtocol,
          associationValid: row.plan.associationValid,
          inputUnits: row.plan.inputUnits,
          outputUnits: row.plan.outputUnits,
        },
  })
  return {
    ...requestSummaryOf(row, phase, attribution),
    executionId: row.executionId,
    offsetMilliseconds: row.timing?.offsetMilliseconds ?? 0,
    startedTime: row.startedTime.toISOString(),
    finishedTime: row.finishedTime.toISOString(),
    method: row.method,
    path: row.path,
    requestProtocol: row.protocol,
    responseSource: responseSource === 'generated'
      || responseSource === 'sample'
      || responseSource === 'emptyTask'
      ? responseSource
      : null,
    expectedResponseProtocol: row.plan?.expectedResponseProtocol ?? null,
    responseProtocol: row.plan?.responseProtocol ?? null,
    model: row.model,
    streaming: row.streaming,
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    totalDurationMilliseconds: row.timing?.totalDurationMilliseconds ?? 0,
    inputUnits,
    outputUnits,
    generationSpeed: speeds.generationSpeed,
    throughputSpeed: speeds.throughputSpeed,
    attribution: phase === 'formal' ? attribution : null,
    details: observationApiDetails(row),
  }
}

export function phaseCounts(rows: readonly RequestPhaseRow[]): PhaseCounts {
  const probeRequestCount = rows.filter((row) => row.phase === 'probe').length
  const formalRequestCount = rows.filter((row) => row.phase === 'formal').length
  return {
    requestCount: probeRequestCount + formalRequestCount,
    formalRequestCount,
    probeRequestCount,
  }
}

export function sortRequestViews(rows: readonly TestExecutionRequestView[]): TestExecutionRequestView[] {
  return [...rows].sort((left, right) => (
    new Date(left.startedTime).getTime() - new Date(right.startedTime).getTime()
    || REQUEST_PHASE_ORDER[left.phase] - REQUEST_PHASE_ORDER[right.phase]
    || left.sequence - right.sequence
  ))
}
