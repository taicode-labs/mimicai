import {
  ensureExperimentSpec,
  pruneExperimentSpecLineage,
} from '@modules/experiment/persistence'
import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_SELF_TEST_CASSETTE_ID } from './builtin-cassettes'
import { BUILTIN_GATEWAY_ID } from './builtin-gateways'

export const BUILTIN_SELF_TEST_TASK_ID = 'self-test'
const BUILTIN_SELF_TEST_LINEAGE_ID = 'builtin-self-test'

export const builtInTasksSeed = defineStoreSeed<Database>({
  name: 'builtin-tasks',
  environments: ALL_SEED_ENVIRONMENTS,
  deps: ['builtin-cassettes', 'builtin-gateways', 'timing-profiles'],
  async load(db) {
    const [revision, endpoint, profile] = await Promise.all([
      db.datasetRevision.findFirstOrThrow({
        where: { dataset: { name: BUILTIN_SELF_TEST_CASSETTE_ID } },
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
    const experimentInput = {
      gatewayEndpointId: endpoint.id,
      model: 'mimicai-demo',
      prompt: null,
      datasetRevisionId: revision.id,
      timingPresetId: profile.id,
      timingPresetName: profile.name,
      streaming: true,
      concurrency: 4,
      turbo: false,
      requestsPerStage: 20,
      warmupRequests: 1,
      timeoutMs: 120_000,
      expectedLatencyMs: profile.latencyMs,
      expectedLatencyJitter: profile.latencyJitter,
      expectedGenerationSpeed: profile.generationSpeed,
      expectedGenerationSpeedJitter: profile.generationSpeedJitter,
      baselineRequests: 3,
      connectionMode: 'shared-agent' as const,
    }

    await db.$transaction(async (tx) => {
      const spec = await ensureExperimentSpec(tx, experimentInput, {
        lineageId: BUILTIN_SELF_TEST_LINEAGE_ID,
      })
      await tx.testTask.upsert({
        where: { id: BUILTIN_SELF_TEST_TASK_ID },
        update: {
          name: 'MimicAI 自测',
          description: '使用真实 Agent 会话验证 MimicAI 数据面、基础延迟探测与完整报告链路，单次运行约 25 秒。',
          experimentSpecId: spec.id,
          builtIn: true,
          mode: 'manual',
          cron: null,
          enabled: true,
          nextRunTime: null,
        },
        create: {
          id: BUILTIN_SELF_TEST_TASK_ID,
          name: 'MimicAI 自测',
          description: '使用真实 Agent 会话验证 MimicAI 数据面、基础延迟探测与完整报告链路，单次运行约 25 秒。',
          experimentSpecId: spec.id,
          builtIn: true,
          mode: 'manual',
          cron: null,
          enabled: true,
          nextRunTime: null,
        },
      })
      await pruneExperimentSpecLineage(tx, BUILTIN_SELF_TEST_LINEAGE_ID)
    })
  },
})
