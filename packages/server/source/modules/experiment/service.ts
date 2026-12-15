import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type { EnsureExperimentSpecOptions } from './persistence'
import {
  ensureExperimentSpec,
  pruneExperimentSpecLineage,
} from './persistence'
import type { ExperimentSpecInput } from './schema'

export type ExperimentSpecService = ReturnType<typeof createExperimentSpecService>

export function createExperimentSpecService(db: Database) {
  async function ensure(input: ExperimentSpecInput, options: EnsureExperimentSpecOptions = {}) {
    return ensureExperimentSpec(db, input, options)
  }

  return {
    ensure,
    pruneLineage: (lineageId: string) => pruneExperimentSpecLineage(db, lineageId),
    async dispose() {},
  }
}

export const experimentSpecService = defineService({
  name: 'experiment-spec',
  uses: [databaseStore] as const,
  create: (ctx) => createExperimentSpecService(ctx.stores.database),
})

export {
  ensureExperimentSpec,
  experimentSpecDigest,
  pruneExperimentSpecLineage,
} from './persistence'
