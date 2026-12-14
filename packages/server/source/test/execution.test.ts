import { describe, expect, it } from 'vitest'

import { simulatedLatencyMs } from '../modules/runner/execution'

describe('simulatedLatencyMs', () => {
  it('uses only the expected first-token latency for streaming responses', () => {
    expect(simulatedLatencyMs({
      streaming: true,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputTokens: 100,
    })).toBe(40)
  })

  it('includes simulated generation time for non-streaming responses', () => {
    expect(simulatedLatencyMs({
      streaming: false,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputTokens: 100,
    })).toBe(5040)
  })

  it('falls back to the expected latency when usage is unavailable', () => {
    expect(simulatedLatencyMs({
      streaming: false,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputTokens: null,
    })).toBe(40)
  })
})
