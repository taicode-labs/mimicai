import { SystemError } from '@errors'
import type { Prisma } from '@prisma/generated/client'
import { digestJson } from '@shared/canonical-json'

import {
  type ExperimentSpecificationDefinition,
  ExperimentSpecificationDefinitionSchema,
} from './schema'

type ExperimentSpecificationDelegate = Pick<
  Prisma.TransactionClient['experimentSpecification'],
  'create' | 'deleteMany' | 'findFirst' | 'findUnique'
>

export type ExperimentSpecificationExecutor = {
  readonly experimentSpecification: unknown
}

export interface EnsureExperimentSpecificationOptions {
  readonly lineageId?: string
}

export interface StoredExperimentSpecification {
  readonly gatewayEndpointId: string
  readonly requestDatasetRevisionId: string | null
  readonly responseSource: 'generated' | 'sample'
  readonly responseSampleId: string | null
  readonly requestConfiguration: unknown
  readonly executionConfiguration: unknown
  readonly measurementConfiguration: unknown
}

function delegateOf(executor: ExperimentSpecificationExecutor): ExperimentSpecificationDelegate {
  return executor.experimentSpecification as ExperimentSpecificationDelegate
}

export function experimentSpecificationDigest(definition: ExperimentSpecificationDefinition): string {
  return digestJson({
    schemaVersion: 1,
    ...definition,
  })
}

export function experimentSpecificationDefinitionOf(
  row: StoredExperimentSpecification,
): ExperimentSpecificationDefinition {
  const parsed = ExperimentSpecificationDefinitionSchema.safeParse({
    gatewayEndpointId: row.gatewayEndpointId,
    requestDatasetRevisionId: row.requestDatasetRevisionId,
    responseSource: row.responseSource,
    responseSampleId: row.responseSampleId,
    requestConfiguration: row.requestConfiguration,
    executionConfiguration: row.executionConfiguration,
    measurementConfiguration: row.measurementConfiguration,
  })
  if (!parsed.success) {
    throw new SystemError(
      'UNKNOWN_ERROR',
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      '实验规格配置快照不符合当前 schema',
    )
  }
  return parsed.data
}

export async function ensureExperimentSpecification(executor: ExperimentSpecificationExecutor, definition: ExperimentSpecificationDefinition, options: EnsureExperimentSpecificationOptions = {}) {
  const delegate = delegateOf(executor)
  const digest = experimentSpecificationDigest(definition)
  const data = {
    ...definition,
    digest,
  }

  if (options.lineageId === undefined) {
    return delegate.create({
      data: {
        ...data,
        version: 1,
      },
    })
  }

  const existing = await delegate.findUnique({
    where: {
      experimentSpecificationLineageDigestKey: {
        lineageId: options.lineageId,
        digest,
      },
    },
  })
  if (existing !== null) return existing

  const latest = await delegate.findFirst({
    where: { lineageId: options.lineageId },
    orderBy: { version: 'desc' },
    select: { version: true },
  })
  return delegate.create({
    data: {
      ...data,
      lineageId: options.lineageId,
      version: (latest?.version ?? 0) + 1,
    },
  })
}

export async function pruneExperimentSpecificationLineage(executor: ExperimentSpecificationExecutor, lineageId: string): Promise<number> {
  const result = await delegateOf(executor).deleteMany({
    where: {
      lineageId,
      tasks: { none: {} },
      monitors: { none: {} },
      runs: { none: {} },
    },
  })
  return result.count
}
