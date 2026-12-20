import type {
  MeasurementIssue,
  StoredGatewayAvailabilityOutcome,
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
  readonly protocol: string
  readonly model: string
  readonly prompt: string | null
  readonly datasetRevisionId: string | null
  readonly datasetName: string | null
  readonly timingPresetId: string | null
  readonly streaming: boolean
  readonly timeoutMilliseconds: number
  readonly timing: SimulationTiming
}

export interface PrepareExecutionPlanInput {
  readonly planId: string
  readonly taskId: string | null
  readonly protocol: string
  readonly specificationDigest: string
  readonly seed: string
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly requestDigest: string
  readonly headers: Record<string, string>
  readonly source: SimulationSource
  readonly datasetName: string | null
  readonly datasetRevisionId: string | null
  readonly datasetEntryId?: string | null
  readonly timingPresetId: string | null
  readonly timing: SimulationTiming
  readonly timeToLiveMilliseconds?: number
}

export type PrepareExecutionPlanResult =
  | {
      readonly succeeded: true
      readonly plan: SimulationPlan<unknown>
      readonly planId: string
      readonly protocol: string
      readonly source: SimulationSource
      readonly streaming: boolean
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
  readonly protocol: string
  readonly source: SimulationSource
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
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationDurationMilliseconds: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly plan: ExecutedSimulationPlan | null
  readonly issues: readonly MeasurementIssue[]
  readonly errorCode: string | null
  readonly gatewayAvailability?: StoredGatewayAvailabilityOutcome
  readonly details: Record<string, unknown>
}
