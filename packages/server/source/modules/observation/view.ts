import type { Prisma } from '@prisma/generated/client'

import {
  issuesOf,
  metadataRecord,
} from './facts'
import {
  observationGenerationDurationMilliseconds,
  observationPlanTiming,
} from './metrics'
import { probePurposeOf } from './probe-purpose'

export const observationDetailsInclude = {
  timing: true,
  usage: true,
  comparisonGroup: {
    select: {
      purpose: true,
    },
  },
  issues: {
    orderBy: { sequence: 'asc' },
    select: {
      code: true,
      severity: true,
      message: true,
    },
  },
  plan: {
    select: {
      source: true,
      requestProtocol: true,
      expectedResponseProtocol: true,
      responseProtocol: true,
      streaming: true,
      associationValid: true,
      latencyMilliseconds: true,
      generationSpeed: true,
      inputUnits: true,
      outputUnits: true,
    },
  },
} as const satisfies Prisma.ObservationInclude

export type ObservationDetailsRow = Prisma.ObservationGetPayload<{
  include: typeof observationDetailsInclude
}>

export function observationApiDetails(
  row: ObservationDetailsRow,
): Record<string, unknown> | null {
  const metadata = metadataRecord(row.metadata)
  const timing = row.timing
  const details: Record<string, unknown> = {
    ...metadata,
    comparisonGroupId: row.comparisonGroupId,
    contextDigest: row.contextDigest,
    probePurpose: probePurposeOf(row),
    probeEndpoint: row.probeEndpoint,
    latencySource: timing?.latencySource ?? null,
    totalDurationMilliseconds: timing?.totalDurationMilliseconds ?? null,
    firstByteMilliseconds: timing?.firstByteMilliseconds ?? null,
    firstContentMilliseconds: timing?.firstContentMilliseconds ?? null,
    lastChunkMilliseconds: timing?.lastChunkMilliseconds ?? null,
    responseHeadersMilliseconds: timing?.responseHeadersMilliseconds ?? null,
    generationDurationMilliseconds: timing === null || timing === undefined
      ? null
      : observationGenerationDurationMilliseconds({
          streaming: row.streaming,
          latencySource: timing.latencySource,
          firstByteMilliseconds: timing.firstByteMilliseconds,
          firstContentMilliseconds: timing.firstContentMilliseconds,
          totalDurationMilliseconds: timing.totalDurationMilliseconds,
        }),
    issues: issuesOf(row.issues),
  }
  if (row.plan !== null) {
    const planTiming = observationPlanTiming(row.plan)
    details.plan = {
      source: row.plan.source,
      requestProtocol: row.plan.requestProtocol,
      expectedResponseProtocol: row.plan.expectedResponseProtocol,
      responseProtocol: row.plan.responseProtocol,
      streaming: row.plan.streaming,
      associationValid: row.plan.associationValid,
      timing: {
        latencyMilliseconds: planTiming.latencyMilliseconds,
        generationSpeed: planTiming.generationSpeed,
        generationDurationMilliseconds: planTiming.generationDurationMilliseconds,
        totalDurationMilliseconds: planTiming.totalDurationMilliseconds,
        inputUnits: planTiming.inputUnits,
        outputUnits: planTiming.outputUnits,
      },
    }
    details.planAssociationValid = row.plan.associationValid
  }
  if (row.usage !== null) {
    details.usage = {
      rawUsage: row.usage.rawUsage,
      inputUnits: row.usage.inputUnits,
      outputUnits: row.usage.outputUnits,
      inputUnitsSource: row.usage.inputUnitsSource.toLowerCase(),
      outputUnitsSource: row.usage.outputUnitsSource.toLowerCase(),
    }
  }
  return Object.keys(details).length === 0 ? null : details
}
