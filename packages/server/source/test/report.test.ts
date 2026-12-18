import { digestJson } from '@helpers/canonical-json'
import { ensureExperimentSpecification } from '@modules/experiment/persistence'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'
import {
  createObservationFixtures,
  experimentUnitFixture,
  observationFixture,
} from './support/observation-fixtures'

interface ReportResponse {
  data: {
    status: string
    requestCount: number
    formalRequestCount: number
    probeRequestCount: number
    warmupRequestCount: number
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
      attribution: {
        validity: 'valid' | 'degraded' | 'invalid'
        validityReasons: Array<{ code: string }>
        methodologyVersion: string | null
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
            speedLoss: {
              generation: { estimate: number } | null
              throughput: { estimate: number } | null
            }
          }
        }>
      }
    }
    requests: Array<{
      phase: string
      sequence: number
      succeeded: boolean
      latencyMilliseconds: number | null
      totalDurationMilliseconds: number
      attribution: {
        mimicaiServiceLatencyMilliseconds: number | null
        gatewayEmptyLatencyMilliseconds: number | null
        gatewayPayloadLatencyMilliseconds: number | null
        gatewayLatencyMilliseconds: number | null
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
    connectionMode: 'shared-agent',
    protocol: 'openai-chat-completions',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestDigest: 'sha256-request',
  } as const
  const plan = {
    protocol: 'openai-chat-completions',
    streaming: true,
    associationValid: true,
    timing: {
      latencyMilliseconds: 100,
      generationSpeed: 100,
      generationDurationMilliseconds: 1000,
      totalDurationMilliseconds: 1100,
      inputUnits: 10,
      outputUnits: 90,
    },
  } as const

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
    const experimentSpecification = await ensureExperimentSpecification(database, {
      gatewayEndpointId: 'gateway-report-openai-chat-completions',
      datasetRevisionId: null,
      requestConfiguration: {
        model: 'mimicai-demo',
        prompt: null,
        streaming: true,
      },
      executionConfiguration: {
        concurrency: 2,
        turbo: false,
        requestsPerStage: 10,
        warmupRequests: 0,
        timeoutMilliseconds: 120_000,
        connectionMode: 'shared-agent',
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
      version: 1,
      gatewayId: 'gateway-report',
      gatewayName: '报告测试网关',
      gatewayEndpointId: 'gateway-report-openai-chat-completions',
      gatewayBaseUrl: 'http://gateway.test',
      mimicaiBaseUrl: 'http://mimicai.test',
      protocol: 'openai-chat-completions',
      datasetRevisionId: null,
      datasetName: null,
    } as const
    const run = await database.experimentRun.create({
      data: {
        taskName: '实时报告验收',
        experimentSpecificationId: experimentSpecification.id,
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
    const warmupContext = {
      ...observationContext,
      phase: 'warmup' as const,
      stage: 'warmup',
      concurrency: 1,
      batchId: 'warmup-batch',
      requestDigest: 'sha256-warmup',
    }
    const [formalUnit, warmupUnit] = await Promise.all([
      database.experimentUnit.create({
        data: experimentUnitFixture(run.id, formalContext),
      }),
      database.experimentUnit.create({
        data: experimentUnitFixture(run.id, warmupContext),
      }),
    ])
    await database.comparisonGroup.createMany({
      data: [0, 1, 2, 3].map((sequence) => ({
        id: `report-group-${sequence}`,
        runId: run.id,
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
        source: 'Experiment',
        phase: 'Probe',
        trigger: 'manual',
        runId: run.id,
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
    const warmup = observationFixture({
      requestId: 'warmup-0',
      scopeKey: `run:${run.id}:Warmup:0`,
      source: 'Experiment',
      phase: 'Warmup',
      trigger: 'manual',
      runId: run.id,
      unitId: warmupUnit.id,
      sequence: 0,
      offsetMilliseconds: 0,
      context: warmupContext,
      startedTime: new Date(startedTime.getTime() + 100),
      finishedTime: new Date(startedTime.getTime() + 500),
      succeeded: true,
      latencyMilliseconds: 150,
      totalDurationMilliseconds: 400,
    })
    const formal = [
      {
        sequence: 0,
        offsetMilliseconds: 0,
        startedOffsetMilliseconds: 600,
        latencyMilliseconds: 95,
        totalDurationMilliseconds: 1_050,
        generationSpeed: 120,
        throughputSpeed: 110,
        metadata: { note: 'first, "quoted"\nnext line' } as const,
      },
      {
        sequence: 1,
        offsetMilliseconds: 100,
        startedOffsetMilliseconds: 700,
        latencyMilliseconds: 90,
        totalDurationMilliseconds: 1_025,
        generationSpeed: 110,
        throughputSpeed: 120,
      },
      {
        sequence: 2,
        offsetMilliseconds: 200,
        startedOffsetMilliseconds: 800,
        latencyMilliseconds: 85,
        totalDurationMilliseconds: 1_000,
        generationSpeed: 115,
        throughputSpeed: 130,
      },
      {
        sequence: 3,
        offsetMilliseconds: 300,
        startedOffsetMilliseconds: 900,
        latencyMilliseconds: null,
        totalDurationMilliseconds: 200,
        generationSpeed: null,
        throughputSpeed: null,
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
        source: 'Experiment',
        phase: 'Formal',
        trigger: 'manual',
        runId: run.id,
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
        generationSpeed: item.generationSpeed,
        throughputSpeed: item.throughputSpeed,
        plan,
        errorCode: succeeded ? null : 'HTTP_502',
        ...(item.metadata === undefined ? {} : { metadata: item.metadata }),
      })
    })
    await createObservationFixtures(database, [...probes, warmup, ...formal])
    await database.instrumentSample.create({
      data: {
        role: 'experiment-executor',
        runId: run.id,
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
    const runId = await seedReport()
    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/run/get/${runId}`,
    })
    expect(response.statusCode).toBe(200)

    const report = response.json<ReportResponse>().data
    expect(report.status).toBe('Running')
    expect(report.requestCount).toBe(13)
    expect(report.probeRequestCount).toBe(8)
    expect(report.warmupRequestCount).toBe(1)
    expect(report.formalRequestCount).toBe(4)
    expect(report.requests.map((request) => request.phase)).toEqual([
      'warmup',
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
      latencyP50Milliseconds: 90,
      totalDurationP50Milliseconds: 1_025,
      inputUnits: 30,
      outputUnits: 270,
      totalUnits: 300,
      generationSpeedAverage: 115,
      throughputSpeedAverage: 120,
    })
    expect(report.summary.attribution.units).toHaveLength(1)
    expect(report.summary.attribution.units[0]?.instrumentHealth).toMatchObject({
      policyVersion: 'mimicai-instrument-health-v2',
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
      validity: 'degraded',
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
    })
    expect(report.summary.attribution.units[0]?.result.validityReasons.map((reason) => reason.code))
      .toContain('INCOMPLETE_COMPARISON_GROUPS')
    expect(report.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(-0.15, 6)
    expect(report.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(-0.2, 6)
    expect(report.summary.attribution).toMatchObject({
      validity: 'degraded',
      methodologyVersion: 'mimicai-attribution-v2',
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
      generationSpeedLoss: {
        sampleSize: 3,
      },
      throughputSpeedLoss: {
        sampleSize: 3,
      },
      plan: {
        sampleSize: 4,
        latencyAverageMilliseconds: 100,
        generationSpeedAverage: 100,
        throughputSpeedAverage: 100,
      },
    })
    expect(report.summary.attribution.generationSpeedLoss.average).toBeCloseTo(-0.15, 10)
    expect(report.summary.attribution.generationSpeedLoss.p50).toBeCloseTo(-0.15, 10)
    expect(report.summary.attribution.generationSpeedLoss.p95).toBeCloseTo(-0.1, 10)
    expect(report.summary.attribution.throughputSpeedLoss.average).toBeCloseTo(-0.2, 10)
    expect(report.summary.attribution.throughputSpeedLoss.p50).toBeCloseTo(-0.2, 10)
    expect(report.summary.attribution.throughputSpeedLoss.p95).toBeCloseTo(-0.1, 10)
    expect(report.summary.attribution.validityReasons.map((reason) => reason.code))
      .toContain('INCOMPLETE_COMPARISON_GROUPS')
    const formal = report.requests.filter((request) => request.phase === 'formal')
    expect(formal.map((request) => request.attribution?.gatewayLatencyMilliseconds)).toEqual([
      -15,
      -21,
      -27,
      null,
    ])
    expect(formal[0]?.attribution).toMatchObject({
      mimicaiServiceLatencyMilliseconds: 10,
      gatewayEmptyLatencyMilliseconds: 5,
      gatewayPayloadLatencyMilliseconds: -20,
      validity: 'degraded',
    })
    expect(formal[0]?.attribution?.generationSpeedLoss).toBeCloseTo(-0.2, 6)
    expect(formal[0]?.attribution?.throughputSpeedLoss).toBeCloseTo(-0.1, 6)
    expect(formal[1]?.attribution?.generationSpeedLoss).toBeCloseTo(-0.1, 6)
    expect(formal[2]?.attribution?.throughputSpeedLoss).toBeCloseTo(-0.3, 6)
  })

  it('queries lightweight request evidence with server-side search, filters, sorting and paging', async () => {
    const runId = await seedReport()
    const query = async (body: Record<string, unknown>) => {
      const response = await testApp.app.inject({
        method: 'POST',
        url: `/test/run/request/query/${runId}`,
        payload: body,
      })
      expect(response.statusCode).toBe(200)
      return response.json<{
        data: {
          total: number
          list: Array<{
            id: string
            phase: string
            sequence: number
            concurrency: number | null
            succeeded: boolean
            statusCode: number | null
            errorCode: string | null
            attributionStatus: string | null
            latencyMilliseconds: number | null
            gatewayLatencyMilliseconds: number | null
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
    expect(firstPage.total).toBe(13)
    expect(firstPage.list.map((item) => [item.phase, item.sequence])).toEqual([
      ['warmup', 0],
      ['probe', 0],
    ])
    expect(firstPage.list[0]).not.toHaveProperty('details')
    expect(firstPage.list[0]).not.toHaveProperty('path')
    expect(firstPage.list[1]).toMatchObject({
      attributionStatus: 'not_applicable',
      latencyMilliseconds: 15,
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
      'degraded',
      'degraded',
      'degraded',
      'unavailable',
    ])

    const speedLossSorted = await query({
      filter: { phases: ['formal'] },
      paging: { index: 1, size: 4 },
      sort: [{ key: 'speedLoss', order: 'ASC' }],
    })
    const speedLosses = speedLossSorted.list.map((item) => (
      item.generationSpeedLoss ?? item.throughputSpeedLoss
    ))
    expect(speedLosses[0]).toBeCloseTo(-0.2, 6)
    expect(speedLosses[1]).toBeCloseTo(-0.15, 6)
    expect(speedLosses[2]).toBeCloseTo(-0.1, 6)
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

    const degraded = await query({
      filter: {
        phases: ['formal'],
        attribution: 'degraded',
        concurrency: 2,
      },
      paging: { index: 1, size: 20 },
    })
    expect(degraded.total).toBe(3)
    expect(degraded.list.every((item) => item.attributionStatus === 'degraded')).toBe(true)

    const secondPage = await query({
      filter: {
        phases: ['formal'],
        attribution: 'degraded',
      },
      paging: { index: 2, size: 2 },
      sort: [{ key: 'gatewayLatencyMilliseconds', order: 'DESC' }],
    })
    expect(secondPage.total).toBe(3)
    expect(secondPage.list).toHaveLength(1)
    expect(secondPage.list[0]?.gatewayLatencyMilliseconds).toBe(-27)
  })

  it('loads complete request evidence on demand without returning it in the query list', async () => {
    const runId = await seedReport()
    const queryResponse = await testApp.app.inject({
      method: 'POST',
      url: `/test/run/request/query/${runId}`,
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
      url: `/test/run/request/get/${observationId}`,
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
        attribution: {
          plannedLatencyMilliseconds: number | null
          mimicaiServiceLatencyMilliseconds: number | null
          gatewayEmptyLatencyMilliseconds: number | null
          gatewayPayloadLatencyMilliseconds: number | null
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
      attributionStatus: 'degraded',
      gatewayLatencyMilliseconds: -15,
      attribution: {
        plannedLatencyMilliseconds: 100,
        mimicaiServiceLatencyMilliseconds: 10,
        gatewayEmptyLatencyMilliseconds: 5,
        gatewayPayloadLatencyMilliseconds: -20,
        validity: 'degraded',
      },
    })
    expect(detail.details).toMatchObject({
      note: 'first, "quoted"\nnext line',
    })
  })

  it('serves report lists from the projection without reading request facts', async () => {
    const runId = await seedReport()
    await testApp.stores.database.experimentRun.update({
      where: { id: runId },
      data: { status: 'Success', finishedTime: new Date() },
    })

    const query = {
      filter: {},
      paging: { index: 1, size: 20 },
      sort: [{ key: 'createdTime', order: 'DESC' }],
    }
    const first = await testApp.app.inject({
      method: 'POST',
      url: '/test/run/query',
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
    }>().data.list.find((item) => item.id === runId)
    expect(firstItem).toMatchObject({
      id: runId,
      requestCount: 13,
      conclusion: {
        validity: 'degraded',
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

    await testApp.stores.database.observation.deleteMany({ where: { runId } })
    const second = await testApp.app.inject({
      method: 'POST',
      url: '/test/run/query',
      payload: query,
    })
    expect(second.statusCode).toBe(200)
    const secondItem = second.json<{
      data: { list: Array<{ id: string; requestCount: number }> }
    }>().data.list.find((item) => item.id === runId)
    expect(secondItem?.requestCount).toBe(13)
  })

  it('exports a Markdown report and a complete escaped CSV of every phase', async () => {
    const runId = await seedReport()

    const markdown = await testApp.app.inject({
      method: 'POST',
      url: `/test/run/export/${runId}`,
      payload: { format: 'markdown' },
    })
    expect(markdown.statusCode).toBe(200)
    const markdownData = markdown.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(markdownData).toMatchObject({
      filename: `mimicai-report-${runId.slice(0, 8)}.md`,
      contentType: 'text/markdown; charset=utf-8',
    })
    expect(markdownData.content).toContain('# MimicAI 测试报告：实时报告验收')
    expect(markdownData.content).toContain('## 指标明细')
    expect(markdownData.content).toContain('## 网关归因')
    expect(markdownData.content).toContain('归因只读取实际执行的不可变 SimulationPlan')
    expect(markdownData.content).toContain('### 归因摘要')
    expect(markdownData.content).toContain('-21.00 ms / -21.00 ms / -15.00 ms')
    expect(markdownData.content).toContain('-15.00% / -15.00% / -10.00%')
    expect(markdownData.content).toContain('延迟 100.00 ms，生成速度 100.00 token/s')
    expect(markdownData.content).toContain('mimicai-attribution-v2')
    expect(markdownData.content).toContain('-21.00 ms')
    expect(markdownData.content).toContain('95% CI')
    expect(markdownData.content).toContain('-15.00%')
    expect(markdownData.content).toContain('-20.00%')
    expect(markdownData.content).toContain('### 请求执行')
    expect(markdownData.content).toContain('## 计算口径')
    expect(markdownData.content).toContain(
      '报告测试网关LatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - mimicaiServiceLatencyMilliseconds',
    )
    expect(markdownData.content).toContain(
      'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    )
    expect(markdownData.content).toContain(
      'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    )
    expect(markdownData.content).toContain(
      'mimicaiServiceLatencyMilliseconds = directMimicaiProbeDurationMilliseconds',
    )
    expect(markdownData.content).not.toContain('max(0')
    expect(markdownData.content).toContain('基础探测 | 8')
    expect(markdownData.content).toContain('预热请求 | 1')
    expect(markdownData.content).toContain('正式请求 | 4')
    expect(markdownData.content).toContain('### 首内容延迟')
    expect(markdownData.content).not.toContain('TTFT')
    expect(markdownData.content).toContain('Token/s')
    expect(markdownData.content).toContain('输入 Token |')
    expect(markdownData.content).toContain('### 测量仪器诊断')
    expect(markdownData.content).toContain('mimicai-instrument-health-v2')
    expect(markdownData.content).toContain('25.0%')
    expect(markdownData.content).toContain('6.2 ms')
    expect(markdownData.content).toContain('4/100')

    const csv = await testApp.app.inject({
      method: 'POST',
      url: `/test/run/export/${runId}`,
      payload: { format: 'csv' },
    })
    expect(csv.statusCode).toBe(200)
    const csvData = csv.json<{
      data: { filename: string; contentType: string; content: string }
    }>().data
    expect(csvData).toMatchObject({
      filename: `mimicai-report-${runId.slice(0, 8)}.csv`,
      contentType: 'text/csv; charset=utf-8',
    })
    const rows = parseCsv(csvData.content)
    expect(rows).toHaveLength(14)
    expect(rows[0]).toEqual(expect.arrayContaining([
      'phase',
      'latencyMilliseconds',
      'totalDurationMilliseconds',
      'comparisonGroupId',
      'probeEndpoint',
      'attributionUnitKey',
      'plannedLatencyMilliseconds',
      'mimicaiServiceLatencyMilliseconds',
      'gatewayEmptyLatencyMilliseconds',
      'gatewayPayloadLatencyMilliseconds',
      'gatewayLatencyMilliseconds',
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
      'warmup',
      'formal',
      'formal',
      'formal',
      'formal',
    ])
    const usageUnitIndex = rows[0]?.indexOf('usageUnit') ?? -1
    expect(rows[1]?.[usageUnitIndex]).toBe('token')
    const gatewayLatencyIndex = rows[0]?.indexOf('gatewayLatencyMilliseconds') ?? -1
    expect(rows[10]?.[gatewayLatencyIndex]).toBe('-15')
    expect(rows[11]?.[gatewayLatencyIndex]).toBe('-21')
    expect(rows[12]?.[gatewayLatencyIndex]).toBe('-27')
    expect(rows[13]?.[gatewayLatencyIndex]).toBe('')
    const plannedLatencyIndex = rows[0]?.indexOf('plannedLatencyMilliseconds') ?? -1
    expect(rows[10]?.[plannedLatencyIndex]).toBe('100')
    const mimicaiServiceIndex = rows[0]?.indexOf('mimicaiServiceLatencyMilliseconds') ?? -1
    const gatewayEmptyIndex = rows[0]?.indexOf('gatewayEmptyLatencyMilliseconds') ?? -1
    const gatewayPayloadIndex = rows[0]?.indexOf('gatewayPayloadLatencyMilliseconds') ?? -1
    expect(rows[10]?.[mimicaiServiceIndex]).toBe('10')
    expect(rows[10]?.[gatewayEmptyIndex]).toBe('5')
    expect(rows[10]?.[gatewayPayloadIndex]).toBe('-20')
    const comparisonGroupIndex = rows[0]?.indexOf('comparisonGroupId') ?? -1
    expect(rows[10]?.[comparisonGroupIndex]).toBe('report-group-0')
    const detailsIndex = rows[0]?.indexOf('details') ?? -1
    expect(rows[10]?.[detailsIndex]).toContain('\\"quoted\\"')
    expect(rows[10]?.[detailsIndex]).toContain('\\nnext line')
    const healthValidityIndex = rows[0]?.indexOf('instrumentHealthValidity') ?? -1
    const healthSamplesIndex = rows[0]?.indexOf('instrumentHealthSampleCount') ?? -1
    const eventLoopIndex = rows[0]?.indexOf('instrumentEventLoopP95Milliseconds') ?? -1
    expect(rows[10]?.[healthValidityIndex]).toBe('valid')
    expect(rows[10]?.[healthSamplesIndex]).toBe('1')
    expect(rows[10]?.[eventLoopIndex]).toBe('6.2')
  })

  it('marks insufficient samples and missing plans as invalid in the report contract', async () => {
    const runId = await seedReport()
    await Promise.all([
      testApp.stores.database.observation.deleteMany({
        where: {
          runId,
          phase: 'Formal',
          sequence: { in: [1, 2] },
        },
      }),
    ])

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/test/run/get/${runId}`,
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
    expect(formal.every((request) => request.attribution?.validity === 'invalid')).toBe(true)
  })
})
