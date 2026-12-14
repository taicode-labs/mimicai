import { taskService } from '@modules/task/service'
import { defineService } from '@taicode/common-server'

import { runnerService } from './service'

const TICK_MS = 5000

export const schedulerService = defineService({
  name: 'scheduler',
  uses: [taskService, runnerService] as const,
  create: (ctx) => {
    let timer: NodeJS.Timeout | null = null
    let ticking = false

    async function tick(): Promise<void> {
      if (ticking) return
      ticking = true
      try {
        const dueTasks = await ctx.services.task.listDueTasks()
        for (const task of dueTasks) {
          if (await ctx.services.task.busy(task.id)) continue
          try {
            await ctx.services.runner.startTask(task, 'schedule')
          } catch (error) {
            console.error('[scheduler] failed to start task', { taskId: task.id, error })
            continue
          }
          const next = task.mode === 'cron' && task.cron !== null
            ? ctx.services.task.nextRunTime(task.cron)
            : null
          await ctx.services.task.advanceScheduledTask(task.id, next)
        }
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
    }
  },
  async init(service) {
    await service.start()
  },
  async dispose(service) {
    await service.stop()
  },
})
