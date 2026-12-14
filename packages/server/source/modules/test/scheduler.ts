import { defineService } from '@taicode/common-server'

import { testService } from './service'

const TICK_MS = 5000

export const schedulerService = defineService({
  name: 'scheduler',
  uses: [testService] as const,
  create: (ctx) => {
    let timer: NodeJS.Timeout | null = null
    let ticking = false

    async function tick(): Promise<void> {
      if (ticking) return
      ticking = true
      try {
        await ctx.services.test.processScheduled()
      } catch (error) {
        console.error('[scheduler] tick failed', error)
      } finally {
        ticking = false
      }
    }

    return {
      async start() {
        await tick()
        timer = setInterval(() => { void tick() }, TICK_MS)
        timer.unref()
      },
      async stop() {
        if (timer !== null) clearInterval(timer)
        timer = null
      },
      async dispose() {},
    }
  },
  async init(service) {
    await service.start()
  },
  async dispose(service) {
    await service.stop()
  },
})
