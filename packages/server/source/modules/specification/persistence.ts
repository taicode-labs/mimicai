import { SystemError } from '@errors'
import type { Prisma } from '@prisma/generated/client'
import { digestJson } from '@shared/canonical-json'

import {
  type TestSpecificationDefinition,
  TestSpecificationDefinitionSchema,
} from './schema'

type TestSpecificationDelegate = Pick<
  Prisma.TransactionClient['testSpecification'],
  'create' | 'deleteMany' | 'findFirst' | 'findUnique'
>

export type TestSpecificationExecutor = {
  readonly testSpecification: unknown
}

export interface EnsureTestSpecificationOptions {
  readonly lineageId?: string
}

export interface StoredTestSpecification {
  readonly gatewayEndpointId: string
  readonly requestDatasetRevisionId: string | null
  readonly responseSource: 'generated' | 'sample'
  readonly responseSampleId: string | null
  readonly requestConfiguration: unknown
  readonly executionConfiguration: unknown
  readonly measurementConfiguration: unknown
}

function delegateOf(executor: TestSpecificationExecutor): TestSpecificationDelegate {
  return executor.testSpecification as TestSpecificationDelegate
}

export function testSpecificationDigest(definition: TestSpecificationDefinition): string {
  return digestJson({
    schemaVersion: 1,
    ...definition,
  })
}

export function testSpecificationDefinitionOf(
  row: StoredTestSpecification,
): TestSpecificationDefinition {
  const parsed = TestSpecificationDefinitionSchema.safeParse({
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
      '测试规格配置快照不符合当前 schema',
    )
  }
  return parsed.data
}

export async function ensureTestSpecification(executor: TestSpecificationExecutor, definition: TestSpecificationDefinition, options: EnsureTestSpecificationOptions = {}) {
  const delegate = delegateOf(executor)
  const digest = testSpecificationDigest(definition)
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
      testSpecificationLineageDigestKey: {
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

export async function pruneTestSpecificationLineage(executor: TestSpecificationExecutor, lineageId: string): Promise<number> {
  const result = await delegateOf(executor).deleteMany({
    where: {
      lineageId,
      tasks: { none: {} },
      monitors: { none: {} },
      executions: { none: {} },
    },
  })
  return result.count
}
