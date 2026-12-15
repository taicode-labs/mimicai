import { defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

const PROFILES = [
  {
    name: 'fast',
    description: '低延迟、高速生成，适合观察网关在高吞吐下的转发开销',
    latencyMs: 300,
    generationSpeed: 80,
  },
  {
    name: 'balanced',
    description: '均衡的延迟与生成节奏，适合作为通用基准',
    latencyMs: 800,
    generationSpeed: 40,
  },
  {
    name: 'slow',
    description: '较长延迟与较慢生成，适合观察长尾与超时行为',
    latencyMs: 1500,
    generationSpeed: 15,
  },
] as const

export const timingProfilesSeed = defineStoreSeed<Database>({
  name: 'timing-profiles',
  environments: ['development', 'production', 'test'],
  async load(db) {
    for (const profile of PROFILES) {
      await db.timingProfile.upsert({
        where: { name: profile.name },
        update: {
          description: profile.description,
          latencyMs: profile.latencyMs,
          generationSpeed: profile.generationSpeed,
          latencyJitter: 0,
          generationSpeedJitter: 0,
        },
        create: profile,
      })
    }
  },
})
