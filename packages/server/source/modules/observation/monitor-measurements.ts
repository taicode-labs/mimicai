import {
  DEFAULT_ATTRIBUTION_POLICY,
  type MeasurementValidity,
  projectComparisonGroup,
} from '@modules/measurement'
import type {
  AnalysisValidity,
  Prisma,
} from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import { observationAnalysisRow } from './analysis'
import { loadObservationDetails } from './query'
import type { ObservationDetailsRow } from './view'

const MEASUREMENT_SYNC_CHUNK_SIZE = 100

function analysisValidityOf(validity: MeasurementValidity): AnalysisValidity {
  if (validity === 'valid') return 'Valid'
  if (validity === 'degraded') return 'Degraded'
  return 'Invalid'
}

function measurementOfGroup(formal: ObservationDetailsRow, gatewayProbe: ObservationDetailsRow | undefined, mimicaiProbe: ObservationDetailsRow | undefined): Prisma.MonitorSampleMeasurementUncheckedCreateInput {
  const formalAnalysis = observationAnalysisRow(formal)
  const gatewayAnalysis = gatewayProbe === undefined
    ? undefined
    : observationAnalysisRow(gatewayProbe)
  const mimicaiAnalysis = mimicaiProbe === undefined
    ? undefined
    : observationAnalysisRow(mimicaiProbe)
  if (formalAnalysis === null) {
    throw new Error(`Monitor observation ${formal.id} has no analysis context`)
  }
  const projection = projectComparisonGroup(
    formalAnalysis,
    gatewayAnalysis ?? undefined,
    mimicaiAnalysis ?? undefined,
  )
  const attribution = projection.attribution

  return {
    id: formal.id,
    monitorId: formal.monitorId ?? (() => {
      throw new Error(`Monitor observation ${formal.id} is missing monitorId`)
    })(),
    comparisonGroupId: formal.comparisonGroupId,
    unitKey: attribution.unitKey,
    trigger: formal.trigger,
    path: formal.path,
    model: formal.model,
    stage: formal.stage,
    method: formal.method,
    protocol: formal.protocol,
    streaming: formal.streaming,
    requestDigest: formal.requestDigest,
    connectionMode: formal.connectionMode,
    concurrency: formal.concurrency,
    succeeded: formal.succeeded,
    errorCode: formal.errorCode,
    inputUnits: formal.usage?.inputUnits ?? null,
    outputUnits: formal.usage?.outputUnits ?? null,
    requestBytes: formal.requestBytes,
    responseBytes: formal.responseBytes,
    generationSpeed: formal.usage?.generationSpeed ?? null,
    throughputSpeed: formal.usage?.throughputSpeed ?? null,
    latencyMilliseconds: formal.timing?.latencyMilliseconds ?? null,
    gatewayAvailability: formal.gatewayAvailability,
    totalDurationMilliseconds: formal.timing?.totalDurationMilliseconds ?? 0,
    gatewayProbeId: gatewayProbe?.id ?? null,
    gatewayProbeSucceeded: gatewayProbe?.succeeded ?? null,
    mimicaiProbeId: mimicaiProbe?.id ?? null,
    mimicaiProbeSucceeded: mimicaiProbe?.succeeded ?? null,
    formalUsable: projection.formalUsable,
    comparisonComplete: projection.comparisonComplete,
    planAssociationValid: projection.planAssociationValid,
    requiresGenerationSpeed: projection.requiresGenerationSpeed,
    requiresThroughputSpeed: projection.requiresThroughputSpeed,
    sampleValidity: analysisValidityOf(attribution.validity),
    methodologyVersion: attribution.methodologyVersion,
    plannedLatencyMilliseconds: projection.plannedLatencyMilliseconds,
    plannedGenerationSpeed: projection.plannedGenerationSpeed,
    plannedThroughputSpeed: projection.plannedThroughputSpeed,
    mimicaiServiceLatencyMilliseconds:
      attribution.mimicaiServiceLatencyMilliseconds,
    gatewayEmptyLatencyMilliseconds:
      attribution.gatewayEmptyLatencyMilliseconds,
    gatewayPayloadLatencyMilliseconds:
      attribution.gatewayPayloadLatencyMilliseconds,
    gatewayLatencyMilliseconds: attribution.gatewayLatencyMilliseconds,
    generationSpeedLoss: attribution.generationSpeedLoss,
    throughputSpeedLoss: attribution.throughputSpeedLoss,
    sampleValidityReasons: attribution.validityReasons as unknown as Prisma.InputJsonValue,
    unitReasons: projection.unitReasons as unknown as Prisma.InputJsonValue,
    computedTime: new Date(),
    startedTime: formal.startedTime,
    finishedTime: formal.finishedTime,
  }
}

