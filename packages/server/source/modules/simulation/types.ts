export type SimulationSource = 'generated' | 'sample' | 'emptyTask'

export interface SimulationPlanTiming {
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
  readonly generationDurationMilliseconds: number
  readonly totalDurationMilliseconds: number
  readonly inputUnits: number | null
  readonly outputUnits: number
}

export interface SimulationPlan<TPayload = unknown> {
  readonly id: string
  readonly taskId: string | null
  readonly requestProtocol: string
  readonly responseSource: SimulationSource
  readonly expectedResponseProtocol: string | null
  readonly requestDatasetEntryId: string | null
  readonly responseSampleId: string | null
  readonly timingPresetId: string | null
  readonly specificationDigest: string
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdTime: string
  readonly expireTime: string
  readonly integrity: string
}

export interface CreateSimulationPlanInput<TPayload = unknown> {
  readonly id: string
  readonly taskId?: string | null
  readonly requestProtocol: string
  readonly responseSource: SimulationSource
  readonly expectedResponseProtocol?: string | null
  readonly requestDatasetEntryId?: string | null
  readonly responseSampleId?: string | null
  readonly timingPresetId?: string | null
  readonly specificationDigest: string
  readonly timing: SimulationPlanTiming
  readonly payload: TPayload
  readonly seed: string
  readonly createdTime: string
  readonly expireTime: string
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
  readonly requestProtocol: string
  readonly responseSource: SimulationSource
  readonly expectedResponseProtocol?: string | null
  readonly requestDatasetEntryId?: string | null
  readonly responseSampleId?: string | null
  readonly timingPresetId?: string | null
  readonly specificationDigest: string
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
  | 'RESPONSE_PROTOCOL_MISMATCH'
  | 'PLAN_EXPIRED'
  | 'PLAN_ALREADY_USED'
  | 'PLAN_INTEGRITY_INVALID'
  | 'PLAN_INVALIDATED'

export type SimulationPlanClaimResult<TPayload = unknown> =
  | {
      readonly succeeded: true
      readonly plan: SimulationPlan<TPayload>
      readonly claimedTime: string
    }
  | {
      readonly succeeded: false
      readonly code: SimulationPlanClaimFailureCode
    }

export interface SimulationPlanStatus {
  readonly state: SimulationPlanState
  readonly observedProtocol: string | null
  readonly claimedTime: string | null
  readonly completedTime: string | null
  readonly failureCode: string | null
}

export interface SimulationPlanClaimInput {
  readonly taskId?: string | null
  readonly observedProtocol: string
}

export interface SimulationPlanRegistryOptions {
  readonly nowMilliseconds?: () => number
  readonly defaultTimeToLiveMilliseconds?: number
  readonly retentionMilliseconds?: number
}
