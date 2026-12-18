import {
  assessTurboStage,
  type RunRequestMetricRow,
  summarizeRunRequests,
} from '@helpers/benchmark'
import {
  analyzeObservations,
  summarizeObservationAnalysis,
} from '@modules/measurement'
import { describe, expect, it } from 'vitest'

function metricRow(
  input: Partial<RunRequestMetricRow> & Pick<RunRequestMetricRow, 'id' | 'phase'>,
): RunRequestMetricRow {
  return {
    protocol: 'openai-chat-completions',
    streaming: true,
    succeeded: true,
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
  it('evaluates a stage from its own sample span and throughput average', () => {
    const assessment = assessTurboStage([
      {
        succeeded: true,
        throughputSpeed: 90,
        startedTime: new Date(1_000),
        finishedTime: new Date(1_100),
      },
      {
        succeeded: true,
        throughputSpeed: 110,
        startedTime: new Date(2_000),
        finishedTime: new Date(2_100),
      },
    ])

    expect(assessment).toEqual({
      durationMilliseconds: 1_100,
      requestsPerSecond: 2 / 1.1,
      throughputSpeedAverage: 100,
      score: 100,
    })
  })

  it('excludes baseline time from the request-rate fallback', () => {
    const attribution = summarizeObservationAnalysis(analyzeObservations([]))
    const summary = summarizeRunRequests(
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
    })
    expect(summary.turbo).toMatchObject({
      maxStableConcurrency: 2,
      stopReason: 'concurrency_limit',
    })
  })
})
