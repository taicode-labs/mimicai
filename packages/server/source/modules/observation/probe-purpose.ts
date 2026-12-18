import { z } from 'zod'

export const PROBE_PURPOSES = ['startup', 'measurement'] as const

export type ProbePurpose = (typeof PROBE_PURPOSES)[number]

export const ProbePurposeSchema = z.enum(PROBE_PURPOSES)

interface ProbePurposeSource {
  readonly phase: string
  readonly comparisonGroup: {
    readonly purpose: 'Startup' | 'Measurement'
  } | null
}

export function probePurposeOf(row: ProbePurposeSource): ProbePurpose | null {
  if (row.phase !== 'Probe' || row.comparisonGroup === null) return null
  return row.comparisonGroup.purpose === 'Startup' ? 'startup' : 'measurement'
}
