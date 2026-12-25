import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import type {
  ExecutionPlanCoordinator,
} from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import type { InstrumentationService } from '@modules/instrumentation'
import type { ObservationPipeline } from '@modules/observation'
import type { TestSpecificationService } from '@modules/specification'
import type { Database } from '@root/stores/database'
import { describe, expect, it, vi } from 'vitest'

import { createMonitorSampler } from './sampler'

function createSampler(db: Database) {
  return createMonitorSampler({
    db,
    datasets: {} as DatasetRevisionService,
    specifications: {} as TestSpecificationService,
    gateways: {} as GatewayService,
    pipeline: {} as ObservationPipeline,
    instrumentation: {} as InstrumentationService,
    planCoordinator: {} as ExecutionPlanCoordinator,
  })
}

describe('monitor sampler error persistence', () => {
  it('contains database failures while recording a sample error', async () => {
    const databaseFailure = new Error('database is recovering')
    const db = {
      monitor: {
        findUnique: vi.fn().mockRejectedValue(databaseFailure),
      },
    } as unknown as Database
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sampler = createSampler(db)

    try {
      await expect(sampler.recordSampleError(
        'monitor-1',
        new Date('2026-12-25T13:00:00.000Z'),
        true,
        new Error('sample failed'),
      )).resolves.toBeUndefined()
      expect(consoleError).toHaveBeenCalledWith(
        '[monitor] failed to record sample error',
        expect.objectContaining({
          monitorId: 'monitor-1',
          scheduled: true,
          error: databaseFailure,
        }),
      )
    } finally {
      consoleError.mockRestore()
      await sampler.dispose()
    }
  })

  it('persists the sampling gap and error state when the database is available', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T13:00:30.000Z'))
    const scheduledTime = new Date('2026-12-25T13:00:00.000Z')
    const nextSampleTime = new Date('2026-12-25T13:01:00.000Z')
    const monitorGapCreate = vi.fn().mockResolvedValue({})
    const monitorUpdate = vi.fn().mockResolvedValue({})
    const monitorUpdateMany = vi.fn().mockResolvedValue({ count: 1 })
    const db = {
      monitor: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({
            id: 'monitor-1',
            windowDays: 7,
            enabled: true,
            intervalMilliseconds: 60_000,
          })
          .mockResolvedValueOnce({
            enabled: true,
            intervalMilliseconds: 60_000,
            nextSampleTime: scheduledTime,
          }),
        update: monitorUpdate,
        updateMany: monitorUpdateMany,
      },
      monitorGap: {
        findMany: vi.fn().mockResolvedValue([]),
        create: monitorGapCreate,
      },
    } as unknown as Database
    const sampler = createSampler(db)

    try {
      await sampler.recordSampleError(
        'monitor-1',
        scheduledTime,
        true,
        new Error('sample failed'),
      )
      expect(monitorGapCreate).toHaveBeenCalledWith({
        data: {
          monitorId: 'monitor-1',
          startTime: scheduledTime,
          endTime: nextSampleTime,
          reason: 'sampling_error',
          errorCode: 'MONITOR_SAMPLE_FAILED',
        },
      })
      expect(monitorUpdate).toHaveBeenCalledWith({
        where: { id: 'monitor-1' },
        data: {
          lastSampleTime: expect.any(Date),
          lastStatus: 'Error',
          lastErrorCode: 'MONITOR_SAMPLE_FAILED',
          nextSampleTime,
        },
      })
    } finally {
      vi.useRealTimers()
      await sampler.dispose()
    }
  })
})
