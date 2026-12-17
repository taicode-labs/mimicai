import {
  ensureExperimentSpecification,
  pruneExperimentSpecificationLineage,
} from '@modules/experiment/persistence'
import { ExperimentSpecificationDefinitionSchema } from '@modules/experiment/schema'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_SELF_TEST_DATASET_NAME } from './builtin-dataset-revisions'
import { BUILTIN_GATEWAY_ID } from './builtin-gateways'

export const BUILTIN_SELF_MONITOR_ID = 'self-monitor'
export const BUILTIN_SELF_MONITOR_NAME = 'MimicAI 自身监控'
const BUILTIN_SELF_MONITOR_LINEAGE_ID = 'builtin-self-monitor'
const BUILTIN_SELF_MONITOR_INTERVAL_MILLISECONDS = 60_000
const BUILTIN_SELF_MONITOR_WINDOW_DAYS = 7
const INITIAL_SAMPLE_DELAY_MILLISECONDS = 1_000

export const builtInMonitorsSeed = defineStoreSeed<Database>({
  name: 'builtin-monitors',
  environments: ALL_SEED_ENVIRONMENTS,
  deps: ['builtin-dataset-revisions', 'builtin-gateways', 'timing-presets'],
  async load(db) {
    const existing = await db.monitor.findUnique({
      where: { id: BUILTIN_SELF_MONITOR_ID },
      select: { id: true },
    })
    if (existing !== null) return

    const [revision, endpoint, timingPreset] = await Promise.all([
      db.datasetRevision.findFirstOrThrow({
        where: { dataset: { name: BUILTIN_SELF_TEST_DATASET_NAME } },
        orderBy: { revisionNumber: 'desc' },
      }),
      db.gatewayEndpoint.findUniqueOrThrow({
        where: {
          gatewayEndpointProtocolKey: {
            gatewayId: BUILTIN_GATEWAY_ID,
            protocol: 'openai-chat',
          },
        },
      }),
      db.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])
    const definition = ExperimentSpecificationDefinitionSchema.parse({
      gatewayEndpointId: endpoint.id,
      datasetRevisionId: revision.id,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
        streaming: true,
      },
      executionConfiguration: {
        concurrency: 1,
        turbo: false,
        requestsPerStage: 1,
        warmupRequests: 0,
        timeoutMilliseconds: 120_000,
        connectionMode: 'shared-agent' as const,
      },
      measurementConfiguration: {
        timingPresetId: timingPreset.id,
        timingPresetName: timingPreset.name,
        expectedLatencyMilliseconds: timingPreset.latencyMilliseconds,
        expectedLatencyJitter: timingPreset.latencyJitter,
        expectedGenerationSpeed: timingPreset.generationSpeed,
        expectedGenerationSpeedJitter: timingPreset.generationSpeedJitter,
        baselineRequests: 100,
        probeRequestsPerBatch: 1,
      },
    })

    const now = new Date()
    const nextSampleTime = new Date(now.getTime() + INITIAL_SAMPLE_DELAY_MILLISECONDS)
    await db.$transaction(async (tx) => {
      const current = await tx.monitor.findUnique({
        where: { id: BUILTIN_SELF_MONITOR_ID },
        select: { id: true },
      })
      if (current !== null) return

      const experimentSpecification = await ensureExperimentSpecification(
        tx,
        definition,
        { lineageId: BUILTIN_SELF_MONITOR_LINEAGE_ID },
      )
      await tx.monitor.create({
        data: {
          id: BUILTIN_SELF_MONITOR_ID,
          name: BUILTIN_SELF_MONITOR_NAME,
          description: '持续监测 MimicAI 内置网关与模拟上游的延迟损失、速度损失和失败率。',
          experimentSpecificationId: experimentSpecification.id,
          enabled: true,
          windowDays: BUILTIN_SELF_MONITOR_WINDOW_DAYS,
          intervalMilliseconds: BUILTIN_SELF_MONITOR_INTERVAL_MILLISECONDS,
          nextSampleTime,
        },
      })
      await tx.monitorScheduleInterval.create({
        data: {
          monitorId: BUILTIN_SELF_MONITOR_ID,
          startTime: now,
          intervalMilliseconds: BUILTIN_SELF_MONITOR_INTERVAL_MILLISECONDS,
        },
      })
      await pruneExperimentSpecificationLineage(tx, BUILTIN_SELF_MONITOR_LINEAGE_ID)
    })
  },
})
