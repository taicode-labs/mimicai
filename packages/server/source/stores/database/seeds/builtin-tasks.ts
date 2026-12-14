import { ALL_SEED_ENVIRONMENTS, defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'
import { BUILTIN_GATEWAY_ID } from './builtin-gateways'

export const BUILTIN_SELF_TEST_TASK_ID = 'self-test'

export const builtInTasksSeed = defineStoreSeed<Database>({
  name: 'builtin-tasks',
  environments: ALL_SEED_ENVIRONMENTS,
  deps: ['builtin-cassettes', 'builtin-gateways', 'timing-profiles'],
  async load(db) {
    const data = {
      name: 'MimicAI 自测',
      description: '验证 MimicAI 数据面、基础延迟探测与自测报告链路。',
      gatewayId: BUILTIN_GATEWAY_ID,
      builtIn: true,
      protocol: 'openai-chat',
      protocolConfig: {},
      model: 'mimicai-demo',
      path: '/v1/chat/completions',
      prompt: null,
      cassetteName: 'openai-chat-tiny',
      profileName: 'fast',
      streaming: true,
      concurrency: 2,
      totalRequests: 4,
      warmupRequests: 1,
      timeoutMs: 120_000,
      expectedLatencyMs: 300,
      expectedGenerationSpeed: 80,
      baselineRequests: 2,
      mode: 'manual',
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
