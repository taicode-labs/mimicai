import { UserError } from '@errors'
import {
  advanceTaskSchedule,
  nextTaskRunTime,
  resolveTaskSchedule,
  scheduledTaskModes,
} from '@modules/task/schedule-modes'
import { describe, expect, it } from 'vitest'

describe('task schedule mode registry', () => {
  const now = new Date(2026, 11, 17, 8, 5, 0)

  it('declares which modes participate in scheduler polling', () => {
    expect(scheduledTaskModes()).toEqual(['once', 'cron'])
  })

  it('normalizes manual schedules without retaining stale timing fields', () => {
    const result = resolveTaskSchedule({
      mode: 'manual',
      cronExpression: '*/30 * * * *',
      runTime: now,
      enabled: true,
    }, now)

    expect(result).toEqual({
      mode: 'manual',
      cronExpression: null,
      runTime: null,
      enabled: true,
      nextRunTime: null,
    })
  })

  it('runs a one-time schedule once and disables it after dispatch', () => {
    const scheduled = resolveTaskSchedule({
      mode: 'once',
      cronExpression: '*/30 * * * *',
      runTime: now,
      enabled: true,
    }, now)

    expect(scheduled).toEqual({
      mode: 'once',
      cronExpression: null,
      runTime: now,
      enabled: true,
      nextRunTime: now,
    })
    expect(advanceTaskSchedule(scheduled, now)).toEqual({
      mode: 'once',
      cronExpression: null,
      runTime: now,
      enabled: false,
      nextRunTime: null,
    })
  })

  it('normalizes cron schedules and computes the next occurrence from the current cursor', () => {
    const scheduled = resolveTaskSchedule({
      mode: 'cron',
      cronExpression: '  */30 * * * *  ',
      runTime: now,
      enabled: true,
    }, now)

    expect(scheduled.cronExpression).toBe('*/30 * * * *')
    expect(scheduled.runTime).toBeNull()
    expect(scheduled.nextRunTime).not.toBeNull()
    expect(scheduled.nextRunTime?.getMinutes()).toBe(30)
    expect(scheduled.nextRunTime?.getSeconds()).toBe(0)
    expect(nextTaskRunTime(scheduled, now)?.getMinutes()).toBe(30)
    expect(advanceTaskSchedule(scheduled, now).nextRunTime?.getMinutes()).toBe(30)
  })

  it('rejects missing or malformed cron expressions through the registered definition', () => {
    for (const cronExpression of [null, 'not cron']) {
      try {
        resolveTaskSchedule({
          mode: 'cron',
          cronExpression,
          runTime: null,
          enabled: true,
        }, now)
        throw new Error('expected cron validation to fail')
      } catch (error) {
        expect(UserError.is(error)).toBe(true)
        if (UserError.is(error)) expect(error.type).toBe('INVALID_CRON')
      }
    }
  })

  it('fails loudly when a mode has no registered definition', () => {
    expect(() => resolveTaskSchedule({
      mode: 'webhook' as never,
      cronExpression: null,
      runTime: null,
      enabled: true,
    }, now)).toThrow('未注册任务调度方式：webhook')
  })
})
