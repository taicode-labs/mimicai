import { defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

const TIMING_PRESETS = [
  {
    name: 'fast',
    description: '50 ms 低延迟与高速生成，适合观察网关在高吞吐下的转发开销',
    latencyMilliseconds: 50,
    generationSpeed: 80,
  },
  {
    name: 'balanced',
    description: '150 ms 延迟与均衡生成节奏，适合作为通用基准',
    latencyMilliseconds: 150,
    generationSpeed: 40,
  },
  {
    name: 'slow',
    description: '300 ms 延迟与较慢生成，适合观察长尾与超时行为',
    latencyMilliseconds: 300,
    generationSpeed: 15,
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
