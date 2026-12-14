import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/generated/client'

import { parsePostgresConnection } from './connection'
import { translatePrismaError } from './errors'

export function createDatabaseClient(databaseUrl: string) {
  const connection = parsePostgresConnection(databaseUrl)
  const adapter = new PrismaPg(connection, { schema: connection.schema })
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
