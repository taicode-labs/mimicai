import { testSpecificationViewInclude } from '@modules/specification'
import type { Prisma } from '@prisma/generated/client'

export const monitorInclude = {
  testSpecification: {
    include: testSpecificationViewInclude,
  },
} as const

export type MonitorRow = Prisma.MonitorGetPayload<{ include: typeof monitorInclude }>
