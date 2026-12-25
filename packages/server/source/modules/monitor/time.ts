import { UserError } from '@errors'
import type { Database } from '@root/stores/database'

export const GAP_REASON = {
  serviceRestart: 'service_restart',
  scheduleReconciled: 'schedule_reconciled',
  targetUnavailable: 'target_unavailable',
  samplingError: 'sampling_error',
  samplingOverrun: 'sampling_overrun',
} as const

export interface ScheduleIntervalFact {
  readonly startTime: Date
  readonly endTime: Date | null
  readonly intervalMilliseconds: number
}

export interface NextSchedule {
  readonly currentCursor: Date
  readonly intervalMilliseconds: number
  readonly nextSampleTime: Date | null
}

export type MonitorRevisionClient = Pick<Database, 'monitor'>
export type MonitorGapClient = Pick<Database, 'monitorGap' | 'monitor'>

export function errorCode(error: unknown): string {
  if (UserError.is(error)) return error.type
  return 'MONITOR_TARGET_UNAVAILABLE'
}

export function sampleErrorCode(error: unknown): string {
  if (UserError.is(error)) return error.type
  return 'MONITOR_SAMPLE_FAILED'
}

export function nextGridTime(previous: Date, now: Date, intervalMilliseconds: number): Date {
  const previousMilliseconds = previous.getTime()
  const nowMilliseconds = now.getTime()
  if (nowMilliseconds < previousMilliseconds + intervalMilliseconds) {
    return new Date(previousMilliseconds + intervalMilliseconds)
  }
  const skipped = Math.floor((nowMilliseconds - previousMilliseconds) / intervalMilliseconds) + 1
  return new Date(previousMilliseconds + skipped * intervalMilliseconds)
}

export async function markMonitorAnalysisChanged(client: MonitorRevisionClient, monitorId: string): Promise<void> {
  await client.monitor.updateMany({
    where: { id: monitorId },
    data: { analysisSourceRevision: { increment: 1 } },
  })
}

function positiveModulo(value: number, divisor: number): number {
  const remainder = value % divisor
  return remainder < 0 ? remainder + divisor : remainder
}

export function nextTimeAtPhase(now: Date, phase: number, intervalMilliseconds: number): Date {
  const currentPhase = positiveModulo(now.getTime(), intervalMilliseconds)
  let delta = positiveModulo(phase, intervalMilliseconds) - currentPhase
  if (delta <= 0) delta += intervalMilliseconds
  return new Date(now.getTime() + delta)
}

/**
 * Maps a monitor onto a stable phase within its sampling interval. The phase
 * depends only on the monitor ID and interval, not on startup time.
 */
export function staggeredNextSampleTime(now: Date, monitorId: string, intervalMilliseconds: number): Date {
  let hash = 2166136261
  for (let index = 0; index < monitorId.length; index += 1) {
    hash ^= monitorId.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return nextTimeAtPhase(now, (hash >>> 0) % intervalMilliseconds, intervalMilliseconds)
}

export function expectedScheduledSlots(intervals: readonly ScheduleIntervalFact[], windowStart: Date, windowEnd: Date): number {
  const windowStartMilliseconds = windowStart.getTime()
  const windowEndExclusiveMilliseconds = windowEnd.getTime() + 1
  let total = 0

  for (const interval of intervals) {
    if (interval.intervalMilliseconds <= 0) continue
    const intervalStart = interval.startTime.getTime()
    const activeStart = Math.max(windowStartMilliseconds, intervalStart)
    const upperExclusive = interval.endTime === null
      ? windowEndExclusiveMilliseconds
      : Math.min(windowEndExclusiveMilliseconds, interval.endTime.getTime())
    if (upperExclusive <= activeStart) continue

    const firstIndex = Math.max(
      0,
      Math.ceil((activeStart - intervalStart) / interval.intervalMilliseconds),
    )
    const firstSlot = intervalStart + firstIndex * interval.intervalMilliseconds
    if (firstSlot >= upperExclusive) continue
    total += Math.floor((upperExclusive - 1 - firstSlot) / interval.intervalMilliseconds) + 1
  }

  return total
}

export async function recordMonitorGap(client: MonitorGapClient, monitorId: string, startTime: Date, endTime: Date, reason: string, code: string | null = null): Promise<void> {
  if (endTime.getTime() <= startTime.getTime()) return
  const overlapping = await client.monitorGap.findMany({
    where: {
      monitorId,
      reason,
      errorCode: code,
      startTime: { lte: endTime },
      endTime: { gte: startTime },
    },
    orderBy: { startTime: 'asc' },
  })
  if (overlapping.length === 0) {
    await client.monitorGap.create({
      data: {
        monitorId,
        startTime,
        endTime,
        reason,
        errorCode: code,
      },
    })
    await markMonitorAnalysisChanged(client, monitorId)
    return
  }

  const first = overlapping[0]
  if (first === undefined) return
  const mergedStart = new Date(Math.min(
    startTime.getTime(),
    ...overlapping.map((row) => row.startTime.getTime()),
  ))
  const mergedEnd = new Date(Math.max(
    endTime.getTime(),
    ...overlapping.map((row) => row.endTime.getTime()),
  ))
  await client.monitorGap.update({
    where: { id: first.id },
    data: { startTime: mergedStart, endTime: mergedEnd },
  })
  const duplicateIds = overlapping.slice(1).map((row) => row.id)
  if (duplicateIds.length > 0) {
    await client.monitorGap.deleteMany({
      where: { id: { in: duplicateIds } },
    })
  }
  await markMonitorAnalysisChanged(client, monitorId)
}
