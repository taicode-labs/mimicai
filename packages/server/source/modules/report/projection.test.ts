import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

import {
  loadTestAnalysisSnapshots,
  type TestExecutionAnalysisSource,
} from './projection'

const executionConfiguration = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 1,
  timeoutMilliseconds: 30_000,
  connectionMode: 'fresh-connection',
} as const

interface SnapshotDatabaseOptions {
  readonly observationFindMany?: () => Promise<unknown[]>
}

interface PersistedTestSnapshot {
  executionId: string
  snapshotVersion: string
  payload: unknown
}

interface TestSnapshotFindInput {
  readonly where: {
    readonly executionId: {
      readonly in: readonly string[]
    }
  }
}

interface TestSnapshotUpsertInput {
  readonly create: {
    readonly executionId: string
  }
  readonly update: {
    readonly snapshotVersion: string
    readonly payload: unknown
  }
}

function executionSource(id: string): TestExecutionAnalysisSource {
  return {
    id,
    status: 'Success',
    finishedTime: new Date('2026-12-22T00:00:00.000Z'),
    testSpecification: {
      digest: `specification-${id}`,
      executionConfiguration,
    },
  }
}

function snapshotDatabase(options: SnapshotDatabaseOptions = {}) {
  const persisted = new Map<string, PersistedTestSnapshot>()
  let observationFindManyCount = 0
  let instrumentFindManyCount = 0
  const db = {
    observation: {
      findMany: async () => {
        observationFindManyCount += 1
        return options.observationFindMany?.() ?? []
      },
    },
    instrumentSample: {
      findMany: async () => {
        instrumentFindManyCount += 1
        return []
      },
    },
    testAnalysisSnapshot: {
      findMany: async ({ where }: TestSnapshotFindInput) => where.executionId.in.flatMap((executionId) => {
        const row = persisted.get(executionId)
        return row === undefined ? [] : [row]
      }),
      upsert: async ({ create, update }: TestSnapshotUpsertInput) => {
        persisted.set(create.executionId, {
          executionId: create.executionId,
          snapshotVersion: update.snapshotVersion,
          payload: update.payload,
        })
      },
    },
  } as unknown as Database
  return {
    db,
    persisted,
    get observationFindManyCount() {
      return observationFindManyCount
    },
    get instrumentFindManyCount() {
      return instrumentFindManyCount
    },
  }
}

describe('test analysis snapshots', () => {
  it('computes twenty terminal executions once and reuses persisted snapshots', async () => {
    const fixture = snapshotDatabase()
    const executions = Array.from(
      { length: 20 },
      (_, index) => executionSource(`execution-${index}`),
    )

    const first = await loadTestAnalysisSnapshots(fixture.db, executions)
    const second = await loadTestAnalysisSnapshots(fixture.db, executions)

    expect(first.size).toBe(20)
    expect(second.size).toBe(20)
    expect(fixture.persisted.size).toBe(20)
    expect(fixture.observationFindManyCount).toBe(1)
    expect(fixture.instrumentFindManyCount).toBe(1)
  })

  it('keeps active executions live and never persists them', async () => {
    const fixture = snapshotDatabase()
    const execution: TestExecutionAnalysisSource = {
      ...executionSource('active-execution'),
      status: 'Running',
      finishedTime: null,
    }

    await loadTestAnalysisSnapshots(fixture.db, [execution])
    await loadTestAnalysisSnapshots(fixture.db, [execution])

    expect(fixture.persisted.size).toBe(0)
    expect(fixture.observationFindManyCount).toBe(2)
  })

  it('does not rescan terminal execution facts after the snapshot is materialized', async () => {
    const fixture = snapshotDatabase()
    const execution = executionSource('immutable-execution')

    await loadTestAnalysisSnapshots(fixture.db, [execution])
    await loadTestAnalysisSnapshots(fixture.db, [execution])

    expect(fixture.observationFindManyCount).toBe(1)
    expect(fixture.instrumentFindManyCount).toBe(1)
  })

  it('does not trust a stale snapshot version', async () => {
    const fixture = snapshotDatabase()
    const execution = executionSource('stale-execution')
    await loadTestAnalysisSnapshots(fixture.db, [execution])
    const stored = fixture.persisted.get(execution.id)
    if (stored === undefined) throw new Error('snapshot was not persisted')
    stored.snapshotVersion = 'stale-snapshot-version'

    await loadTestAnalysisSnapshots(fixture.db, [execution])

    expect(fixture.observationFindManyCount).toBe(2)
    expect(fixture.persisted.get(execution.id)?.snapshotVersion).not.toBe(
      'stale-snapshot-version',
    )
  })
})
