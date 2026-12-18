import {
  ensureExperimentSpecification,
  pruneExperimentSpecificationLineage,
} from '@modules/experiment/persistence'
import { ExperimentSpecificationDefinitionSchema } from '@modules/experiment/schema'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_SELF_TEST_DATASET_NAME } from './builtin-dataset-revisions'
import {
  BUILTIN_GATEWAY_ID,
  BUILTIN_UNKNOWN_GATEWAY_ID,
} from './builtin-gateways'

export const BUILTIN_SELF_MONITOR_ID = 'self-monitor'
export const BUILTIN_SELF_MONITOR_NAME = 'MimicAI 自身监控'
export const BUILTIN_UNKNOWN_MONITOR_ID = 'unknown-gateway-monitor'
export const BUILTIN_UNKNOWN_MONITOR_NAME = '未知网关'

const BUILTIN_SELF_MONITOR_LINEAGE_ID = 'builtin-self-monitor'
const BUILTIN_UNKNOWN_MONITOR_LINEAGE_ID = 'builtin-unknown-gateway-monitor'
const BUILTIN_MONITOR_INTERVAL_MILLISECONDS = 60_000
const BUILTIN_MONITOR_WINDOW_DAYS = 7

export const builtInMonitorsSeed = defineStoreSeed<Database>({
  name: 'builtin-monitors',
  environments: ALL_SEED_ENVIRONMENTS,
  deps: ['builtin-dataset-revisions', 'builtin-gateways', 'timing-presets'],
  async load(db) {
    const [revision, selfEndpoint, unknownEndpoint, timingPreset] = await Promise.all([
      db.datasetRevision.findFirstOrThrow({
        where: { dataset: { name: BUILTIN_SELF_TEST_DATASET_NAME } },
        orderBy: { revisionNumber: 'desc' },
      }),
      db.gatewayEndpoint.findUniqueOrThrow({
        where: {
          gatewayEndpointProtocolKey: {
            gatewayId: BUILTIN_GATEWAY_ID,
            protocol: 'openai-chat-completions',
          },
        },
      }),
      db.gatewayEndpoint.findUniqueOrThrow({
        where: {
          gatewayEndpointProtocolKey: {
            gatewayId: BUILTIN_UNKNOWN_GATEWAY_ID,
            protocol: 'openai-chat-completions',
          },
        },
      }),
      db.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])

    const measurement = {
      timingPresetId: timingPreset.id,
      timingPresetName: timingPreset.name,
      expectedLatencyMilliseconds: timingPreset.latencyMilliseconds,
      expectedLatencyJitter: timingPreset.latencyJitter,
      expectedGenerationSpeed: timingPreset.generationSpeed,
      expectedGenerationSpeedJitter: timingPreset.generationSpeedJitter,
    } as const
    const monitors = [
      {
        id: BUILTIN_SELF_MONITOR_ID,
        name: BUILTIN_SELF_MONITOR_NAME,
        description: '持续监测 MimicAI 内置网关与模拟上游的延迟损失、速度损失和失败率。',
        lineageId: BUILTIN_SELF_MONITOR_LINEAGE_ID,
        definition: ExperimentSpecificationDefinitionSchema.parse({
          gatewayEndpointId: selfEndpoint.id,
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
            timeoutMilliseconds: 120_000,
            connectionMode: 'shared-agent' as const,
          },
          measurementConfiguration: {
            ...measurement,
            startupComparisonGroupCount: 100,
          },
        }),
      },
      {
        id: BUILTIN_UNKNOWN_MONITOR_ID,
        name: BUILTIN_UNKNOWN_MONITOR_NAME,
        description: '承接未绑定具体任务或网关的默认请求，并持续验证默认模拟响应链路。',
        lineageId: BUILTIN_UNKNOWN_MONITOR_LINEAGE_ID,
        definition: ExperimentSpecificationDefinitionSchema.parse({
          gatewayEndpointId: unknownEndpoint.id,
          datasetRevisionId: null,
          requestConfiguration: {
            model: 'mimicai-default',
            prompt: 'unknown gateway fallback',
            streaming: true,
          },
          executionConfiguration: {
            concurrency: 1,
            turbo: false,
            requestsPerStage: 1,
            timeoutMilliseconds: 120_000,
            connectionMode: 'shared-agent' as const,
          },
          measurementConfiguration: {
            ...measurement,
            startupComparisonGroupCount: 0,
          },
        }),
      },
    ] as const

    const now = new Date()
    await db.$transaction(async (tx) => {
      for (const monitor of monitors) {
        const current = await tx.monitor.findUnique({
          where: { id: monitor.id },
          select: { id: true, builtIn: true },
        })
        if (current !== null) {
          if (!current.builtIn) {
            await tx.monitor.update({
              where: { id: monitor.id },
              data: { builtIn: true },
            })
          }
          continue
        }

        const experimentSpecification = await ensureExperimentSpecification(
          tx,
          monitor.definition,
          { lineageId: monitor.lineageId },
        )
        await tx.monitor.create({
          data: {
            id: monitor.id,
            name: monitor.name,
            description: monitor.description,
            builtIn: true,
            experimentSpecificationId: experimentSpecification.id,
            enabled: true,
            windowDays: BUILTIN_MONITOR_WINDOW_DAYS,
            intervalMilliseconds: BUILTIN_MONITOR_INTERVAL_MILLISECONDS,
            nextSampleTime: new Date(now.getTime() + 1_000),
          },
        })
        await tx.monitorScheduleInterval.create({
          data: {
            monitorId: monitor.id,
            startTime: now,
            intervalMilliseconds: BUILTIN_MONITOR_INTERVAL_MILLISECONDS,
          },
        })
        await pruneExperimentSpecificationLineage(tx, monitor.lineageId)
      }
    })
  },
})
