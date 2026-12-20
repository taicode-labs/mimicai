import { experimentSpecificationViewInclude } from '@modules/experiment'
import type { Prisma } from '@prisma/generated/client'

export const monitorInclude = {
  experimentSpecification: {
    include: experimentSpecificationViewInclude,
  },
} as const

export const monitorListInclude = {
  ...monitorInclude,
  listProjection: true,
} as const

export type MonitorRow = Prisma.MonitorGetPayload<{ include: typeof monitorInclude }>
export type MonitorListRow = Prisma.MonitorGetPayload<{ include: typeof monitorListInclude }>