function measurementsOfObservations(rows: readonly ObservationDetailsRow[]): Prisma.MonitorSampleMeasurementUncheckedCreateInput[] {
  const groups = new Map<string, {
    formal?: ObservationDetailsRow
    gateway?: ObservationDetailsRow
    mimicai?: ObservationDetailsRow
  }>()
  const ungroupedFormal: ObservationDetailsRow[] = []

  for (const row of rows) {
    if (row.monitorId === null) continue
    if (row.comparisonGroupId === null) {
      if (row.phase === 'Monitor') ungroupedFormal.push(row)
      continue
    }
    const group = groups.get(row.comparisonGroupId) ?? {}
    if (row.phase === 'Monitor') group.formal = row
    else if (row.phase === 'Probe' && row.probeEndpoint === 'TargetGateway') group.gateway = row
    else if (row.phase === 'Probe' && row.probeEndpoint === 'MimicaiService') group.mimicai = row
    groups.set(row.comparisonGroupId, group)
  }

  return [
    ...[...groups.values()].flatMap((group) => (
      group.formal === undefined
        ? []
        : [measurementOfGroup(group.formal, group.gateway, group.mimicai)]
    )),
    ...ungroupedFormal.map((formal) => measurementOfGroup(formal, undefined, undefined)),
  ]
}

async function syncGroupChunk(db: Database, comparisonGroupIds: readonly string[]): Promise<number> {
  if (comparisonGroupIds.length === 0) return 0
  const rows = await loadObservationDetails(db, {
    comparisonGroupId: { in: [...comparisonGroupIds] },
    phase: { in: ['Probe', 'Monitor'] },
  })
  const measurements = measurementsOfObservations(rows)
  if (measurements.length === 0) return 0
  await db.$transaction(measurements.map((measurement) => (
    db.monitorSampleMeasurement.upsert({
      where: { id: measurement.id },
      create: measurement,
      update: measurement,
    })
  )))
  return measurements.length
}

async function syncUngroupedFormalObservations(db: Database, observationIds: readonly string[]): Promise<number> {
  if (observationIds.length === 0) return 0
  const rows = await loadObservationDetails(db, {
    id: { in: [...observationIds] },
    monitorId: { not: null },
    phase: 'Monitor',
  })
  const measurements = rows.map((formal) => measurementOfGroup(formal, undefined, undefined))
  if (measurements.length === 0) return 0
  await db.$transaction(measurements.map((measurement) => (
    db.monitorSampleMeasurement.upsert({
      where: { id: measurement.id },
      create: measurement,
      update: measurement,
    })
  )))
  return measurements.length
}

export interface MonitorMeasurementSyncTargets {
  readonly comparisonGroupIds?: readonly string[]
  readonly ungroupedFormalObservationIds?: readonly string[]
}

