import { monitorService } from '@modules/monitor/service'
import { taskService } from '@modules/task/service'
import { defineService } from '@taicode/common-server'

import { runnerService } from './service'

const TICK_MILLISECONDS = 1000
const CLEANUP_INTERVAL_MILLISECONDS = 3_600_000

export const schedulerService = defineService({
  name: 'scheduler',
  uses: [taskService, runnerService, monitorService] as const,
  create: (ctx) => {
    let timer: NodeJS.Timeout | null = null
    let ticking = false
    let nextCleanupTime = Date.now()

    async function tick(): Promise<void> {
      if (ticking) return
      ticking = true
      try {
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
            const next = task.mode === 'cron' && task.cronExpression !== null
              ? ctx.services.task.nextRunTime(task.cronExpression)
              : null
            await ctx.services.task.advanceScheduledTask(task.id, next)
          }
        } catch (error) {
          console.error('[scheduler] task tick failed', error)
        }

        try {
          await ctx.services.monitor.dispatchDue()
        } catch (error) {
          console.error('[scheduler] monitor tick failed', error)
        }

        if (Date.now() >= nextCleanupTime) {
          nextCleanupTime = Date.now() + CLEANUP_INTERVAL_MILLISECONDS
          try {
            await ctx.services.monitor.cleanupExpired()
          } catch (error) {
            console.error('[scheduler] monitor cleanup failed', error)
          }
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
        timer = setInterval(() => { void tick() }, TICK_MILLISECONDS)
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
