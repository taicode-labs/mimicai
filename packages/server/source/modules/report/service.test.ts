import {
  createObservationFixtures,
  measurementUnitFixture,
  observationFixture,
} from '@modules/observation/observation.fixtures'
import { ensureTestSpecification } from '@modules/specification/persistence'
import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

interface ReportResponse {
  data: {
    status: string
    requestCount: number
    formalRequestCount: number
    probeRequestCount: number
    summary: {
      total: number
      success: number
      failed: number
      latencyP50Milliseconds: number | null
      totalDurationP50Milliseconds: number | null
      inputUnits: number
      outputUnits: number
      totalUnits: number
      generationSpeedAverage: number | null
      throughputSpeedAverage: number | null
      availability: {
        total: number
        success: number
        failed: number
        successRate: number | null
      }
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        validityReasons: Array<{ code: string }>
        methodologyVersion: string | null
        comparisons: {
          total: number
          complete: number
        }
        probes: {
          gatewayTotal: number
          gatewaySuccessful: number
          gatewayFailed: number
          mimicaiTotal: number
          mimicaiSuccessful: number
          mimicaiFailed: number
        }
        mimicaiServiceLatency: {
          sampleSize: number
          averageMilliseconds: number | null
        }
        gatewayEmptyLatency: {
          sampleSize: number
          averageMilliseconds: number | null
        }
        gatewayPayloadLatency: {
          sampleSize: number
          averageMilliseconds: number | null
        }
        gatewayLatency: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        gatewayDuration: {
          sampleSize: number
          averageMilliseconds: number | null
          p50Milliseconds: number | null
          p95Milliseconds: number | null
        }
        generationSpeedLoss: {
          sampleSize: number
          average: number | null
          p50: number | null
          p95: number | null
        }
        throughputSpeedLoss: {
          sampleSize: number
          average: number | null
          p50: number | null
          p95: number | null
        }
        plan: {
          sampleSize: number
          latencyAverageMilliseconds: number | null
          generationSpeedAverage: number | null
          throughputSpeedAverage: number | null
        }
        units: Array<{
          key: string
          instrumentHealth: {
            policyVersion: string
            validity: 'valid' | 'degraded' | 'invalid'
            sampleCount: number
            issues: Array<{ code: string }>
            metrics: {
              eventLoopDelayMilliseconds: number | null
              timerDriftMilliseconds: number | null
              queueDepth: number | null
              queueCapacity: number | null
              writeLatencyMilliseconds: number | null
              instrumentBufferOverflowCount: number
              instrumentBufferDroppedCount: number
              cpuPercent: number | null
              memoryUsedRatio: number | null
            }
          }
          result: {
            validity: 'valid' | 'degraded' | 'invalid'
            validityReasons: Array<{ code: string }>
            counts: {
              formalTotal: number
              formalSuccessful: number
              formalUsable: number
              comparisonTotal: number
              comparisonComplete: number
              gatewayProbeSuccessful: number
              mimicaiProbeSuccessful: number
            }
            mimicaiServiceLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayEmptyLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayPayloadLatency: {
              estimateMilliseconds: number
              sampleSize: number
            } | null
            gatewayLatency: {
              estimateMilliseconds: number
              lowerMilliseconds: number | null
              upperMilliseconds: number | null
              sampleSize: number
            } | null
            gatewayDuration: {
              estimateMilliseconds: number
              lowerMilliseconds: number | null
              upperMilliseconds: number | null
              sampleSize: number
            } | null
            speedLoss: {
              generation: { estimate: number } | null
              throughput: { estimate: number } | null
            }
          }
        }>
      }
    }
    availabilityBuckets: Array<{
      startTime: string
      label: string
      total: number
      success: number
      failed: number
      successRate: number | null
    }>
    requests: Array<{
      phase: string
      sequence: number
      succeeded: boolean
      probePurpose: 'startup' | 'measurement' | null
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      attribution: {
        mimicaiServiceLatencyMilliseconds: number | null
        gatewayEmptyLatencyMilliseconds: number | null
        gatewayPayloadLatencyMilliseconds: number | null
        gatewayLatencyMilliseconds: number | null
        gatewayDurationMilliseconds: number | null
        generationSpeedLoss: number | null
        throughputSpeedLoss: number | null
        validity: 'valid' | 'degraded' | 'invalid'
      } | null
      details: Record<string, unknown> | null
    }>
  }
}

function parseCsv(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (char !== '\r') {
      cell += char
    }
  }
  return rows
}

