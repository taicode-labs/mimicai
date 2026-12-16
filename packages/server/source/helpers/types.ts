export interface SseEvent {
  event?: string
  id?: string
  retry?: number
  data: string
}

export interface Usage {
  inputUnits?: number
  outputUnits?: number
  totalUnits?: number
}

export interface RecordedTiming {
  latencyMilliseconds?: number
  totalDurationMilliseconds?: number
}

export interface RecordedRequest {
  method: string
  path: string
  headers?: Record<string, string>
  body: unknown
}

export interface RecordedResponse {
  status: number
  headers?: Record<string, string>
  body?: unknown
  stream?: SseEvent[]
}

export interface ReplayEntry {
  id: string
  datasetRevisionId: string
  datasetName: string
  protocol: string
  datasetVersion: string
  sequence: number
  sessionId: string | null
  request: RecordedRequest
  response: RecordedResponse
  usage: Usage | null
  timing: RecordedTiming | null
  tags: string[]
}

export interface SimulationTiming {
  latencyMilliseconds: number
  generationSpeed: number
  latencyJitter: number
  generationSpeedJitter: number
}

export interface TimingResolution extends SimulationTiming {
  source: string
  outputUnits: number
  generationDurationMilliseconds: number
  totalDurationMilliseconds: number
}
