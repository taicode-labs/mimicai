export interface SseEvent {
  event?: string
  id?: string
  retry?: number
  data: string
}

export interface Usage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export interface EntryTiming {
  ttftMs?: number
  totalMs?: number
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
  cassetteId: string
  cassetteName: string
  sequence: number
  sessionId: string | null
  request: RecordedRequest
  response: RecordedResponse
  usage: Usage | null
  timing: EntryTiming | null
  tags: string[]
}

export interface TimingOptions {
  ttftMs: number
  tps: number
  ttftJitter: number
  tpsJitter: number
}

export interface TimingResolution extends TimingOptions {
  source: string
  outputTokens: number
  generationMs: number
  totalMs: number
}
