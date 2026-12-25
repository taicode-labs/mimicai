import { defineStore } from '@taicode/common-server'

import { createDatabaseClient } from './client'
import { cleanDatabase } from './seeds/clean'
import { databaseSeeds } from './seeds/index'

export type { Database } from './types'

const STARTUP_CONNECT_ATTEMPTS = 24
const STARTUP_CONNECT_INITIAL_DELAY_MILLISECONDS = 500
const STARTUP_CONNECT_MAX_DELAY_MILLISECONDS = 5_000

export const databaseStore = defineStore({
  name: 'database',
  seeds: databaseSeeds,
  clean: cleanDatabase,

  create(ctx) {
    return createDatabaseClient(ctx.env.DATABASE_URL)
  },

  async init(db) {
    let lastError: unknown = null
    let delayMilliseconds = STARTUP_CONNECT_INITIAL_DELAY_MILLISECONDS
    for (let attempt = 1; attempt <= STARTUP_CONNECT_ATTEMPTS; attempt += 1) {
      try {
        await db.$queryRaw`SELECT 1`
        return
      } catch (error) {
        lastError = error
        if (attempt === STARTUP_CONNECT_ATTEMPTS) break
        console.warn('[database] PostgreSQL is not ready; retrying startup connection', {
          attempt,
          delayMilliseconds,
          error,
        })
        await new Promise((resolve) => setTimeout(resolve, delayMilliseconds))
        delayMilliseconds = Math.min(
          delayMilliseconds * 2,
          STARTUP_CONNECT_MAX_DELAY_MILLISECONDS,
        )
      }
    }
    throw lastError
  },

  async dispose(db) {
    await db.$disconnect()
  },
})
