import { defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

const TIMING_PRESETS = [
  {
    name: 'fast',
    description: '3 秒延迟与 300 tokens/s 生成速度，适合观察低延迟、高吞吐下的网关转发开销',
    latencyMilliseconds: 3_000,
    generationSpeed: 300,
  },
  {
    name: 'balanced',
    description: '10 秒延迟与 150 tokens/s 生成速度，适合作为通用测试基准',
    latencyMilliseconds: 10_000,
    generationSpeed: 150,
  },
  {
    name: 'slow',
    description: '20 秒延迟与 50 tokens/s 生成速度，适合观察长响应、长尾与超时行为',
    latencyMilliseconds: 20_000,
    generationSpeed: 50,
  },
] as const

export const timingPresetsSeed = defineStoreSeed<Database>({
  name: 'timing-presets',
  environments: ['development', 'production', 'test'],
  async load(db) {
    for (const timingPreset of TIMING_PRESETS) {
      await db.timingPreset.upsert({
        where: { name: timingPreset.name },
        update: {
          description: timingPreset.description,
          latencyMilliseconds: timingPreset.latencyMilliseconds,
          generationSpeed: timingPreset.generationSpeed,
          latencyJitter: 0,
          generationSpeedJitter: 0,
        },
        create: timingPreset,
      })
    }
  },
})
