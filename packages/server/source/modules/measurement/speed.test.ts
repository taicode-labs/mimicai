import { describe, expect, it } from 'vitest'

import { observationSpeeds, protocolSpeeds } from './speed'

describe('protocolSpeeds', () => {
  it('uses the generation window for generation speed and total duration for throughput speed', () => {
    expect(protocolSpeeds({
      inputUnits: 25,
      outputUnits: 100,
      totalDurationMilliseconds: 2_000,
      generationDurationMilliseconds: 1_500,
    })).toEqual({
      generationSpeed: 100 / 1.5,
      throughputSpeed: 62.5,
    })
  })

  it('does not report generation speed without a separate generation window', () => {
    expect(protocolSpeeds({
      inputUnits: 10,
      outputUnits: 10,
      totalDurationMilliseconds: 500,
      generationDurationMilliseconds: null,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: 40,
    })
  })

  it('returns null for missing or invalid measurements', () => {
    expect(protocolSpeeds({
      inputUnits: 10,
      outputUnits: 20,
      totalDurationMilliseconds: 0,
      generationDurationMilliseconds: 0,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: null,
    })
    expect(protocolSpeeds({
      inputUnits: null,
      outputUnits: 20,
      totalDurationMilliseconds: 1_000,
      generationDurationMilliseconds: 800,
    })).toEqual({
      generationSpeed: 25,
      throughputSpeed: null,
    })
    expect(protocolSpeeds({
      inputUnits: 10,
      outputUnits: 0,
      totalDurationMilliseconds: 1_000,
      generationDurationMilliseconds: 800,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: 10,
    })
  })
})

describe('observationSpeeds', () => {
  it('uses client-reported units for the same protocol', () => {
    expect(observationSpeeds({
      protocol: 'openai-chat-completions',
      succeeded: true,
      totalDurationMilliseconds: 2_000,
      generationDurationMilliseconds: 1_500,
      inputUnits: 25,
      outputUnits: 100,
      plan: {
        source: 'generated',
        requestProtocol: 'openai-chat-completions',
        expectedResponseProtocol: null,
        responseProtocol: 'openai-chat-completions',
        associationValid: true,
        inputUnits: 40,
        outputUnits: 80,
      },
    })).toEqual({
      generationSpeed: 100 / 1.5,
      throughputSpeed: 62.5,
    })
  })

  it('uses planned workload units in the matching phase when protocol conversion rewrites usage', () => {
    const speeds = observationSpeeds({
      protocol: 'google-gemini',
      succeeded: true,
      totalDurationMilliseconds: 17_034.412401,
      generationDurationMilliseconds: 7_034.412401,
      inputUnits: 25,
      outputUnits: 1172,
      plan: {
        source: 'sample',
        requestProtocol: 'google-gemini',
        expectedResponseProtocol: 'openai-chat-completions',
        responseProtocol: 'openai-chat-completions',
        associationValid: true,
        inputUnits: 16_503,
        outputUnits: 1_024,
      },
    })
    expect(speeds.generationSpeed).toBeCloseTo(1_024 / 7.034412401, 10)
    expect(speeds.throughputSpeed).toBeCloseTo(17_527 / 17.034412401, 10)
  })

  it('falls back to observed units when the simulation plan is invalid or request failed', () => {
    expect(observationSpeeds({
      protocol: 'google-gemini',
      succeeded: true,
      totalDurationMilliseconds: 2_000,
      generationDurationMilliseconds: 1_500,
      inputUnits: 25,
      outputUnits: 100,
      plan: {
        source: 'sample',
        requestProtocol: 'google-gemini',
        expectedResponseProtocol: 'openai-chat-completions',
        responseProtocol: 'openai-chat-completions',
        associationValid: false,
        inputUnits: 16_503,
        outputUnits: 1_024,
      },
    })).toEqual({
      generationSpeed: 100 / 1.5,
      throughputSpeed: 62.5,
    })
    expect(observationSpeeds({
      protocol: 'google-gemini',
      succeeded: false,
      totalDurationMilliseconds: 2_000,
      generationDurationMilliseconds: 1_500,
      inputUnits: 25,
      outputUnits: 100,
      plan: null,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: null,
    })
  })
})