export async function syncMonitorSampleMeasurements(db: Database, targets: MonitorMeasurementSyncTargets): Promise<number> {
  const groupIds = [...new Set(targets.comparisonGroupIds ?? [])]
  let synced = 0
  for (let offset = 0; offset < groupIds.length; offset += MEASUREMENT_SYNC_CHUNK_SIZE) {
    synced += await syncGroupChunk(
      db,
      groupIds.slice(offset, offset + MEASUREMENT_SYNC_CHUNK_SIZE),
    )
  }
  const observationIds = [...new Set(targets.ungroupedFormalObservationIds ?? [])]
  for (let offset = 0; offset < observationIds.length; offset += MEASUREMENT_SYNC_CHUNK_SIZE) {
    synced += await syncUngroupedFormalObservations(
      db,
      observationIds.slice(offset, offset + MEASUREMENT_SYNC_CHUNK_SIZE),
    )
  }
  return synced
}

export async function reconcileMonitorSampleMeasurements(db: Database, monitorId?: string): Promise<number> {
  let synced = 0

  // 缺失测量必须循环补齐；每轮只带入有界组批次，避免关系加载再次撞上绑定参数上限。
  while (true) {
    const missing = await db.observation.findMany({
      where: {
        monitorId: monitorId ?? { not: null },
        phase: 'Monitor',
        sampleMeasurement: { is: null },
      },
      select: {
        id: true,
        comparisonGroupId: true,
      },
      orderBy: { id: 'asc' },
      take: 500,
    })
    if (missing.length === 0) break
    const chunkSynced = await syncMonitorSampleMeasurements(db, {
      comparisonGroupIds: missing.flatMap((row) => (
        row.comparisonGroupId === null ? [] : [row.comparisonGroupId]
      )),
      ungroupedFormalObservationIds: missing.flatMap((row) => (
        row.comparisonGroupId === null ? [row.id] : []
      )),
    })
    synced += chunkSynced
    if (chunkSynced === 0) break
  }

  // 算法升级后重建旧版本测量；按游标分页，保证每一行在一次校准中最多处理一次。
  let outdatedCursor: string | undefined
  while (true) {
    const outdated = await db.monitorSampleMeasurement.findMany({
      where: {
        ...(monitorId === undefined ? {} : { monitorId }),
        methodologyVersion: { not: DEFAULT_ATTRIBUTION_POLICY.version },
        ...(outdatedCursor === undefined ? {} : { id: { gt: outdatedCursor } }),
      },
      select: {
        id: true,
        comparisonGroupId: true,
      },
      orderBy: { id: 'asc' },
      take: 500,
    })
    if (outdated.length === 0) break
    synced += await syncMonitorSampleMeasurements(db, {
      comparisonGroupIds: outdated.flatMap((row) => (
        row.comparisonGroupId === null ? [] : [row.comparisonGroupId]
      )),
      ungroupedFormalObservationIds: outdated.flatMap((row) => (
        row.comparisonGroupId === null ? [row.id] : []
      )),
    })
    outdatedCursor = outdated.at(-1)?.id
    if (outdatedCursor === undefined) break
  }

  // 缺探测链路可能无法补齐，按游标尝试一次即可，避免同一残缺组无限循环。
  let incompleteCursor: string | undefined
  while (true) {
    const incomplete = await db.monitorSampleMeasurement.findMany({
      where: {
        ...(monitorId === undefined ? {} : { monitorId }),
        comparisonGroupId: { not: null },
        OR: [
          { gatewayProbeId: null },
          { mimicaiProbeId: null },
        ],
        ...(incompleteCursor === undefined ? {} : { id: { gt: incompleteCursor } }),
      },
      select: {
        id: true,
        comparisonGroupId: true,
      },
      orderBy: { id: 'asc' },
      take: 500,
    })
    if (incomplete.length === 0) break
    synced += await syncMonitorSampleMeasurements(db, {
      comparisonGroupIds: incomplete.flatMap((row) => (
        row.comparisonGroupId === null ? [] : [row.comparisonGroupId]
      )),
    })
    incompleteCursor = incomplete.at(-1)?.id
    if (incompleteCursor === undefined) break
  }

  return synced
}
