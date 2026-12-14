import type { createDatabaseClient } from './client'

export type Database = ReturnType<typeof createDatabaseClient>
