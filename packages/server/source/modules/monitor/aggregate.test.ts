import {
  summarizeObservationAnalysis,
} from '@modules/measurement'
import type { MonitorSampleMeasurement } from '@prisma/generated/client'
import { describe, expect, it } from 'vitest'

import {
  analyzeMonitorMeasurements,
  attributedObservationOfMeasurement,
} from './aggregate'

const BASE_TIME = new Date('2026-12-20T01:00:00.000Z')

function sampleMeasurement(index: number, overrides: Partial<MonitorSampleMeasurement> = {}): MonitorSampleMeasurement {
  const startedTime = new Date(BASE_TIME.getTime() + index * 60_000)
  return {
    id: `formal-${index}`,
    monitorId: 'monitor-1',
    comparisonGroupId: `group-${index}`,
    unitKey: 'unit:monitor',
    trigger: 'schedule',
    path: '/v1/chat/completions',
    model: 'mimicai-demo',
    stage: 'monitor',
    method: 'POST',
    protocol: 'openai-chat-completions',
    streaming: true,
    concurrency: 1,
    requestDigest: 'request-digest',
    connectionMode: 'fresh-connection',
    errorCode: null,
    succeeded: true,
    inputUnits: 50,
    outputUnits: 100,
    requestBytes: 256,
    responseBytes: 512,
    generationSpeed: 90,
    throughputSpeed: 120,
    gatewayAvailability: 'Available',
    latencyMilliseconds: 120 + index,
    totalDurationMilliseconds: 520 + index,
    gatewayProbeId: `gateway-probe-${index}`,
    mimicaiProbeId: `mimicai-probe-${index}`,
    gatewayProbeSucceeded: true,
    mimicaiProbeSucceeded: true,
    formalUsable: true,
    comparisonComplete: true,
    planAssociationValid: true,
    requiresGenerationSpeed: true,
    requiresThroughputSpeed: true,
    sampleValidity: 'Valid',
    methodologyVersion: 'mimicai-attribution-v3',
    generationSpeedLoss: 0.1,
    throughputSpeedLoss: 0.2,
    plannedGenerationSpeed: 100,
    plannedThroughputSpeed: 150,
    gatewayLatencyMilliseconds: 10 + index,
    plannedLatencyMilliseconds: 100,
    gatewayEmptyLatencyMilliseconds: 2 + index,
    gatewayPayloadLatencyMilliseconds: 5 + index,
    mimicaiServiceLatencyMilliseconds: 12 + index,
    unitReasons: [],
    sampleValidityReasons: [],
    startedTime,
    computedTime: startedTime,
    finishedTime: new Date(startedTime.getTime() + 1_000),
    ...overrides,
  }
}

describe('monitor sample measurement analysis', () => {
  it('reconstructs one valid attribution unit without raw observation relations', () => {
    const measurements = [0, 1, 2].map((index) => sampleMeasurement(index))
    const analysis = analyzeMonitorMeasurements(measurements)
    const unit = analysis.units[0]
    const summary = summarizeObservationAnalysis(analysis)

    expect(analysis.observations.size).toBe(3)
    expect(unit?.result.validity).toBe('valid')
    expect(unit?.result.counts).toMatchObject({
      formalTotal: 3,
      formalSuccessful: 3,
      comparisonComplete: 3,
      gatewayProbeTotal: 3,
      mimicaiProbeTotal: 3,
    })
    expect(unit?.result.gatewayLatency).toMatchObject({
      estimateMilliseconds: 11,
      sampleSize: 3,
    })
    expect(unit?.result.mimicaiServiceLatency).toMatchObject({
      estimateMilliseconds: 13,
      sampleSize: 3,
    })
    expect(summary.gatewayLatency.sampleSize).toBe(3)
    expect(summary.comparisons).toEqual({ total: 3, complete: 3 })
    expect(attributedObservationOfMeasurement(measurements[0]!)).toMatchObject({
      unitKey: 'unit:monitor',
      comparisonGroupId: 'group-0',
      gatewayLatencyMilliseconds: 10,
      generationSpeedLoss: 0.1,
      planAssociationValid: true,
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v3',
    })
  })

  it('derives insufficient-sample validity from compact counts', () => {
    const measurements = [0, 1].map((index) => sampleMeasurement(index))
    const unit = analyzeMonitorMeasurements(measurements).units[0]

    expect(unit?.result.validity).toBe('invalid')
    expect(unit?.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'INSUFFICIENT_FORMAL_SAMPLES',
        'INSUFFICIENT_COMPARISON_GROUPS',
      ]),
    )
  })

  it('keeps per-sample local reasons and availability outcomes intact', () => {
    const measurements = [
      sampleMeasurement(0),
      sampleMeasurement(1, {
        gatewayProbeSucceeded: false,
        comparisonComplete: false,
        sampleValidity: 'Degraded',
        sampleValidityReasons: [{
          code: 'GATEWAY_PROBE_FAILED',
          severity: 'warning',
          message: '经目标网关空任务探测失败，该正式请求不参与损耗测算',
        }],
        gatewayProbeId: 'gateway-probe-1',
        gatewayLatencyMilliseconds: null,
        gatewayEmptyLatencyMilliseconds: null,
        gatewayPayloadLatencyMilliseconds: null,
        mimicaiServiceLatencyMilliseconds: null,
      }),
      sampleMeasurement(2),
      sampleMeasurement(3),
    ]
    const unit = analyzeMonitorMeasurements(measurements).units[0]

    expect(unit?.result.counts.gatewayProbeFailed).toBe(1)
    expect(unit?.result.counts.comparisonComplete).toBe(3)
    expect(unit?.result.validityReasons).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'INCOMPLETE_COMPARISON_GROUPS' }),
    ]))
  })
})
