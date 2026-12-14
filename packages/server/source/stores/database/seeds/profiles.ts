import { defineStoreSeed } from '@taicode/common-server'

import type { Database } from '../types'

const PROFILES = [
  {
    name: 'fast',
    description: '首字 300ms，80 tokens/s，适合观察网关在高吞吐下的转发开销',
    ttftMs: 300,
    tps: 80,
  },
  {
    name: 'balanced',
    description: '首字 800ms，40 tokens/s，默认的通用模拟节奏',
    ttftMs: 800,
    tps: 40,
  },
  {
    name: 'slow',
    description: '首字 1500ms，15 tokens/s，适合观察长尾与超时行为',
    ttftMs: 1500,
    tps: 15,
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
          ttftMs: profile.ttftMs,
          tps: profile.tps,
          ttftJitter: 0,
          tpsJitter: 0,
        },
        create: profile,
      })
    }
  },
})
