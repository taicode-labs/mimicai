import {
  analyzeObservations,
  summarizeObservationAnalysis,
} from '@modules/measurement'
import {
  summarizeExecutionRequests,
  type TestExecutionRequestMetricRow,
} from '@modules/report/summary'
import { assessTurboStage } from '@modules/runner/benchmark'
import { describe, expect, it } from 'vitest'

function metricRow(
  input: Partial<TestExecutionRequestMetricRow> & Pick<TestExecutionRequestMetricRow, 'id' | 'phase'>,
): TestExecutionRequestMetricRow {
  return {
    protocol: 'openai-chat-completions',
    targetGateway: true,
    streaming: true,
    succeeded: true,
    gatewayAvailability: input.targetGateway === false
      ? 'not_applicable'
      : input.succeeded === false
        ? 'gateway_failed'
        : 'available',
    latencyMilliseconds: 20,
    totalDurationMilliseconds: 100,
    inputUnits: 2,
    outputUnits: 8,
    generationSpeed: 80,
    throughputSpeed: null,
    concurrency: 2,
    startedTime: new Date(0),
    finishedTime: new Date(100),
    ...input,
  }
}

describe('Turbo stage benchmark semantics', () => {
  it('derives availability from every target-gateway request only', () => {
    const attribution = summarizeObservationAnalysis(analyzeObservations([]))
    const summary = summarizeExecutionRequests(
      [
        metricRow({
          id: 'formal-success',
          phase: 'formal',
          targetGateway: true,
        }),
        metricRow({
          id: 'formal-failure',
          phase: 'formal',
          targetGateway: true,
          succeeded: false,
        }),
        metricRow({
          id: 'gateway-probe-success',
          phase: 'probe',
          targetGateway: true,
        }),
        metricRow({
          id: 'mimicai-probe-failure',
          phase: 'probe',
          targetGateway: false,
          succeeded: false,
        }),
      ],
      {
        turbo: false,
        turboRequestsPerStage: 1,
        attribution,
      },
    )

    expect(summary.availability).toEqual({
      total: 3,
      evaluated: 3,
      success: 2,
      failed: 1,
      excluded: 0,
      successRate: 2 / 3,
      excludedByOutcome: {
        simulatorUnavailable: 0,
        measurementInvalid: 0,
        notSent: 0,
        interrupted: 0,
        inconclusive: 0,
      },
    })
  })

  it('uses median throughput as the primary stage score', () => {
    const assessment = assessTurboStage([
      {
        succeeded: true,
        throughputSpeed: 70,
        startedTime: new Date(1_000),
        finishedTime: new Date(1_100),
      },
      {
        succeeded: true,
        throughputSpeed: 100,
        startedTime: new Date(1_500),
        finishedTime: new Date(1_600),
      },
      {
        succeeded: true,
        throughputSpeed: 140,
        startedTime: new Date(2_000),
        finishedTime: new Date(2_100),
      },
    ])

    expect(assessment).toEqual({
      durationMilliseconds: 1_100,
      requestsPerSecond: 3 / 1.1,
      throughputSpeedAverage: 310 / 3,
      throughputSpeedP50: 100,
      score: 100,
    })
  })

  it('excludes baseline time from the request-rate fallback', () => {
    const attribution = summarizeObservationAnalysis(analyzeObservations([]))
    const summary = summarizeExecutionRequests(
      [
        metricRow({
          id: 'baseline-0',
          phase: 'probe',
          startedTime: new Date(0),
          finishedTime: new Date(10_000),
        }),
        metricRow({
          id: 'formal-0',
          phase: 'formal',
          startedTime: new Date(11_000),
          finishedTime: new Date(12_000),
        }),
        metricRow({
          id: 'formal-1',
          phase: 'formal',
          startedTime: new Date(12_000),
          finishedTime: new Date(13_000),
        }),
      ],
      {
        turbo: true,
        turboRequestsPerStage: 2,
        attribution,
      },
    )

    expect(summary.turbo?.stages[0]).toMatchObject({
      concurrency: 2,
      durationMilliseconds: 2_000,
      requestsPerSecond: 1,
      throughputSpeedAverage: null,
      throughputSpeedP50: null,
    })
    expect(summary.turbo).toMatchObject({
      maxStableConcurrency: 2,
      stopReason: 'concurrency_limit',
    })
  })

  it('requires two consecutive throughput declines before stopping', () => {
    const attribution = summarizeObservationAnalysis(analyzeObservations([]))
    const rows = [2, 4, 8]
      .flatMap((concurrency, stageIndex) => Array.from({ length: 16 }, (_, index) => {
        const throughputSpeed = [100, 90, 80][stageIndex] ?? 0
        const start = stageIndex * 10_000 + index * 10
        return metricRow({
          id: `${concurrency}-${index}`,
          phase: 'formal',
          concurrency,
          throughputSpeed,
          startedTime: new Date(start),
          finishedTime: new Date(start + 10),
        })
      }))

    const summary = summarizeExecutionRequests(rows, {
      turbo: true,
      turboRequestsPerStage: 16,
      attribution,
    })

    expect(summary.turbo).toMatchObject({
      maxStableConcurrency: 2,
      stopReason: 'throughput_drop',
    })
    expect(summary.turbo?.stages.map((stage) => stage.concurrency)).toEqual([2, 4, 8])
  })

  it('ignores a single dip when the next stage recovers', () => {
    const attribution = summarizeObservationAnalysis(analyzeObservations([]))
    const rows = [2, 4, 8, 16]
      .flatMap((concurrency, stageIndex) => Array.from({ length: 16 }, (_, index) => {
        const throughputSpeed = [100, 90, 95, 100][stageIndex] ?? 0
        const start = stageIndex * 10_000 + index * 10
        return metricRow({
          id: `${concurrency}-${index}`,
          phase: 'formal',
          concurrency,
          throughputSpeed,
          startedTime: new Date(start),
          finishedTime: new Date(start + 10),
        })
      }))

    const summary = summarizeExecutionRequests(rows, {
      turbo: true,
      turboRequestsPerStage: 16,
      attribution,
    })

    expect(summary.turbo).toMatchObject({
      maxStableConcurrency: 16,
      stopReason: 'concurrency_limit',
    })
    expect(summary.turbo?.stages.map((stage) => stage.concurrency)).toEqual([2, 4, 8, 16])
  })
})
