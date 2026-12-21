import { describe, expect, it } from 'vitest'

import { protocolSpeeds } from './speed'

describe('protocolSpeeds', () => {
  it('uses the complete request duration for generation and throughput speed', () => {
    expect(protocolSpeeds({
      inputUnits: 25,
      outputUnits: 100,
      durationMilliseconds: 2_000,
    })).toEqual({
      generationSpeed: 50,
      throughputSpeed: 62.5,
    })
  })

  it('supports every response mode because it only depends on usage and total duration', () => {
    expect(protocolSpeeds({
      inputUnits: 0,
      outputUnits: 10,
      durationMilliseconds: 500,
    })).toEqual({
      generationSpeed: 20,
      throughputSpeed: 20,
    })
  })

  it('returns null for missing or invalid measurements', () => {
    expect(protocolSpeeds({
      inputUnits: 10,
      outputUnits: 20,
      durationMilliseconds: 0,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: null,
    })
    expect(protocolSpeeds({
      inputUnits: null,
      outputUnits: 20,
      durationMilliseconds: 1_000,
    })).toEqual({
      generationSpeed: 20,
      throughputSpeed: null,
    })
    expect(protocolSpeeds({
      inputUnits: 10,
      outputUnits: 0,
      durationMilliseconds: 1_000,
    })).toEqual({
      generationSpeed: null,
      throughputSpeed: 10,
    })
  })
})
