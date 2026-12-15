export interface SimulationRequestBinding {
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
}

export interface SimulationPlanTiming {
  readonly latencyMs: number
  readonly generationSpeed: number
  readonly generationDurationMs: number
  readonly totalDurationMs: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface SimulationPlan<TPayload = unknown> {
  readonly schemaVersion: 1
  readonly id: string
  readonly specDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdAtMs: number
  readonly expiresAtMs: number
  readonly integrity: string
}

export interface CreateSimulationPlanInput<TPayload = unknown> {
  readonly id: string
  readonly specDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdAtMs: number
  readonly expiresAtMs: number
}

export type SimulationPlanState =
  | 'prepared'
  | 'claimed'
  | 'executed'
  | 'failed'
  | 'expired'
  | 'invalidated'

export interface PrepareSimulationPlanInput<TPayload = unknown> {
  readonly id: string
  readonly specDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly ttlMs?: number
}

export type SimulationPlanPrepareResult<TPayload = unknown> =
  | {
      readonly ok: true
      readonly plan: SimulationPlan<TPayload>
    }
  | {
      readonly ok: false
      readonly code: 'DUPLICATE_PLAN_ID'
    }

export type SimulationPlanClaimFailureCode =
  | 'PLAN_NOT_FOUND'
  | 'PLAN_EXPIRED'
  | 'PLAN_ALREADY_USED'
  | 'PLAN_BINDING_MISMATCH'
  | 'PLAN_INTEGRITY_INVALID'
  | 'PLAN_INVALIDATED'

export type SimulationPlanClaimResult<TPayload = unknown> =
  | {
      readonly ok: true
      readonly plan: SimulationPlan<TPayload>
      readonly claimedAtMs: number
    }
  | {
      readonly ok: false
      readonly code: SimulationPlanClaimFailureCode
    }

export interface SimulationPlanStatus {
  readonly state: SimulationPlanState
  readonly claimedAtMs: number | null
  readonly completedAtMs: number | null
  readonly failureCode: string | null
}

export interface SimulationPlanRegistryOptions {
  readonly nowMs?: () => number
  readonly defaultTtlMs?: number
  readonly retentionMs?: number
}
