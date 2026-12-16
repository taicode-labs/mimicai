import { resolveExecutionPath } from '@modules/execution'
import type { Prisma } from '@prisma/generated/client'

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
  datasetRevision: {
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
  readonly datasetRevision: {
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
}

export function experimentSpecificationViewOf(
  row: ExperimentSpecificationViewSource,
): ExperimentSpecificationView {
  const definition = experimentSpecificationDefinitionOf(row)
  const resolvedPath = resolveExecutionPath(row.gatewayEndpoint.protocol, {
    model: definition.requestConfiguration.model,
    streaming: definition.requestConfiguration.streaming,
    recordedPath: row.datasetRevision?.requestPath ?? null,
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
    datasetRevision: row.datasetRevision === null
      ? null
      : {
          id: row.datasetRevision.id,
          datasetId: row.datasetRevision.dataset.id,
          datasetName: row.datasetRevision.dataset.name,
          revisionNumber: row.datasetRevision.revisionNumber,
          version: row.datasetRevision.version,
          protocol: row.datasetRevision.protocol,
          requestPath: row.datasetRevision.requestPath,
        },
    resolvedPath,
    createdTime: row.createdTime.toISOString(),
  }
}
