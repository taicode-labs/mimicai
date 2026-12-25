import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/generated/client'

import { parsePostgresConnection } from './connection'
import { translatePrismaError } from './errors'

const DATABASE_POOL_MAXIMUM_CONNECTIONS = 16
const DATABASE_POOL_CONNECTION_TIMEOUT_MILLISECONDS = 5_000
const DATABASE_POOL_IDLE_TIMEOUT_MILLISECONDS = 30_000

export function createDatabaseClient(databaseUrl: string) {
  const connection = parsePostgresConnection(databaseUrl)
  const { schema, ...poolConfiguration } = connection
  const adapter = new PrismaPg({
    ...poolConfiguration,
    max: DATABASE_POOL_MAXIMUM_CONNECTIONS,
    connectionTimeoutMillis: DATABASE_POOL_CONNECTION_TIMEOUT_MILLISECONDS,
    idleTimeoutMillis: DATABASE_POOL_IDLE_TIMEOUT_MILLISECONDS,
  }, {
    schema,
    onPoolError(error) {
      console.error('[database] PostgreSQL pool error', { error })
    },
    onConnectionError(error) {
      console.error('[database] PostgreSQL connection error', { error })
    },
  })
  const client = new PrismaClient({ adapter })

  return client.$extends({
    query: {
      async $allOperations(params) {
        try {
          return await params.query(params.args)
        } catch (error) {
          throw translatePrismaError(error)
        }
      },
    },
  })
}
