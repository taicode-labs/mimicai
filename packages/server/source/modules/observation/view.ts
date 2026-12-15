import type { Prisma } from '@prisma/generated/client'

import {
  issuesOf,
  metadataRecord,
} from './facts'

interface ObservationViewRow {
  readonly latencySource: string | null
  readonly totalDurationMs: number
  readonly firstByteMs: number | null
  readonly firstContentMs: number | null
  readonly lastChunkMs: number | null
  readonly responseHeadersMs: number | null
  readonly generationDurationMs: number | null
  readonly issues: Prisma.JsonValue
  readonly metadata: Prisma.JsonValue | null
  readonly contextDigest: string
  readonly planProtocol: string | null
  readonly planStreaming: boolean | null
  readonly planAssociationValid: boolean | null
  readonly planTiming: Prisma.JsonValue | null
}

export function observationApiDetails(
  row: ObservationViewRow,
): Record<string, unknown> | null {
  const metadata = metadataRecord(row.metadata)
  const details: Record<string, unknown> = {
    ...metadata,
    contextDigest: row.contextDigest,
    latencySource: row.latencySource,
    totalDurationMs: row.totalDurationMs,
    firstByteMs: row.firstByteMs,
    firstContentMs: row.firstContentMs,
    lastChunkMs: row.lastChunkMs,
    responseHeadersMs: row.responseHeadersMs,
    generationDurationMs: row.generationDurationMs,
    issues: issuesOf(row.issues),
  }
  if (row.planProtocol !== null && row.planStreaming !== null && row.planTiming !== null) {
    details.plan = {
      protocol: row.planProtocol,
      streaming: row.planStreaming,
      associationValid: row.planAssociationValid ?? false,
      timing: row.planTiming,
    }
    details.planAssociationValid = row.planAssociationValid ?? false
  }
  return Object.keys(details).length === 0 ? null : details
}
