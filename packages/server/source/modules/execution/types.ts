import type { TimingOptions } from '@helpers/types'
import type { MeasurementIssue } from '@modules/measurement'
import type { SimulationPlan, SimulationPlanTiming } from '@modules/simulation'

export type ObservationPhase = 'warmup' | 'formal' | 'monitor'

export type ConnectionMode = 'shared-agent'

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
  readonly requestShapeDigest: string
  readonly requestDigest: string
}

export interface ExecutionTarget {
  readonly gatewayId: string
  readonly gatewayName: string
  readonly gatewayBaseUrl: string
  readonly apiKey: string
  readonly protocol: string
  readonly model: string
  readonly prompt: string | null
  readonly cassetteId: string | null
  readonly streaming: boolean
  readonly timeoutMs: number
  readonly timing: TimingOptions
}

export interface PrepareExecutionPlanInput {
  readonly planId: string
  readonly specDigest: string
  readonly seed: string
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string>
  readonly query: Record<string, string | undefined>
  readonly timing: TimingOptions
  readonly ttlMs?: number
}

export type PrepareExecutionPlanResult =
  | {
      readonly ok: true
      readonly plan: SimulationPlan<unknown>
      readonly planId: string
      readonly protocol: string
      readonly source: 'cassette' | 'synthetic'
      readonly streaming: boolean
      readonly timing: SimulationPlanTiming
      readonly expiresAtMs: number
    }
  | {
      readonly ok: false
      readonly status: number
      readonly code: string
      readonly message: string
    }

export type ExecutionPlanRequester = (
  input: PrepareExecutionPlanInput,
) => Promise<PrepareExecutionPlanResult>

export interface ExecutedSimulationPlan {
  readonly id: string
  readonly protocol: string
  readonly source: 'cassette' | 'synthetic'
  readonly streaming: boolean
  readonly timing: SimulationPlanTiming
  readonly expiresAtMs: number
  readonly associationValid: boolean
  readonly immutablePlan: SimulationPlan<unknown>
}

export interface ExecutedRequest {
  readonly requestId: string
  readonly context: ExecutedObservationContext
  readonly contextDigest: string
  readonly requestShapeDigest: string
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
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly latencySource:
    | 'first_content'
    | 'first_chunk'
    | 'response_complete'
    | 'not_observed'
  readonly totalDurationMs: number
  readonly firstByteMs: number | null
  readonly firstContentMs: number | null
  readonly lastChunkMs: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly generationDurationMs: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly plan: ExecutedSimulationPlan | null
  readonly issues: readonly MeasurementIssue[]
  readonly errorCode: string | null
  readonly details: Record<string, unknown>
}
