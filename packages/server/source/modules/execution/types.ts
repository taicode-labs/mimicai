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
  readonly expectedLatencyMs: number
  readonly expectedLatencyJitter: number
  readonly expectedGenerationSpeed: number
  readonly expectedGenerationSpeedJitter: number
}

export interface ExecutedRequest {
  readonly startedTime: Date
  readonly finishedTime: Date
  readonly method: 'POST'
  readonly path: string
  readonly requestBytes: number
  readonly responseBytes: number
  readonly statusCode: number | null
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly baselineLatencyMs: number | null
  readonly gatewayLatencyMs: number | null
  readonly totalMs: number
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
  readonly errorCode: string | null
  readonly details: Record<string, unknown>
}
