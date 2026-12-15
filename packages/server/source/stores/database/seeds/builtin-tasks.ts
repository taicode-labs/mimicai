import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_SELF_TEST_CASSETTE_ID } from './builtin-cassettes'
import { BUILTIN_GATEWAY_ID } from './builtin-gateways'

export const BUILTIN_SELF_TEST_TASK_ID = 'self-test'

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
    const data = {
      name: 'MimicAI 自测',
      description: '使用真实 Agent 会话验证 MimicAI 数据面、基础延迟探测与完整报告链路，单次运行约 25 秒。',
      gatewayEndpointId: endpoint.id,
      builtIn: true,
      model: 'mimicai-demo',
      prompt: null,
      datasetRevisionId: revision.id,
      timingPresetId: profile.id,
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
      mode: 'manual' as const,
      cron: null,
      enabled: true,
      nextRunTime: null,
    }

    await db.testTask.upsert({
      where: { id: BUILTIN_SELF_TEST_TASK_ID },
      update: data,
      create: {
        id: BUILTIN_SELF_TEST_TASK_ID,
        ...data,
      },
    })
  },
})
