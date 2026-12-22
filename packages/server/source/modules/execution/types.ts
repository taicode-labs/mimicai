import type {
  GatewayAvailabilityOutcome,
  MeasurementIssue,
} from '@modules/measurement'
import type {
  SimulationPlan,
  SimulationPlanStatus,
  SimulationPlanTiming,
  SimulationSource,
} from '@modules/simulation'
import type { SimulationTiming } from '@shared/types'

export type ObservationPhase = 'formal' | 'monitor'

export type ConnectionMode = 'fresh-connection'

export type ProbeEndpoint = 'gateway' | 'mimicai'

export type UsageUnitSource = 'reported' | 'estimated' | 'unavailable'

export interface ObservationContext {
  readonly phase: ObservationPhase
  readonly batchId: string
  readonly stage: string
  readonly concurrency: number | null
  readonly connectionMode: ConnectionMode
}

export interface ExecutedObservationContext extends ObservationContext {
  readonly protocol: string
  readonly method: 'POST'
  readonly path: string
  readonly streaming: boolean
  readonly requestDigest: string
}

export interface ExecutionTarget {
  readonly taskId: string
  readonly gatewayId: string
  readonly gatewayName: string
  readonly gatewayBaseUrl: string
  readonly mimicaiBaseUrl: string
  readonly apiKey: string
  readonly requestProtocol: string
  readonly model: string
  readonly prompt: string | null
  readonly requestDatasetRevisionId: string | null
  readonly requestDatasetName: string | null
  readonly responseSource: 'generated' | 'sample'
  readonly responseSampleId: string | null
  readonly timingPresetId: string | null
  readonly streaming: boolean
  readonly timeoutMilliseconds: number
  readonly timing: SimulationTiming
}

export interface PrepareExecutionPlanInput {
  readonly planId: string
  readonly taskId: string | null
  readonly requestProtocol: string
  readonly specificationDigest: string
  readonly seed: string
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string>
  readonly responseSource: SimulationSource
  readonly responseSampleId: string | null
  readonly requestDatasetEntryId?: string | null
  readonly timingPresetId: string | null
  readonly timing: SimulationTiming
  readonly timeToLiveMilliseconds?: number
}

export type PrepareExecutionPlanResult =
  | {
      readonly succeeded: true
      readonly plan: SimulationPlan<unknown>
      readonly planId: string
      readonly requestProtocol: string
      readonly responseSource: SimulationSource
      readonly expectedResponseProtocol: string | null
      readonly timing: SimulationPlanTiming
      readonly expireTime: string
    }
  | {
      readonly succeeded: false
      readonly status: number
      readonly code: string
      readonly message: string
    }

export interface ExecutionPlanCoordinator {
  prepare(input: PrepareExecutionPlanInput): Promise<PrepareExecutionPlanResult>
  planStatus(planId: string): SimulationPlanStatus | null
}

export interface ExecutedSimulationPlan {
  readonly id: string
  readonly requestProtocol: string
  readonly source: SimulationSource
  readonly expectedResponseProtocol: string | null
  readonly responseProtocol: string | null
  readonly streaming: boolean
  readonly timing: SimulationPlanTiming
  readonly expireTime: string
  readonly associationValid: boolean
  readonly immutablePlan: SimulationPlan<unknown>
}

export interface ExecutedRequest {
  readonly requestId: string
  readonly context: ExecutedObservationContext
  readonly contextDigest: string
  readonly requestDigest: string
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly method: 'POST'
  readonly path: string
  readonly protocol: string
  readonly model: string
  readonly streaming: boolean
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly succeeded: boolean
  readonly probeEndpoint: ProbeEndpoint | null
  readonly latencyMilliseconds: number | null
  readonly latencySource:
    | 'first_content'
    | 'first_chunk'
    | 'response_complete'
    | 'not_observed'
  readonly totalDurationMilliseconds: number
  readonly firstByteMilliseconds: number | null
  readonly firstContentMilliseconds: number | null
  readonly lastChunkMilliseconds: number | null
  readonly rawUsage: Record<string, unknown> | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly inputUnitsSource: UsageUnitSource
  readonly outputUnitsSource: UsageUnitSource
  readonly generationDurationMilliseconds: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly plan: ExecutedSimulationPlan | null
  readonly issues: readonly MeasurementIssue[]
  readonly errorCode: string | null
  readonly gatewayAvailability?: GatewayAvailabilityOutcome
  readonly details: Record<string, unknown>
}
