import {
  ensureExperimentSpecification,
  pruneExperimentSpecificationLineage,
} from '@modules/experiment/persistence'
import {
  DEFAULT_STARTUP_COMPARISON_GROUP_COUNT,
  ExperimentSpecificationDefinitionSchema,
} from '@modules/experiment/schema'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_SELF_TEST_DATASET_NAME } from './builtin-dataset-revisions'
import { BUILTIN_GATEWAY_ID } from './builtin-gateways'

export const BUILTIN_SELF_TEST_TASK_ID = 'self-test'
const BUILTIN_SELF_TEST_LINEAGE_ID = 'builtin-self-test'

export const builtInTasksSeed = defineStoreSeed<Database>({
  name: 'builtin-tasks',
  environments: ALL_SEED_ENVIRONMENTS,
  deps: ['builtin-dataset-revisions', 'builtin-gateways', 'timing-presets'],
  async load(db) {
    const [revision, endpoint, timingPreset] = await Promise.all([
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
      db.timingPreset.findUniqueOrThrow({ where: { name: 'fast' } }),
    ])
    const responseSample = await db.datasetResponse.findFirstOrThrow({
      where: { entry: { revisionId: revision.id } },
    })
    const definition = ExperimentSpecificationDefinitionSchema.parse({
      gatewayEndpointId: endpoint.id,
      requestDatasetRevisionId: revision.id,
      responseSource: 'sample',
      responseSampleId: responseSample.id,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
      },
      executionConfiguration: {
        concurrency: 4,
        turbo: false,
        requestsPerStage: 20,
        timeoutMilliseconds: 120_000,
        connectionMode: 'fresh-connection' as const,
      },
      measurementConfiguration: {
        timingPresetId: timingPreset.id,
        timingPresetName: timingPreset.name,
        expectedLatencyMilliseconds: timingPreset.latencyMilliseconds,
        expectedLatencyJitter: timingPreset.latencyJitter,
        expectedGenerationSpeed: timingPreset.generationSpeed,
        expectedGenerationSpeedJitter: timingPreset.generationSpeedJitter,
        startupComparisonGroupCount: DEFAULT_STARTUP_COMPARISON_GROUP_COUNT,
      },
    })

    await db.$transaction(async (tx) => {
      const experimentSpecification = await ensureExperimentSpecification(
        tx,
        definition,
        { lineageId: BUILTIN_SELF_TEST_LINEAGE_ID },
      )
      await tx.testTask.upsert({
        where: { id: BUILTIN_SELF_TEST_TASK_ID },
        update: {
          name: 'MimicAI 内置自测',
          description: '使用真实 Agent 会话验证 MimicAI 数据面、批前双探测与完整报告链路，单次运行约 35 秒。',
          experimentSpecificationId: experimentSpecification.id,
          builtIn: true,
          mode: 'manual',
          cronExpression: null,
          enabled: true,
          nextRunTime: null,
        },
        create: {
          id: BUILTIN_SELF_TEST_TASK_ID,
          name: 'MimicAI 内置自测',
          description: '使用真实 Agent 会话验证 MimicAI 数据面、批前双探测与完整报告链路，单次运行约 35 秒。',
          experimentSpecificationId: experimentSpecification.id,
          builtIn: true,
          mode: 'manual',
          cronExpression: null,
          enabled: true,
          nextRunTime: null,
        },
      })
      await pruneExperimentSpecificationLineage(tx, BUILTIN_SELF_TEST_LINEAGE_ID)
    })
  },
})
