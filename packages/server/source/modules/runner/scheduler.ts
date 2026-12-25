import { monitorService } from '@modules/monitor/service'
import { taskService } from '@modules/task/service'
import { defineService } from '@taicode/common-server'

import { runnerService } from './service'

const TICK_MILLISECONDS = 1000
const CLEANUP_INTERVAL_MILLISECONDS = 3_600_000
const ANALYSIS_REFRESH_INTERVAL_MILLISECONDS = 15_000
const STARTUP_DELAY_MILLISECONDS = 1000

export const schedulerService = defineService({
  name: 'scheduler',
  uses: [taskService, runnerService, monitorService] as const,
  create: (ctx) => {
    let timer: NodeJS.Timeout | null = null
    let startupTimer: NodeJS.Timeout | null = null
    let ticking = false
    let nextCleanupTime = Date.now()
    let nextAnalysisRefreshTime = Date.now()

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
            await ctx.services.task.advanceScheduledTask(task)
          }
        } catch (error) {
          console.error('[scheduler] task tick failed', error)
        }

        try {
          await ctx.services.monitor.dispatchDue()
        } catch (error) {
          console.error('[scheduler] monitor tick failed', error)
        }

        if (Date.now() >= nextAnalysisRefreshTime) {
          nextAnalysisRefreshTime = Date.now() + ANALYSIS_REFRESH_INTERVAL_MILLISECONDS
          try {
            await ctx.services.monitor.refreshAnalysis()
          } catch (error) {
            console.error('[scheduler] monitor analysis refresh failed', error)
          }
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
      start() {
        if (timer !== null || startupTimer !== null) return
        // 首次调度必须晚于 HTTP 监听，否则自测监控会在服务尚不可达时发出首批请求。
        startupTimer = setTimeout(() => {
          startupTimer = null
          void tick()
          timer = setInterval(() => { void tick() }, TICK_MILLISECONDS)
          timer.unref()
        }, STARTUP_DELAY_MILLISECONDS)
        startupTimer.unref()
      },
      stop() {
        if (startupTimer !== null) clearTimeout(startupTimer)
        startupTimer = null
        if (timer !== null) clearInterval(timer)
        timer = null
      },
    }
  },
  async init(service) {
    service.start()
  },
  async dispose(service) {
    await service.stop()
  },
})
