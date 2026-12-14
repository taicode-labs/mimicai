import { defineStore } from '@taicode/common-server'

import { createDatabaseClient } from './client'
import { cleanDatabase } from './seeds/clean'
import { databaseSeeds } from './seeds/index'

export type { Database } from './types'

export const databaseStore = defineStore({
  name: 'database',
  seeds: databaseSeeds,
  clean: cleanDatabase,

  create(ctx) {
    return createDatabaseClient(ctx.env.DATABASE_URL)
  },

  async dispose(db) {
    await db.$disconnect()
  },
})
