import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

import {
  loadRunListSnapshots,
  type RunListSnapshotSource,
} from './projection'

const executionConfiguration = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 1,
  timeoutMilliseconds: 30_000,
  connectionMode: 'fresh-connection',
} as const

function runSource(id: string): RunListSnapshotSource {
  return {
    id,
    status: 'Success',
    finishedTime: new Date('2026-12-22T00:00:00.000Z'),
    experimentSpecification: { executionConfiguration },
  }
}

describe('run list snapshots', () => {
  it('batches twenty runs into one fact query and reuses immutable snapshots', async () => {
    let observationQueries = 0
    let instrumentQueries = 0
    const db = {
      observation: {
        groupBy: async () => [],
        findMany: async () => {
          observationQueries += 1
          return []
        },
      },
      instrumentSample: {
        groupBy: async () => [],
        findMany: async () => {
          instrumentQueries += 1
          return []
        },
      },
    } as unknown as Database
    const runs = Array.from({ length: 20 }, (_, index) => runSource(`run-${index}`))

    const first = await loadRunListSnapshots(db, runs)
    const second = await loadRunListSnapshots(db, runs)

    expect(first.size).toBe(20)
    expect(second.size).toBe(20)
    expect(observationQueries).toBe(1)
    expect(instrumentQueries).toBe(1)
  })

  it('does not cache a running run', async () => {
    let observationQueries = 0
    const db = {
      observation: {
        groupBy: async () => [],
        findMany: async () => {
          observationQueries += 1
          return []
        },
      },
      instrumentSample: {
        groupBy: async () => [],
        findMany: async () => [],
      },
    } as unknown as Database
    const running: RunListSnapshotSource = {
      ...runSource('running-run'),
      status: 'Running',
      finishedTime: null,
    }

    await loadRunListSnapshots(db, [running])
    await loadRunListSnapshots(db, [running])

    expect(observationQueries).toBe(2)
  })

  it('recomputes an immutable snapshot when observation facts change', async () => {
    let observationCount = 1
    let observationQueries = 0
    const db = {
      observation: {
        groupBy: async () => [{
          runId: 'mutable-facts-run',
          _count: { _all: observationCount },
          _max: { createdTime: new Date('2026-12-22T00:00:00.000Z') },
        }],
        findMany: async () => {
          observationQueries += 1
          return []
        },
      },
      instrumentSample: {
        groupBy: async () => [],
        findMany: async () => [],
      },
    } as unknown as Database
    const run = runSource('mutable-facts-run')

    await loadRunListSnapshots(db, [run])
    await loadRunListSnapshots(db, [run])
    observationCount = 0
    await loadRunListSnapshots(db, [run])

    expect(observationQueries).toBe(2)
  })
})
