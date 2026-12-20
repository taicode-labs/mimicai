import { resolveExecutionPath } from '@modules/execution'
import type { Prisma } from '@prisma/generated/client'
import { formatSseEvents } from '@shared/sse'
import type { SseEvent } from '@shared/types'
import { normalizeUsage } from '@shared/usage'

import { experimentSpecificationDefinitionOf, type StoredExperimentSpecification } from './persistence'
import type { ExperimentSpecificationView } from './schema'

export const experimentSpecificationViewInclude = {
  gatewayEndpoint: {
    select: {
      id: true,
      protocol: true,
      gateway: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  requestDatasetRevision: {
    select: {
      id: true,
      revisionNumber: true,
      protocol: true,
      requestPath: true,
      version: true,
      dataset: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  responseSample: {
    select: {
      id: true,
      statusCode: true,
      body: true,
      stream: true,
      usage: true,
      entry: {
        select: {
          sequence: true,
          requestPath: true,
          revision: {
            select: {
              id: true,
              protocol: true,
              version: true,
              dataset: {
                select: { name: true },
              },
            },
          },
        },
      },
    },
  },
} as const satisfies Prisma.ExperimentSpecificationInclude

export interface ExperimentSpecificationViewSource extends StoredExperimentSpecification {
  readonly id: string
  readonly lineageId: string
  readonly digest: string
  readonly version: number
  readonly createdTime: Date
  readonly gatewayEndpoint: {
    readonly id: string
    readonly protocol: string
    readonly gateway: {
      readonly id: string
      readonly name: string
    }
  }
  readonly requestDatasetRevision: {
    readonly id: string
    readonly revisionNumber: number
    readonly protocol: string
    readonly requestPath: string | null
    readonly version: string
    readonly dataset: {
      readonly id: string
      readonly name: string
    }
  } | null
  readonly responseSample: {
    readonly id: string
    readonly statusCode: number
    readonly body: Prisma.JsonValue | null
    readonly stream: Prisma.JsonValue | null
    readonly usage: Prisma.JsonValue | null
    readonly entry: {
      readonly sequence: number
      readonly requestPath: string
      readonly revision: {
        readonly id: string
        readonly protocol: string
        readonly version: string
        readonly dataset: { readonly name: string }
      }
    }
  } | null
}

function responseBytesOf(body: Prisma.JsonValue | null, stream: Prisma.JsonValue | null): number {
  if (Array.isArray(stream)) {
    return Buffer.byteLength(
      (stream as unknown as SseEvent[]).map((event) => formatSseEvents(event)).join(''),
      'utf8',
    )
  }
  const payload = typeof body === 'string'
    ? body
    : JSON.stringify(body ?? null)
  return Buffer.byteLength(payload, 'utf8')
}

export function experimentSpecificationViewOf(
  row: ExperimentSpecificationViewSource,
): ExperimentSpecificationView {
  const definition = experimentSpecificationDefinitionOf(row)
  const resolvedPath = resolveExecutionPath(row.gatewayEndpoint.protocol, {
    model: definition.requestConfiguration.model,
    streaming: true,
    recordedPath: row.requestDatasetRevision?.requestPath ?? null,
  })
  return {
    id: row.id,
    lineageId: row.lineageId,
    digest: row.digest,
    version: row.version,
    requestConfiguration: definition.requestConfiguration,
    executionConfiguration: definition.executionConfiguration,
    measurementConfiguration: definition.measurementConfiguration,
    gatewayEndpoint: {
      id: row.gatewayEndpoint.id,
      gatewayId: row.gatewayEndpoint.gateway.id,
      gatewayName: row.gatewayEndpoint.gateway.name,
      protocol: row.gatewayEndpoint.protocol,
    },
    requestDatasetRevision: row.requestDatasetRevision === null
      ? null
      : {
          id: row.requestDatasetRevision.id,
          datasetId: row.requestDatasetRevision.dataset.id,
          datasetName: row.requestDatasetRevision.dataset.name,
          revisionNumber: row.requestDatasetRevision.revisionNumber,
          version: row.requestDatasetRevision.version,
          protocol: row.requestDatasetRevision.protocol,
          requestPath: row.requestDatasetRevision.requestPath,
        },
    responseSource: definition.responseSource,
    responseSample: row.responseSample === null
      ? null
      : {
          id: row.responseSample.id,
          datasetRevisionId: row.responseSample.entry.revision.id,
          datasetName: row.responseSample.entry.revision.dataset.name,
          datasetVersion: row.responseSample.entry.revision.version,
          protocol: row.responseSample.entry.revision.protocol,
          sequence: row.responseSample.entry.sequence,
          requestPath: row.responseSample.entry.requestPath,
          responseStatus: row.responseSample.statusCode,
          streaming: row.responseSample.stream !== null,
          responseBytes: responseBytesOf(row.responseSample.body, row.responseSample.stream),
          outputUnits: normalizeUsage(row.responseSample.usage)?.outputUnits ?? null,
        },
    resolvedPath,
    createdTime: row.createdTime.toISOString(),
  }
}
