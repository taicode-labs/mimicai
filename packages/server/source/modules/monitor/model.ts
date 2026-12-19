import { experimentSpecificationViewInclude } from '@modules/experiment'
import type { ObservationDetailsRow } from '@modules/observation'
import type { Prisma } from '@prisma/generated/client'

import type { MonitorSampleMetricRow } from './stats'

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
export type MetricRow = MonitorSampleMetricRow & { readonly observation: ObservationDetailsRow }
