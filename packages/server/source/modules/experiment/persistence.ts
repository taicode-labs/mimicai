import type { Prisma } from '@prisma/generated/client'

import { digestJson } from '../simulation'
import type { ExperimentSpecInput } from './schema'

type ExperimentSpecDelegate = Pick<
  Prisma.TransactionClient['experimentSpec'],
  'create' | 'deleteMany' | 'findFirst' | 'findUnique'
>

export type ExperimentSpecExecutor = {
  readonly experimentSpec: unknown
}

export interface EnsureExperimentSpecOptions {
  readonly lineageId?: string
}

export function experimentSpecDigest(input: ExperimentSpecInput): string {
  return digestJson({
    schemaVersion: 1,
    gatewayEndpointId: input.gatewayEndpointId,
    model: input.model,
    prompt: input.prompt,
    datasetRevisionId: input.datasetRevisionId,
    timingPresetId: input.timingPresetId,
    streaming: input.streaming,
    concurrency: input.concurrency,
    turbo: input.turbo,
    requestsPerStage: input.requestsPerStage,
    warmupRequests: input.warmupRequests,
    timeoutMs: input.timeoutMs,
    expectedLatencyMs: input.expectedLatencyMs,
    expectedLatencyJitter: input.expectedLatencyJitter,
    expectedGenerationSpeed: input.expectedGenerationSpeed,
    expectedGenerationSpeedJitter: input.expectedGenerationSpeedJitter,
    baselineRequests: input.baselineRequests,
    connectionMode: input.connectionMode,
  })
}

function delegateOf(executor: ExperimentSpecExecutor): ExperimentSpecDelegate {
  return executor.experimentSpec as ExperimentSpecDelegate
}

export async function ensureExperimentSpec(executor: ExperimentSpecExecutor, input: ExperimentSpecInput, options: EnsureExperimentSpecOptions = {}) {
  const delegate = delegateOf(executor)
  const digest = experimentSpecDigest(input)
  const data = { ...input, digest }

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
      experimentSpecLineageDigestKey: {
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

export async function pruneExperimentSpecLineage(executor: ExperimentSpecExecutor, lineageId: string): Promise<number> {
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
