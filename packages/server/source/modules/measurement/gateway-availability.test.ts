import {
  gatewayAvailabilityOf,
  summarizeGatewayAvailability,
} from '@modules/measurement'
import { describe, expect, it } from 'vitest'

describe('target gateway availability attribution', () => {
  it('only treats failures between healthy MimicAI witnesses as gateway failures', () => {
    expect(gatewayAvailabilityOf({
      targetGateway: true,
      succeeded: false,
      errorCode: 'ECONNREFUSED',
      planAssociationValid: false,
      preWitnessHealthy: true,
      postWitnessHealthy: true,
    })).toBe('gateway_failed')

    expect(gatewayAvailabilityOf({
      targetGateway: true,
      succeeded: false,
      errorCode: 'HTTP_502',
      planAssociationValid: false,
      preWitnessHealthy: true,
      postWitnessHealthy: false,
    })).toBe('simulator_unavailable')

    expect(gatewayAvailabilityOf({
      targetGateway: true,
      succeeded: false,
      errorCode: 'HTTP_502',
      planAssociationValid: false,
      preWitnessHealthy: true,
      postWitnessHealthy: null,
    })).toBe('inconclusive')
  })

  it('excludes interrupted, unsent, invalid and MimicAI-side observations', () => {
    const base = {
      targetGateway: true,
      succeeded: false,
      planAssociationValid: false,
      preWitnessHealthy: true,
      postWitnessHealthy: true,
    } as const

    expect(gatewayAvailabilityOf({
      ...base,
      errorCode: 'ABORTED',
    })).toBe('interrupted')
    expect(gatewayAvailabilityOf({
      ...base,
      errorCode: 'PLAN_PREPARE_FAILED',
    })).toBe('not_sent')
    expect(gatewayAvailabilityOf({
      ...base,
      errorCode: 'RESPONSE_PROTOCOL_MISMATCH',
    })).toBe('measurement_invalid')
    expect(gatewayAvailabilityOf({
      ...base,
      succeeded: true,
      errorCode: null,
      planAssociationValid: false,
    })).toBe('measurement_invalid')
    expect(gatewayAvailabilityOf({
      ...base,
      targetGateway: false,
      errorCode: 'ECONNREFUSED',
    })).toBe('not_applicable')
  })

  it('computes availability from evaluated outcomes and reports excluded samples separately', () => {
    expect(summarizeGatewayAvailability([
      'available',
      'available',
      'gateway_failed',
      'simulator_unavailable',
      'simulator_unavailable',
      'interrupted',
    ])).toEqual({
      total: 6,
      evaluated: 3,
      success: 2,
      failed: 1,
      excluded: 3,
      successRate: 2 / 3,
      excludedByOutcome: {
        simulatorUnavailable: 2,
        measurementInvalid: 0,
        notSent: 0,
        interrupted: 1,
        inconclusive: 0,
      },
    })
  })
})
