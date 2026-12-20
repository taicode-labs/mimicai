import type { Prisma } from '@prisma/generated/client'

import {
  issuesOf,
  metadataRecord,
} from './facts'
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
      generationDurationMilliseconds: true,
      totalDurationMilliseconds: true,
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
    generationDurationMilliseconds: timing?.generationDurationMilliseconds ?? null,
    issues: issuesOf(row.issues),
  }
  if (row.plan !== null) {
    details.plan = {
      source: row.plan.source,
      requestProtocol: row.plan.requestProtocol,
      expectedResponseProtocol: row.plan.expectedResponseProtocol,
      responseProtocol: row.plan.responseProtocol,
      streaming: row.plan.streaming,
      associationValid: row.plan.associationValid,
      timing: {
        latencyMilliseconds: row.plan.latencyMilliseconds,
        generationSpeed: row.plan.generationSpeed,
        generationDurationMilliseconds: row.plan.generationDurationMilliseconds,
        totalDurationMilliseconds: row.plan.totalDurationMilliseconds,
        inputUnits: row.plan.inputUnits,
        outputUnits: row.plan.outputUnits,
      },
    }
    details.planAssociationValid = row.plan.associationValid
  }
  return Object.keys(details).length === 0 ? null : details
}
