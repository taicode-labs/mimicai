export type SimulationSource = 'datasetRevision' | 'synthetic' | 'emptyTask'

export interface SimulationRequestBinding {
  readonly protocol: string
  readonly method: string
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
}

export interface SimulationPlanTiming {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface SimulationPlan<TPayload = unknown> {
  readonly schemaVersion: 1
  readonly id: string
  readonly taskId: string | null
  readonly specificationDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdTimeMilliseconds: number
  readonly expiresTimeMilliseconds: number
  readonly integrity: string
}

export interface CreateSimulationPlanInput<TPayload = unknown> {
  readonly id: string
  readonly taskId?: string | null
  readonly specificationDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdTimeMilliseconds: number
  readonly expiresTimeMilliseconds: number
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
  readonly taskId?: string | null
  readonly specificationDigest: string
  readonly binding: SimulationRequestBinding
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly timeToLiveMilliseconds?: number
}

export type SimulationPlanPrepareResult<TPayload = unknown> =
  | {
      readonly succeeded: true
      readonly plan: SimulationPlan<TPayload>
    }
  | {
      readonly succeeded: false
      readonly code: 'DUPLICATE_PLAN_ID'
    }

export type SimulationPlanClaimFailureCode =
  | 'PLAN_NOT_FOUND'
  | 'PLAN_TASK_MISMATCH'
  | 'PLAN_EXPIRED'
  | 'PLAN_ALREADY_USED'
  | 'PLAN_BINDING_MISMATCH'
  | 'PLAN_INTEGRITY_INVALID'
  | 'PLAN_INVALIDATED'

export type SimulationPlanClaimResult<TPayload = unknown> =
  | {
      readonly succeeded: true
      readonly plan: SimulationPlan<TPayload>
      readonly claimedTimeMilliseconds: number
    }
  | {
      readonly succeeded: false
      readonly code: SimulationPlanClaimFailureCode
    }

export interface SimulationPlanStatus {
  readonly state: SimulationPlanState
  readonly claimedTimeMilliseconds: number | null
  readonly completedTimeMilliseconds: number | null
  readonly failureCode: string | null
}

export interface SimulationPlanRegistryOptions {
  readonly nowMilliseconds?: () => number
  readonly defaultTimeToLiveMilliseconds?: number
  readonly retentionMilliseconds?: number
}
