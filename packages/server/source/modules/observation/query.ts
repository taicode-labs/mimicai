import type { Prisma } from '@prisma/generated/client'
import type { Database } from '@root/stores/database'

import {
  observationDetailsInclude,
  type ObservationDetailsRow,
} from './view'

const OBSERVATION_DETAILS_PAGE_SIZE = 500

export async function loadObservationDetails(db: Database, where: Prisma.ObservationWhereInput): Promise<ObservationDetailsRow[]> {
  const rows: ObservationDetailsRow[] = []
  let cursor: string | undefined

  while (true) {
    const page = await db.observation.findMany({
      where,
      include: observationDetailsInclude,
      orderBy: { id: 'asc' },
      take: OBSERVATION_DETAILS_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    })
    rows.push(...page)
    const last = page.at(-1)
    if (page.length < OBSERVATION_DETAILS_PAGE_SIZE || last === undefined) break
    cursor = last.id
  }

  return rows
}

export async function loadExecutionObservationFactsForExecutions(db: Database, executionIds: readonly string[]): Promise<ObservationDetailsRow[]> {
  if (executionIds.length === 0) return []
  return loadObservationDetails(db, {
    executionId: { in: [...executionIds] },
    phase: { in: ['Probe', 'Formal'] },
  })
}