describe('realtime report and export', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  const observationContext = {
    phase: 'formal',
    stage: 'fixed',
    concurrency: 2,
    connectionMode: 'fresh-connection',
    protocol: 'openai-chat-completions',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestDigest: 'sha256-request',
  } as const
  const plan = {
    source: 'generated',
    requestProtocol: 'openai-chat-completions',
    expectedResponseProtocol: null,
    responseProtocol: 'openai-chat-completions',
    streaming: true,
    associationValid: true,
    timing: {
      latencyMilliseconds: 100,
      generationSpeed: 100,
      generationDurationMilliseconds: 900,
      totalDurationMilliseconds: 1000,
      inputUnits: 10,
      outputUnits: 90,
    },
  } as const
  const generationSpeedLosses = [
    1 - 90 / ((1_050 - 95) / 1_000) / 100,
    1 - 90 / ((1_025 - 90) / 1_000) / 100,
    1 - 90 / ((1_000 - 85) / 1_000) / 100,
  ] as const
  const throughputSpeedLosses = [
    1 - 1_000 / 1_050,
    1 - 1_000 / 1_025,
    0,
  ] as const
  const firstFormalGenerationSpeedLoss = generationSpeedLosses[0]
  const secondFormalGenerationSpeedLoss = generationSpeedLosses[1]
  const thirdFormalGenerationSpeedLoss = generationSpeedLosses[2]
  const firstFormalThroughputSpeedLoss = throughputSpeedLosses[0]
  const secondFormalThroughputSpeedLoss = throughputSpeedLosses[1]
  const generationSpeedLossAverage = (
    firstFormalGenerationSpeedLoss
    + secondFormalGenerationSpeedLoss
    + thirdFormalGenerationSpeedLoss
  ) / 3
  const throughputSpeedLossAverage = (
    firstFormalThroughputSpeedLoss
    + secondFormalThroughputSpeedLoss
    + throughputSpeedLosses[2]
  ) / 3

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  async function seedReport(): Promise<string> {
    const startedTime = new Date('2026-12-14T08:00:00.000Z')
    const database = testApp.stores.database
    await database.gateway.create({
      data: {
        id: 'gateway-report',
        name: '报告测试网关',
        endpoints: {
          create: {
            id: 'gateway-report-openai-chat-completions',
            protocol: 'openai-chat-completions',
            baseUrl: 'http://gateway.test',
          },
        },
      },
    })
    const testSpecification = await ensureTestSpecification(database, {
      gatewayEndpointId: 'gateway-report-openai-chat-completions',
      requestDatasetRevisionId: null,
      responseSource: 'generated',
      responseSampleId: null,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
      },
      executionConfiguration: {
        concurrency: 2,
        turbo: false,
        requestsPerStage: 10,
        timeoutMilliseconds: 120_000,
        connectionMode: 'fresh-connection',
      },
      measurementConfiguration: {
        timingPresetId: null,
        timingPresetName: null,
        expectedLatencyMilliseconds: 40,
        expectedLatencyJitter: 0,
        expectedGenerationSpeed: 12.5,
        expectedGenerationSpeedJitter: 0,
        startupComparisonGroupCount: 3,
      },
    })
    const environment = {
      gatewayId: 'gateway-report',
      gatewayName: '报告测试网关',
      gatewayEndpointId: 'gateway-report-openai-chat-completions',
      gatewayBaseUrl: 'http://gateway.test',
      mimicaiBaseUrl: 'http://mimicai.test',
      requestProtocol: 'openai-chat-completions',
      requestDatasetRevisionId: null,
      requestDatasetName: null,
      responseSource: 'generated',
      responseSampleId: null,
    } as const
    const run = await database.testExecution.create({
      data: {
        taskName: '实时报告验收',
        testSpecificationId: testSpecification.id,
        environment,
        environmentFingerprint: digestJson(environment),
        trigger: 'manual',
        status: 'Running',
        startedTime: startedTime,
      },
    })
    const formalContext = {
      ...observationContext,
      batchId: 'formal-batch',
    }
    const formalUnit = await database.measurementUnit.create({
      data: measurementUnitFixture(run.id, formalContext),
    })
    await database.comparisonGroup.createMany({
      data: [0, 1, 2, 3].map((sequence) => ({
        id: `report-group-${sequence}`,
        executionId: run.id,
        purpose: 'Measurement' as const,
        sequence,
        batchId: 'formal-batch',
        startedTime: new Date(startedTime.getTime() + 600 + sequence * 100),
      })),
    })
    const probes = [0, 1, 2, 3].flatMap((groupIndex) => {
      const gatewayDuration = 15 + groupIndex
      const mimicaiDuration = 10 + groupIndex
      return [
        {
          endpoint: 'TargetGateway' as const,
          label: 'gateway',
          duration: gatewayDuration,
        },
        {
          endpoint: 'MimicaiService' as const,
          label: 'mimicai',
          duration: mimicaiDuration,
        },
      ].map((probe) => observationFixture({
        requestId: `${probe.label}-probe-${groupIndex}`,
        scopeKey: `run:${run.id}:Probe:${probe.label}:${groupIndex}`,
        source: 'Test',
        phase: 'Probe',
        trigger: 'manual',
        executionId: run.id,
        comparisonGroupId: `report-group-${groupIndex}`,
        probeEndpoint: probe.endpoint,
        sequence: groupIndex * 2 + (probe.endpoint === 'TargetGateway' ? 0 : 1),
        offsetMilliseconds: groupIndex * 100,
        context: {
          ...observationContext,
          batchId: 'formal-batch',
          requestDigest: `sha256-probe-${probe.label}`,
        },
        startedTime: new Date(startedTime.getTime() + 600 + groupIndex * 100),
        finishedTime: new Date(
          startedTime.getTime() + 600 + groupIndex * 100 + probe.duration,
        ),
        succeeded: true,
        latencyMilliseconds: probe.duration,
        latencySource: 'response_complete',
        totalDurationMilliseconds: probe.duration,
      }))
    })
    const formal = [
      {
        sequence: 0,
        offsetMilliseconds: 0,
        startedOffsetMilliseconds: 600,
        latencyMilliseconds: 95,
        totalDurationMilliseconds: 1_050,
        metadata: { note: 'first, "quoted"\nnext line' } as const,
      },
      {
        sequence: 1,
        offsetMilliseconds: 100,
        startedOffsetMilliseconds: 700,
        latencyMilliseconds: 90,
        totalDurationMilliseconds: 1_025,
      },
      {
        sequence: 2,
        offsetMilliseconds: 200,
        startedOffsetMilliseconds: 800,
        latencyMilliseconds: 85,
        totalDurationMilliseconds: 1_000,
      },
      {
        sequence: 3,
        offsetMilliseconds: 300,
        startedOffsetMilliseconds: 900,
        latencyMilliseconds: null,
        totalDurationMilliseconds: 200,
      },
    ].map((item) => {
      const succeeded = item.latencyMilliseconds !== null
      const context = {
        ...observationContext,
        batchId: 'formal-batch',
      }
      return observationFixture({
        requestId: `formal-${item.sequence}`,
        scopeKey: `run:${run.id}:Formal:${item.sequence}`,
        source: 'Test',
        phase: 'Formal',
        trigger: 'manual',
        executionId: run.id,
        unitId: formalUnit.id,
        comparisonGroupId: `report-group-${item.sequence}`,
        sequence: item.sequence,
        offsetMilliseconds: item.offsetMilliseconds,
        context,
        startedTime: new Date(startedTime.getTime() + item.startedOffsetMilliseconds),
        finishedTime: new Date(
          startedTime.getTime() + item.startedOffsetMilliseconds + item.totalDurationMilliseconds,
        ),
        succeeded,
        statusCode: succeeded ? 200 : 502,
        latencyMilliseconds: item.latencyMilliseconds,
        totalDurationMilliseconds: item.totalDurationMilliseconds,
        inputUnits: succeeded ? 10 : null,
        outputUnits: succeeded ? 90 : null,
        plan,
        errorCode: succeeded ? null : 'HTTP_502',
        ...(item.metadata === undefined ? {} : { metadata: item.metadata }),
      })
    })
    await createObservationFixtures(database, [...probes, ...formal])
    await database.instrumentSample.create({
      data: {
        role: 'test-executor',
        executionId: run.id,
        recordedTime: new Date(startedTime.getTime() + 1_500),
        eventLoopDelayMilliseconds: 6.2,
        timerDriftMilliseconds: 1.5,
        queueDepth: 4,
        writeLatencyMilliseconds: 11,
        metadata: {
          queueCapacity: 100,
          cpuPercent: 25,
          memoryUsedRatio: 0.2,
        },
      },
    })
    return run.id
  }

  it('aggregates a running report in real time and keeps all phases separately', async () => {
    const executionId = await seedReport()
    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/get/${executionId}`,
    })
    expect(response.statusCode).toBe(200)

    const report = response.json<ReportResponse>().data
    expect(report.status).toBe('Running')
    expect(report.requestCount).toBe(12)
    expect(report.probeRequestCount).toBe(8)
    expect(report.formalRequestCount).toBe(4)
    expect(report.requests.map((request) => request.phase)).toEqual([
      'probe',
      'probe',
      'formal',
      'probe',
      'probe',
      'formal',
      'probe',
      'probe',
      'formal',
      'probe',
      'probe',
      'formal',
    ])
    expect(report.summary).toMatchObject({
      total: 4,
      success: 3,
      failed: 1,
      availability: {
        total: 8,
        success: 7,
        failed: 1,
        successRate: 7 / 8,
      },
      latencyP50Milliseconds: 90,
      totalDurationP50Milliseconds: 1_025,
      inputUnits: 30,
      outputUnits: 270,
      totalUnits: 300,
      generationSpeedAverage: (90 / 0.955 + 90 / 0.935 + 90 / 0.915) / 3,
      throughputSpeedAverage: (100 / 1.05 + 100 / 1.025 + 100) / 3,
    })
    expect(report.availabilityBuckets.length).toBeGreaterThan(1)
    expect(report.availabilityBuckets).toHaveLength(8)
    expect(report.availabilityBuckets[0]?.label).toBe('#1')
    expect(report.availabilityBuckets.at(-1)?.label).toBe('#8')
    expect(report.availabilityBuckets.reduce(
      (total, bucket) => total + bucket.total,
      0,
    )).toBe(8)
    expect(report.availabilityBuckets.reduce(
      (total, bucket) => total + bucket.success,
      0,
    )).toBe(7)
    expect(report.summary.attribution.units).toHaveLength(1)
    expect(report.summary.attribution.units[0]?.instrumentHealth).toMatchObject({
      policyVersion: 'mimicai-instrument-health-v3',
      validity: 'valid',
      sampleCount: 1,
      issues: [],
      metrics: {
        eventLoopDelayMilliseconds: 6.2,
        timerDriftMilliseconds: 1.5,
        queueDepth: 4,
        queueCapacity: 100,
        writeLatencyMilliseconds: 11,
        instrumentBufferOverflowCount: 0,
        instrumentBufferDroppedCount: 0,
        cpuPercent: 25,
        memoryUsedRatio: 0.2,
      },
    })
    expect(report.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      counts: {
        formalTotal: 4,
        formalSuccessful: 3,
        formalUsable: 3,
        comparisonTotal: 4,
        comparisonComplete: 3,
        gatewayProbeSuccessful: 4,
        mimicaiProbeSuccessful: 4,
      },
      mimicaiServiceLatency: {
        estimateMilliseconds: 11,
        sampleSize: 3,
      },
      gatewayEmptyLatency: {
        estimateMilliseconds: 5,
        sampleSize: 3,
      },
      gatewayPayloadLatency: {
        estimateMilliseconds: -26,
        sampleSize: 3,
      },
      gatewayLatency: {
        estimateMilliseconds: -21,
        sampleSize: 3,
      },
      gatewayDuration: {
        estimateMilliseconds: 14,
        sampleSize: 3,
      },
    })
    expect(report.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(generationSpeedLossAverage, 6)
    expect(report.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(throughputSpeedLossAverage, 6)
    expect(report.summary.attribution).toMatchObject({
      validity: 'valid',
      methodologyVersion: 'mimicai-attribution-v6',
      comparisons: {
        total: 4,
        complete: 3,
      },
      probes: {
        gatewayTotal: 4,
        gatewaySuccessful: 4,
        gatewayFailed: 0,
        mimicaiTotal: 4,
        mimicaiSuccessful: 4,
        mimicaiFailed: 0,
      },
      mimicaiServiceLatency: {
        sampleSize: 3,
        averageMilliseconds: 11,
      },
      gatewayEmptyLatency: {
        sampleSize: 3,
        averageMilliseconds: 5,
      },
      gatewayPayloadLatency: {
        sampleSize: 3,
        averageMilliseconds: -26,
      },
      gatewayLatency: {
        sampleSize: 3,
        averageMilliseconds: -21,
        p50Milliseconds: -21,
        p95Milliseconds: -15,
      },
      gatewayDuration: {
        sampleSize: 3,
        averageMilliseconds: 14,
        p50Milliseconds: 14,
        p95Milliseconds: 40,
      },
      generationSpeedLoss: {
        sampleSize: 3,
      },
      throughputSpeedLoss: {
        sampleSize: 3,
      },
      plan: {
        sampleSize: 3,
        latencyAverageMilliseconds: 100,
        generationSpeedAverage: 100,
        throughputSpeedAverage: 100,
      },
    })
    expect(report.summary.attribution.generationSpeedLoss.average)
      .toBeCloseTo(generationSpeedLossAverage, 10)
    expect(report.summary.attribution.generationSpeedLoss.p50)
      .toBeCloseTo(secondFormalGenerationSpeedLoss, 10)
    expect(report.summary.attribution.generationSpeedLoss.p95)
      .toBeCloseTo(firstFormalGenerationSpeedLoss, 10)
    expect(report.summary.attribution.throughputSpeedLoss.average)
      .toBeCloseTo(throughputSpeedLossAverage, 10)
    expect(report.summary.attribution.throughputSpeedLoss.p50)
      .toBeCloseTo(secondFormalThroughputSpeedLoss, 10)
    expect(report.summary.attribution.throughputSpeedLoss.p95)
      .toBeCloseTo(firstFormalThroughputSpeedLoss, 10)
    const formal = report.requests.filter((request) => request.phase === 'formal')
    expect(formal.map((request) => request.attribution?.gatewayLatencyMilliseconds)).toEqual([
      -15,
      -21,
      -27,
      null,
    ])
    expect(formal.map((request) => request.attribution?.gatewayDurationMilliseconds)).toEqual([
      40,
      14,
      -12,
      null,
    ])
    expect(formal[0]?.attribution).toMatchObject({
      mimicaiServiceLatencyMilliseconds: 10,
      gatewayEmptyLatencyMilliseconds: 5,
      gatewayPayloadLatencyMilliseconds: -20,
      gatewayDurationMilliseconds: 40,
      validity: 'valid',
    })
    expect(formal[0]?.attribution?.generationSpeedLoss)
      .toBeCloseTo(firstFormalGenerationSpeedLoss, 6)
    expect(formal[0]?.attribution?.throughputSpeedLoss)
      .toBeCloseTo(firstFormalThroughputSpeedLoss, 6)
    expect(formal[1]?.attribution?.generationSpeedLoss)
      .toBeCloseTo(secondFormalGenerationSpeedLoss, 6)
    expect(formal[1]?.attribution?.throughputSpeedLoss)
      .toBeCloseTo(secondFormalThroughputSpeedLoss, 6)
    expect(formal[2]?.attribution?.throughputSpeedLoss).toBeCloseTo(0, 6)
  })

  it('queries lightweight request evidence with server-side search, filters, sorting and paging', async () => {
    const executionId = await seedReport()
    const query = async (body: Record<string, unknown>) => {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/execution/request/query/${executionId}`,
        payload: body,
      })
      expect(response.statusCode).toBe(200)
      return response.json<{
        data: {
          total: number
          list: Array<{
            id: string
            phase: string
            stage: string
            sequence: number
            concurrency: number | null
            probeEndpoint: 'gateway' | 'mimicai' | null
            probePurpose: 'startup' | 'measurement' | null
            succeeded: boolean
            statusCode: number | null
            errorCode: string | null
            attributionStatus: string | null
            latencyMilliseconds: number | null
            totalDurationMilliseconds: number | null
            gatewayLatencyMilliseconds: number | null
            gatewayDurationMilliseconds: number | null
            generationSpeedLoss: number | null
            throughputSpeedLoss: number | null
          }>
        }
      }>().data
    }

    const firstPage = await query({
      filter: {},
      paging: { index: 1, size: 2 },
      sort: [{ key: 'startedTime', order: 'ASC' }],
    })
    expect(firstPage.total).toBe(12)
    expect(firstPage.list.map((item) => [item.phase, item.sequence, item.stage])).toEqual([
      ['probe', 0, 'fixed'],
      ['probe', 1, 'fixed'],
    ])
    expect(firstPage.list[0]).not.toHaveProperty('details')
    expect(firstPage.list[0]).not.toHaveProperty('path')
    expect(firstPage.list[1]).toMatchObject({
      attributionStatus: 'not_applicable',
      probePurpose: 'measurement',
      latencyMilliseconds: 10,
      totalDurationMilliseconds: 10,
      gatewayLatencyMilliseconds: null,
      generationSpeedLoss: null,
      throughputSpeedLoss: null,
    })

    const latencySorted = await query({
      filter: { phases: ['formal'] },
      paging: { index: 1, size: 4 },
      sort: [{ key: 'gatewayLatencyMilliseconds', order: 'ASC' }],
    })
    expect(latencySorted.total).toBe(4)
    expect(latencySorted.list.map((item) => item.gatewayLatencyMilliseconds)).toEqual([
      -27,
      -21,
      -15,
      null,
    ])
    expect(latencySorted.list.map((item) => item.attributionStatus)).toEqual([
      'valid',
      'valid',
      'valid',
      'unavailable',
    ])
    const durationSorted = await query({
      filter: { phases: ['formal'] },
      paging: { index: 1, size: 4 },
      sort: [{ key: 'gatewayDurationMilliseconds', order: 'ASC' }],
    })
    expect(durationSorted.list.map((item) => item.gatewayDurationMilliseconds)).toEqual([
      -12,
      14,
      40,
      null,
    ])

    const mixedDurationSorted = await query({
      filter: {},
      paging: { index: 1, size: 20 },
      sort: [{ key: 'latencyOrProbeDurationMilliseconds', order: 'ASC' }],
    })
    expect(mixedDurationSorted.list.slice(0, 3).map((item) => (
      item.gatewayLatencyMilliseconds
    ))).toEqual([-27, -21, -15])
    expect(mixedDurationSorted.list.slice(3, 11).map((item) => (
      item.phase === 'probe' ? item.totalDurationMilliseconds : null
    ))).toEqual([10, 11, 12, 13, 15, 16, 17, 18])
    expect(mixedDurationSorted.list.slice(11).every((item) => (
      item.phase !== 'probe' && item.gatewayLatencyMilliseconds === null
    ))).toBe(true)

    const speedLossSorted = await query({
      filter: { phases: ['formal'] },
      paging: { index: 1, size: 4 },
      sort: [{ key: 'speedLoss', order: 'ASC' }],
    })
    const speedLosses = speedLossSorted.list.map((item) => (
      item.generationSpeedLoss ?? item.throughputSpeedLoss
    ))
    expect(speedLosses[0]).toBeCloseTo(thirdFormalGenerationSpeedLoss, 6)
    expect(speedLosses[1]).toBeCloseTo(secondFormalGenerationSpeedLoss, 6)
    expect(speedLosses[2]).toBeCloseTo(firstFormalGenerationSpeedLoss, 6)
    expect(speedLosses[3]).toBeNull()

    const failed = await query({
      filter: {
        keyword: 'HTTP_502 失败',
        phases: ['formal'],
        result: 'failed',
      },
      paging: { index: 1, size: 20 },
    })
    expect(failed.total).toBe(1)
    expect(failed.list[0]).toMatchObject({
      phase: 'formal',
      sequence: 3,
      succeeded: false,
      statusCode: 502,
      errorCode: 'HTTP_502',
      attributionStatus: 'unavailable',
      gatewayLatencyMilliseconds: null,
      gatewayDurationMilliseconds: null,
      generationSpeedLoss: null,
      throughputSpeedLoss: null,
    })

    const sequence = await query({
      filter: {
        keyword: '请求 2',
        phases: ['formal'],
      },
      paging: { index: 1, size: 20 },
    })
    expect(sequence.total).toBe(1)
    expect(sequence.list[0]).toMatchObject({
      phase: 'formal',
      sequence: 1,
    })

    const validAttribution = await query({
      filter: {
        phases: ['formal'],
        attribution: 'valid',
        concurrency: 2,
      },
      paging: { index: 1, size: 20 },
    })
    expect(validAttribution.total).toBe(3)
    expect(validAttribution.list.every((item) => item.attributionStatus === 'valid')).toBe(true)

    const secondPage = await query({
      filter: {
        phases: ['formal'],
        attribution: 'valid',
      },
      paging: { index: 2, size: 2 },
      sort: [{ key: 'gatewayLatencyMilliseconds', order: 'DESC' }],
    })
    expect(secondPage.total).toBe(3)
    expect(secondPage.list).toHaveLength(1)
    expect(secondPage.list[0]?.gatewayLatencyMilliseconds).toBe(-27)

    const purpose = await query({
      filter: { keyword: '批前测量' },
      paging: { index: 1, size: 20 },
    })
    expect(purpose.total).toBe(8)
    expect(purpose.list.every((item) => (
      item.phase === 'probe'
      && item.stage === 'fixed'
      && item.probePurpose === 'measurement'
    ))).toBe(true)

    const measurementPurpose = await query({
      filter: { phases: ['probe'], probePurpose: 'measurement' },
      paging: { index: 1, size: 20 },
    })
    expect(measurementPurpose.total).toBe(8)
    expect(measurementPurpose.list.every((item) => item.probePurpose === 'measurement')).toBe(true)

    const gatewayProbes = await query({
      filter: { keyword: '经目标网关', phases: ['probe'] },
      paging: { index: 1, size: 20 },
    })
    expect(gatewayProbes.total).toBe(4)
    expect(gatewayProbes.list.every((item) => item.probeEndpoint === 'gateway')).toBe(true)

    const fixedFormal = await query({
      filter: { keyword: '固定并发正式测量' },
      paging: { index: 1, size: 20 },
    })
    expect(fixedFormal.total).toBe(4)
    expect(fixedFormal.list.every((item) => (
      item.phase === 'formal' && item.stage === 'fixed'
    ))).toBe(true)
  })

  it('searches startup preflight separately and excludes it from measurement totals', async () => {
    const executionId = await seedReport()
    const startedTime = new Date('2026-12-15T03:00:00.000Z')
    const startupContext = {
      ...observationContext,
      batchId: 'startup-batch',
      stage: 'startup',
    }
    await testApp.stores.database.comparisonGroup.create({
      data: {
        id: 'startup-report-group',
        executionId,
        purpose: 'Startup',
        sequence: 4,
        batchId: 'startup-batch',
        startedTime,
      },
    })
    await createObservationFixtures(testApp.stores.database, [
      observationFixture({
        requestId: 'startup-gateway-probe',
        scopeKey: `run:${executionId}:Probe:startup:gateway`,
        source: 'Test',
        phase: 'Probe',
        trigger: 'manual',
        executionId,
        comparisonGroupId: 'startup-report-group',
        probeEndpoint: 'TargetGateway',
        sequence: 8,
        offsetMilliseconds: 0,
        context: startupContext,
        startedTime,
        finishedTime: new Date(startedTime.getTime() + 15),
        succeeded: true,
        latencyMilliseconds: 15,
        totalDurationMilliseconds: 15,
      }),
      observationFixture({
        requestId: 'startup-mimicai-probe',
        scopeKey: `run:${executionId}:Probe:startup:mimicai`,
        source: 'Test',
        phase: 'Probe',
        trigger: 'manual',
        executionId,
        comparisonGroupId: 'startup-report-group',
        probeEndpoint: 'MimicaiService',
        sequence: 9,
        offsetMilliseconds: 0,
        context: startupContext,
        startedTime,
        finishedTime: new Date(startedTime.getTime() + 10),
        succeeded: true,
        latencyMilliseconds: 10,
        totalDurationMilliseconds: 10,
      }),
    ])

    const queryResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/request/query/${executionId}`,
      payload: {
        filter: { phases: ['probe'], probePurpose: 'startup' },
        paging: { index: 1, size: 20 },
        sort: [{ key: 'sequence', order: 'ASC' }],
      },
    })
    expect(queryResponse.statusCode).toBe(200)
    const query = queryResponse.json<{
      data: {
        total: number
        list: Array<{
          phase: string
          stage: string
          probeEndpoint: string | null
          probePurpose: 'startup' | 'measurement' | null
          totalDurationMilliseconds: number | null
        }>
      }
    }>().data
    expect(query.total).toBe(2)
    expect(query.list).toEqual([
      expect.objectContaining({
        phase: 'probe',
        stage: 'startup',
        probeEndpoint: 'gateway',
        probePurpose: 'startup',
        totalDurationMilliseconds: 15,
      }),
      expect.objectContaining({
        phase: 'probe',
        stage: 'startup',
        probeEndpoint: 'mimicai',
        probePurpose: 'startup',
        totalDurationMilliseconds: 10,
      }),
    ])

    const reportResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/get/${executionId}`,
    })
    expect(reportResponse.statusCode).toBe(200)
    const report = reportResponse.json<ReportResponse>().data
    expect(report.probeRequestCount).toBe(10)
    expect(report.summary.attribution.comparisons).toEqual({ total: 4, complete: 3 })
    expect(report.summary.attribution.probes).toEqual({
      gatewayTotal: 4,
      gatewaySuccessful: 4,
      gatewayFailed: 0,
      mimicaiTotal: 4,
      mimicaiSuccessful: 4,
      mimicaiFailed: 0,
    })
  })

  it('loads complete request evidence on demand without returning it in the query list', async () => {
    const executionId = await seedReport()
    const queryResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/request/query/${executionId}`,
      payload: {
        filter: { phases: ['formal'] },
        paging: { index: 1, size: 20 },
        sort: [{ key: 'sequence', order: 'ASC' }],
      },
    })
    expect(queryResponse.statusCode).toBe(200)
    const observationId = queryResponse.json<{
      data: { list: Array<{ id: string }> }
    }>().data.list[0]?.id
    expect(observationId).toBeTypeOf('string')

    const detailResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/request/get/${observationId}`,
    })
    expect(detailResponse.statusCode).toBe(200)
    const detail = detailResponse.json<{
      data: {
        phase: string
        sequence: number
        path: string
        totalDurationMilliseconds: number
        attributionStatus: string
        gatewayLatencyMilliseconds: number | null
        gatewayDurationMilliseconds: number | null
        attribution: {
          plannedLatencyMilliseconds: number | null
          mimicaiServiceLatencyMilliseconds: number | null
          gatewayEmptyLatencyMilliseconds: number | null
          gatewayPayloadLatencyMilliseconds: number | null
          gatewayDurationMilliseconds: number | null
          validity: string
        } | null
        details: Record<string, unknown> | null
      }
    }>().data
    expect(detail).toMatchObject({
      phase: 'formal',
      sequence: 0,
      path: '/v1/chat/completions',
      totalDurationMilliseconds: 1_050,
      attributionStatus: 'valid',
      gatewayLatencyMilliseconds: -15,
      gatewayDurationMilliseconds: 40,
      attribution: {
        plannedLatencyMilliseconds: 100,
        mimicaiServiceLatencyMilliseconds: 10,
        gatewayEmptyLatencyMilliseconds: 5,
        gatewayPayloadLatencyMilliseconds: -20,
        gatewayDurationMilliseconds: 40,
        validity: 'valid',
      },
    })
    expect(detail.details).toMatchObject({
      note: 'first, "quoted"\nnext line',
    })
  })

  it('serves terminal report lists from immutable persisted snapshots', async () => {
    const executionId = await seedReport()
    await testApp.stores.database.testExecution.update({
      where: { id: executionId },
      data: { status: 'Success', finishedTime: new Date() },
    })

    const query = {
      filter: {},
      paging: { index: 1, size: 20 },
      sort: [{ key: 'createdTime', order: 'DESC' }],
    }
    const first = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: query,
    })
    expect(first.statusCode).toBe(200)
    const firstItem = first.json<{
      data: {
        total: number
        list: Array<Record<string, unknown> & {
          id: string
          requestCount: number
          conclusion: {
            validity: string
            formal: { total: number; usable: number }
            primaryUnit: { key: string } | null
          }
        }>
      }
    }>().data.list.find((item) => item.id === executionId)
    expect(firstItem).toMatchObject({
      id: executionId,
      requestCount: 12,
      conclusion: {
        validity: 'valid',
        formal: {
          total: 4,
          usable: 3,
        },
      },
      turbo: null,
    })
    expect(firstItem?.conclusion.primaryUnit?.key).toBeTypeOf('string')
    expect(firstItem).not.toHaveProperty('config')
    expect(firstItem).not.toHaveProperty('summary')

    const sourceRun = await testApp.stores.database.testExecution.findUniqueOrThrow({
      where: { id: executionId },
    })
    const secondaryEnvironment = {
      ...(sourceRun.environment as Record<string, unknown>),
      gatewayId: 'gateway-report-secondary',
      gatewayName: '备用报告网关',
    }
    const secondaryRun = await testApp.stores.database.testExecution.create({
      data: {
        id: 'report-secondary',
        taskName: '定时巡检报告',
        testSpecificationId: sourceRun.testSpecificationId,
        environment: secondaryEnvironment,
        environmentFingerprint: digestJson(secondaryEnvironment),
        trigger: 'schedule',
        status: 'Success',
        startedTime: new Date('2026-12-16T08:00:00.000Z'),
        finishedTime: new Date('2026-12-16T08:00:02.000Z'),
      },
    })

    const sortedResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: {
        filter: {},
        paging: { index: 1, size: 20 },
        sort: [{ key: 'requestCount', order: 'DESC' }],
      },
    })
    expect(sortedResponse.statusCode).toBe(200)
    const sorted = sortedResponse.json<{
      data: { total: number; list: Array<{ id: string; requestCount: number }> }
    }>().data
    expect(sorted.total).toBe(2)
    expect(sorted.list.map((item) => item.id)).toEqual([executionId, secondaryRun.id])
    expect(sorted.list.map((item) => item.requestCount)).toEqual([12, 0])

    const pagedResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: {
        filter: {},
        paging: { index: 2, size: 1 },
        sort: [{ key: 'requestCount', order: 'ASC' }],
      },
    })
    expect(pagedResponse.statusCode).toBe(200)
    const paged = pagedResponse.json<{
      data: { total: number; list: Array<{ id: string }> }
    }>().data
    expect(paged.total).toBe(2)
    expect(paged.list.map((item) => item.id)).toEqual([executionId])

    const gatewayFilterResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: {
        filter: { gatewayId: secondaryEnvironment.gatewayId },
        paging: { index: 1, size: 20 },
      },
    })
    expect(gatewayFilterResponse.statusCode).toBe(200)
    const gatewayFilter = gatewayFilterResponse.json<{
      data: { total: number; list: Array<{ id: string; taskName: string }> }
    }>().data
    expect(gatewayFilter.total).toBe(1)
    expect(gatewayFilter.list[0]).toMatchObject({
      id: secondaryRun.id,
      taskName: '定时巡检报告',
    })

    const keywordFilterResponse = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: {
        filter: { keyword: '备用报告网关' },
        paging: { index: 1, size: 20 },
      },
    })
    expect(keywordFilterResponse.statusCode).toBe(200)
    const keywordFilter = keywordFilterResponse.json<{
      data: { total: number; list: Array<{ id: string }> }
    }>().data
    expect(keywordFilter.total).toBe(1)
    expect(keywordFilter.list[0]?.id).toBe(secondaryRun.id)

    await testApp.stores.database.observation.deleteMany({ where: { executionId } })
    const afterDeletion = await testApp.app.inject({
      method: 'POST',
      url: '/test/execution/query',
      payload: query,
    })
    expect(afterDeletion.statusCode).toBe(200)
    const persistedItem = afterDeletion.json<{
      data: {
        list: Array<{
          id: string
          requestCount: number
          conclusion: { validity: string; formal: { total: number } }
        }>
      }
    }>().data.list.find((item) => item.id === executionId)
    expect(persistedItem).toMatchObject({
      requestCount: 12,
      conclusion: {
        validity: 'valid',
        formal: { total: 4 },
      },
    })
  })

  it('exports a Markdown report and a complete escaped CSV of every request', async () => {
    const executionId = await seedReport()

    const markdown = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/export/${executionId}`,
      payload: { format: 'markdown' },
    })
    expect(markdown.statusCode).toBe(200)
    const markdownData = markdown.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(markdownData).toMatchObject({
      filename: `mimicai-report-${executionId.slice(0, 8)}.md`,
      contentType: 'text/markdown; charset=utf-8',
    })
    expect(markdownData.content).toContain('# MimicAI 测试报告：实时报告验收')
    expect(markdownData.content).toContain('## 指标明细')
    expect(markdownData.content).toContain('## 网关损耗测算')
    expect(markdownData.content).toContain('| 请求协议 | openai-chat-completions |')
    expect(markdownData.content).toContain('| 请求数据集 | 协议自动构造请求 |')
    expect(markdownData.content).toContain('| 响应来源 | 按实际上游协议自动生成 |')
    expect(markdownData.content).not.toContain('| 请求数据 |')
    expect(markdownData.content).not.toContain('通用 Prompt')
    expect(markdownData.content).not.toContain('| 模型 |')
    expect(markdownData.content).toContain(
      '测算只读取实际执行的不可变 SimulationPlan 与观测事实，不读取任务配置中的期望值。',
    )
    expect(markdownData.content).toContain('### 测算摘要')
    expect(markdownData.content).toContain('### 批前对照与探测')
    expect(markdownData.content).toContain('完整批前对照（正式请求） | 3 / 4')
    expect(markdownData.content).toContain('经目标网关批前探测（参与测算） | 4 / 4')
    expect(markdownData.content).toContain('MimicAI 自测探测（参与测算） | 4 / 4')
    expect(markdownData.content).toContain('启动预检不进入以上统计，也不进入损耗公式。')
    expect(markdownData.content).toContain('-21.00 ms / -21.00 ms / -15.00 ms')
    expect(markdownData.content).toContain('14.00 ms / 14.00 ms / 40.00 ms')
    expect(markdownData.content).toContain('3.71% / 3.74% / 5.76%')
    expect(markdownData.content).toContain('2.40% / 2.44% / 4.76%')
    expect(markdownData.content).toContain(
      '延迟 100.00 ms，生成速度 100.00 token/s，吞吐速度 100.00 token/s',
    )
    expect(markdownData.content).toContain('mimicai-attribution-v6')
    expect(markdownData.content).toContain('-21.00 ms')
    expect(markdownData.content).toContain('95% CI')
    expect(markdownData.content).toContain('4.76%')
    expect(markdownData.content).toContain('2.44%')
    expect(markdownData.content).toContain('### 请求执行')
    expect(markdownData.content).toContain('## 计算口径')
    expect(markdownData.content).toContain(
      '报告测试网关LatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - mimicaiServiceLatencyMilliseconds',
    )
    expect(markdownData.content).toContain(
      '报告测试网关DurationMilliseconds = observedTotalDurationMilliseconds - plannedTotalDurationMilliseconds - mimicaiServiceLatencyMilliseconds',
    )
    expect(markdownData.content).toContain(
      'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    )
    expect(markdownData.content).toContain(
      'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    )
    expect(markdownData.content).toContain(
      'generationDurationMilliseconds = totalDurationMilliseconds - latencyMilliseconds',
    )
    expect(markdownData.content).toContain(
      'generationSpeed = outputUnits / (generationDurationMilliseconds / 1000)',
    )
    expect(markdownData.content).toContain(
      'throughputSpeed = (inputUnits + outputUnits) / (totalDurationMilliseconds / 1000)',
    )
    expect(markdownData.content).toContain(
      'plannedGenerationSpeed = plan.outputUnits / (plan.generationDurationMilliseconds / 1000)',
    )
    expect(markdownData.content).toContain(
      'plannedThroughputSpeed = (plan.inputUnits + plan.outputUnits) / (plan.totalDurationMilliseconds / 1000)',
    )
    expect(markdownData.content).toContain(
      '生成速度只使用首内容之后的生成阶段，吞吐速度使用完整请求耗时。',
    )
    expect(markdownData.content).toContain(
      'mimicaiServiceLatencyMilliseconds = directMimicaiProbeDurationMilliseconds',
    )
    expect(markdownData.content).not.toContain('max(0')
    expect(markdownData.content).toContain('空任务探测（含启动预检） | 8')
    expect(markdownData.content).toContain('正式请求 | 4')
    expect(markdownData.content).toContain(
      '目标网关可用性 | 87.50%（7 成功 / 1 失败 / 0 已排除 / 8 目标网关请求）',
    )
    expect(markdownData.content).toContain('### 首内容延迟')
    expect(markdownData.content).not.toContain('TTFT')
    expect(markdownData.content).toContain('Token/s')
    expect(markdownData.content).toContain('输入 Token |')
    expect(markdownData.content).toContain('### 测量仪器诊断')
    expect(markdownData.content).toContain('mimicai-instrument-health-v3')
    expect(markdownData.content).toContain('25.0%')
    expect(markdownData.content).toContain('6.2 ms')
    expect(markdownData.content).toContain('4/100')

    const csv = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/export/${executionId}`,
      payload: { format: 'csv' },
    })
    expect(csv.statusCode).toBe(200)
    const csvData = csv.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(csvData).toMatchObject({
      filename: `mimicai-report-${executionId.slice(0, 8)}.csv`,
      contentType: 'text/csv; charset=utf-8',
    })
    const rows = parseCsv(csvData.content)
    expect(rows).toHaveLength(13)
    expect(rows[0]).toEqual(expect.arrayContaining([
      'phase',
      'stage',
      'latencyMilliseconds',
      'totalDurationMilliseconds',
      'comparisonGroupId',
      'probeEndpoint',
      'probePurpose',
      'requestProtocol',
      'responseSource',
      'expectedResponseProtocol',
      'responseProtocol',
      'attributionUnitKey',
      'plannedLatencyMilliseconds',
      'mimicaiServiceLatencyMilliseconds',
      'gatewayEmptyLatencyMilliseconds',
      'gatewayPayloadLatencyMilliseconds',
      'gatewayLatencyMilliseconds',
      'gatewayDurationMilliseconds',
      'generationSpeedLoss',
      'throughputSpeedLoss',
      'planAssociationValid',
      'attributionValidity',
      'attributionValidityReasons',
      'methodologyVersion',
      'instrumentHealthValidity',
      'instrumentHealthSampleCount',
      'instrumentEventLoopP95Milliseconds',
      'instrumentTimerDriftMilliseconds',
      'instrumentQueueDepth',
      'instrumentQueueCapacity',
      'instrumentQueueOverflowCount',
      'instrumentBufferOverflowCount',
      'instrumentBufferDroppedCount',
      'instrumentWriteLatencyMilliseconds',
      'instrumentCpuPercent',
      'instrumentMemoryUsedRatio',
      'instrumentHealthPolicyVersion',
      'instrumentHealthReasons',
      'inputUnits',
      'generationSpeed',
      'throughputSpeed',
      'usageUnit',
    ]))
    expect(rows.slice(1).map((row) => row[0])).toEqual([
      'probe',
      'probe',
      'probe',
      'probe',
      'probe',
      'probe',
      'probe',
      'probe',
      'formal',
      'formal',
      'formal',
      'formal',
    ])
    const stageIndex = rows[0]?.indexOf('stage') ?? -1
    expect(rows[1]?.[stageIndex]).toBe('fixed')
    expect(rows[9]?.[stageIndex]).toBe('fixed')
    const usageUnitIndex = rows[0]?.indexOf('usageUnit') ?? -1
    expect(rows[1]?.[usageUnitIndex]).toBe('token')
    const gatewayLatencyIndex = rows[0]?.indexOf('gatewayLatencyMilliseconds') ?? -1
    expect(rows[9]?.[gatewayLatencyIndex]).toBe('-15')
    expect(rows[10]?.[gatewayLatencyIndex]).toBe('-21')
    expect(rows[11]?.[gatewayLatencyIndex]).toBe('-27')
    expect(rows[12]?.[gatewayLatencyIndex]).toBe('')
    const gatewayDurationIndex = rows[0]?.indexOf('gatewayDurationMilliseconds') ?? -1
    expect(rows[9]?.[gatewayDurationIndex]).toBe('40')
    expect(rows[10]?.[gatewayDurationIndex]).toBe('14')
    expect(rows[11]?.[gatewayDurationIndex]).toBe('-12')
    expect(rows[12]?.[gatewayDurationIndex]).toBe('')
    const plannedLatencyIndex = rows[0]?.indexOf('plannedLatencyMilliseconds') ?? -1
    expect(rows[9]?.[plannedLatencyIndex]).toBe('100')
    const mimicaiServiceIndex = rows[0]?.indexOf('mimicaiServiceLatencyMilliseconds') ?? -1
    const gatewayEmptyIndex = rows[0]?.indexOf('gatewayEmptyLatencyMilliseconds') ?? -1
    const gatewayPayloadIndex = rows[0]?.indexOf('gatewayPayloadLatencyMilliseconds') ?? -1
    expect(rows[9]?.[mimicaiServiceIndex]).toBe('10')
    expect(rows[9]?.[gatewayEmptyIndex]).toBe('5')
    expect(rows[9]?.[gatewayPayloadIndex]).toBe('-20')
    const comparisonGroupIndex = rows[0]?.indexOf('comparisonGroupId') ?? -1
    expect(rows[9]?.[comparisonGroupIndex]).toBe('report-group-0')
    const probePurposeIndex = rows[0]?.indexOf('probePurpose') ?? -1
    expect(rows.slice(1, 9).every((row) => row[probePurposeIndex] === 'measurement')).toBe(true)
    expect(rows[9]?.[probePurposeIndex]).toBe('')
    const detailsIndex = rows[0]?.indexOf('details') ?? -1
    expect(rows[9]?.[detailsIndex]).toContain('\\"quoted\\"')
    expect(rows[9]?.[detailsIndex]).toContain('\\nnext line')
    const healthValidityIndex = rows[0]?.indexOf('instrumentHealthValidity') ?? -1
    const healthSamplesIndex = rows[0]?.indexOf('instrumentHealthSampleCount') ?? -1
    const eventLoopIndex = rows[0]?.indexOf('instrumentEventLoopP95Milliseconds') ?? -1
    expect(rows[9]?.[healthValidityIndex]).toBe('valid')
    expect(rows[9]?.[healthSamplesIndex]).toBe('1')
    expect(rows[9]?.[eventLoopIndex]).toBe('6.2')
  })

  it('marks insufficient samples and missing plans as invalid in the report contract', async () => {
    const executionId = await seedReport()
    await Promise.all([
      testApp.stores.database.observation.deleteMany({
        where: {
          executionId,
          phase: 'Formal',
          sequence: { in: [1, 2] },
        },
      }),
    ])

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/execution/get/${executionId}`,
    })
    expect(response.statusCode).toBe(200)
    const report = response.json<ReportResponse>().data
    const unit = report.summary.attribution.units[0]
    expect(unit?.result.validity).toBe('invalid')
    expect(unit?.result.counts).toMatchObject({
      formalTotal: 2,
      formalSuccessful: 1,
      formalUsable: 1,
      comparisonTotal: 2,
      comparisonComplete: 1,
    })
    expect(unit?.result.gatewayLatency).toMatchObject({
      estimateMilliseconds: -15,
      sampleSize: 1,
    })
    expect(unit?.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'INSUFFICIENT_FORMAL_SAMPLES',
        'INSUFFICIENT_COMPARISON_GROUPS',
      ]),
    )
    const formal = report.requests.filter((request) => request.phase === 'formal')
    expect(formal[0]?.attribution?.gatewayLatencyMilliseconds).toBe(-15)
    expect(formal[1]?.attribution?.gatewayLatencyMilliseconds).toBeNull()
    expect(formal.map((request) => request.attribution?.validity)).toEqual(['valid', 'invalid'])
  })
})
