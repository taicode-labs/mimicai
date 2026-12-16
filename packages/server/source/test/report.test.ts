import { ensureExperimentSpecification } from '@modules/experiment/persistence'
import { digestJson } from '@modules/simulation'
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
    baselineRequestCount: number
    warmupRequestCount: number
    summary: {
      total: number
      success: number
      failed: number
      baselineP50Milliseconds: number | null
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
              baselineUsable: number
            }
            gatewayLatency: {
              estimateMilliseconds: number
              lowerMilliseconds: number | null
              upperMilliseconds: number | null
              baselineMeanMilliseconds: number | null
              sampleSize: number
              baselineSampleSize: number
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
    protocol: 'openai-chat',
    method: 'POST',
    path: '/v1/chat/completions',
    streaming: true,
    requestShapeDigest: 'sha256-logical-shape',
  } as const
  const plan = {
    protocol: 'openai-chat',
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
            id: 'gateway-report-openai-chat',
            protocol: 'openai-chat',
            baseUrl: 'http://gateway.test',
          },
        },
      },
    })
    const experimentSpecification = await ensureExperimentSpecification(database, {
      gatewayEndpointId: 'gateway-report-openai-chat',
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
        baselineRequests: 0,
        probeRequestsPerBatch: 0,
      },
    })
    const environment = {
      version: 1,
      gatewayId: 'gateway-report',
      gatewayName: '报告测试网关',
      gatewayEndpointId: 'gateway-report-openai-chat',
      gatewayBaseUrl: 'http://gateway.test',
      protocol: 'openai-chat',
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
      requestDigest: 'sha256-formal-0',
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
    const baseline = [10, 12, 11].map((totalDurationMilliseconds, sequence) => {
      const context = {
        ...observationContext,
        batchId: 'baseline-batch',
        requestDigest: `sha256-baseline-${sequence}`,
      }
      return observationFixture({
        requestId: `baseline-${sequence}`,
        scopeKey: `run:${run.id}:Baseline:${sequence}`,
        source: 'Experiment',
        phase: 'Baseline',
        runId: run.id,
        unitId: formalUnit.id,
        sequence,
        offsetMilliseconds: sequence * 30,
        context,
        startedTime: new Date(startedTime.getTime() + sequence * 30),
        finishedTime: new Date(startedTime.getTime() + sequence * 30 + totalDurationMilliseconds),
        succeeded: true,
        latencyMilliseconds: totalDurationMilliseconds,
        latencySource: 'response_complete',
        totalDurationMilliseconds: totalDurationMilliseconds,
      })
    })
    const warmup = observationFixture({
      requestId: 'warmup-0',
      scopeKey: `run:${run.id}:Warmup:0`,
      source: 'Experiment',
      phase: 'Warmup',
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
        requestDigest: `sha256-formal-${item.sequence}`,
      }
      return observationFixture({
        requestId: `formal-${item.sequence}`,
        scopeKey: `run:${run.id}:Formal:${item.sequence}`,
        source: 'Experiment',
        phase: 'Formal',
        runId: run.id,
        unitId: formalUnit.id,
        sequence: item.sequence,
        offsetMilliseconds: item.offsetMilliseconds,
        context,
        startedTime: new Date(startedTime.getTime() + item.startedOffsetMilliseconds),
        finishedTime: new Date(startedTime.getTime() + item.startedOffsetMilliseconds + item.totalDurationMilliseconds),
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
    await createObservationFixtures(database, [...baseline, warmup, ...formal])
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
    expect(report.requestCount).toBe(8)
    expect(report.baselineRequestCount).toBe(3)
    expect(report.warmupRequestCount).toBe(1)
    expect(report.formalRequestCount).toBe(4)
    expect(report.requests.map((request) => request.phase)).toEqual([
      'baseline',
      'baseline',
      'baseline',
      'warmup',
      'formal',
      'formal',
      'formal',
      'formal',
    ])
    expect(report.summary).toMatchObject({
      total: 4,
      success: 3,
      failed: 1,
      baselineP50Milliseconds: 11,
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
      policyVersion: 'mimicai-instrument-health-v1',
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
        baselineUsable: 3,
      },
      gatewayLatency: {
        estimateMilliseconds: -21,
        baselineMeanMilliseconds: 11,
        sampleSize: 3,
        baselineSampleSize: 3,
      },
    })
    expect(report.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(-0.15, 6)
    expect(report.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(-0.2, 6)
    expect(report.summary.attribution).toMatchObject({
      validity: 'valid',
      validityReasons: [],
      methodologyVersion: 'mimicai-attribution-v1',
      gatewayLatency: {
        sampleSize: 3,
        averageMilliseconds: -21,
        p50Milliseconds: -21,
        p95Milliseconds: -16,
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
    const formal = report.requests.filter((request) => request.phase === 'formal')
    expect(formal.map((request) => request.attribution?.gatewayLatencyMilliseconds)).toEqual([
      -16,
      -21,
      -26,
      null,
    ])
    expect(formal[0]?.attribution?.validity).toBe('valid')
    expect(formal[0]?.attribution?.generationSpeedLoss).toBeCloseTo(-0.2, 6)
    expect(formal[0]?.attribution?.throughputSpeedLoss).toBeCloseTo(-0.1, 6)
    expect(formal[1]?.attribution?.generationSpeedLoss).toBeCloseTo(-0.1, 6)
    expect(formal[2]?.attribution?.throughputSpeedLoss).toBeCloseTo(-0.3, 6)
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
      requestCount: 8,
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
    expect(secondItem?.requestCount).toBe(8)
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
    expect(markdownData.content).toContain('-21.00 ms / -21.00 ms / -16.00 ms')
    expect(markdownData.content).toContain('-15.00% / -15.00% / -10.00%')
    expect(markdownData.content).toContain('延迟 100.00 ms，生成速度 100.00 token/s')
    expect(markdownData.content).toContain('mimicai-attribution-v1')
    expect(markdownData.content).toContain('-21.00 ms')
    expect(markdownData.content).toContain('95% CI')
    expect(markdownData.content).toContain('-15.00%')
    expect(markdownData.content).toContain('-20.00%')
    expect(markdownData.content).toContain('### 请求执行')
    expect(markdownData.content).toContain('## 计算口径')
    expect(markdownData.content).toContain(
      'gatewayLatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - baselineMeanMilliseconds',
    )
    expect(markdownData.content).toContain(
      'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    )
    expect(markdownData.content).toContain(
      'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    )
    expect(markdownData.content).toContain(
      'baselineMeanMilliseconds = mean(matching baseline totalDurationMilliseconds in the same experiment unit)',
    )
    expect(markdownData.content).not.toContain('max(0')
    expect(markdownData.content).toContain('基础探测 | 3')
    expect(markdownData.content).toContain('预热请求 | 1')
    expect(markdownData.content).toContain('正式请求 | 4')
    expect(markdownData.content).toContain('### 首内容延迟')
    expect(markdownData.content).not.toContain('TTFT')
    expect(markdownData.content).toContain('Token/s')
    expect(markdownData.content).toContain('输入 Token |')
    expect(markdownData.content).toContain('### 测量仪器健康')
    expect(markdownData.content).toContain('mimicai-instrument-health-v1')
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
    expect(rows).toHaveLength(9)
    expect(rows[0]).toEqual(expect.arrayContaining([
      'phase',
      'latencyMilliseconds',
      'totalDurationMilliseconds',
      'attributionUnitKey',
      'plannedLatencyMilliseconds',
      'comparisonBaselineMeanMilliseconds',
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
      'baseline',
      'baseline',
      'baseline',
      'warmup',
      'formal',
      'formal',
      'formal',
      'formal',
    ])
    const usageUnitIndex = rows[0]?.indexOf('usageUnit') ?? -1
    expect(rows[1]?.[usageUnitIndex]).toBe('token')
    const gatewayLatencyIndex = rows[0]?.indexOf('gatewayLatencyMilliseconds') ?? -1
    expect(rows[5]?.[gatewayLatencyIndex]).toBe('-16')
    expect(rows[6]?.[gatewayLatencyIndex]).toBe('-21')
    expect(rows[7]?.[gatewayLatencyIndex]).toBe('-26')
    expect(rows[8]?.[gatewayLatencyIndex]).toBe('')
    const plannedLatencyIndex = rows[0]?.indexOf('plannedLatencyMilliseconds') ?? -1
    expect(rows[5]?.[plannedLatencyIndex]).toBe('100')
    const baselineMeanIndex = rows[0]?.indexOf('comparisonBaselineMeanMilliseconds') ?? -1
    expect(rows[5]?.[baselineMeanIndex]).toBe('11')
    const detailsIndex = rows[0]?.indexOf('details') ?? -1
    expect(rows[5]?.[detailsIndex]).toContain('\\"quoted\\"')
    expect(rows[5]?.[detailsIndex]).toContain('\\nnext line')
    const healthValidityIndex = rows[0]?.indexOf('instrumentHealthValidity') ?? -1
    const healthSamplesIndex = rows[0]?.indexOf('instrumentHealthSampleCount') ?? -1
    const eventLoopIndex = rows[0]?.indexOf('instrumentEventLoopP95Milliseconds') ?? -1
    expect(rows[5]?.[healthValidityIndex]).toBe('valid')
    expect(rows[5]?.[healthSamplesIndex]).toBe('1')
    expect(rows[5]?.[eventLoopIndex]).toBe('6.2')
  })

  it('marks insufficient samples and missing plans as invalid in the report contract', async () => {
    const runId = await seedReport()
    await Promise.all([
      testApp.stores.database.observation.deleteMany({
        where: {
          runId,
          phase: { in: ['Baseline', 'Formal'] },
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
    expect(unit?.result.gatewayLatency).not.toBeNull()
    expect(unit?.result.validityReasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'INSUFFICIENT_BASELINE_SAMPLES',
        'INSUFFICIENT_FORMAL_SAMPLES',
      ]),
    )
    const formal = report.requests.filter((request) => request.phase === 'formal')
    expect(formal.every((request) => request.attribution?.gatewayLatencyMilliseconds === null)).toBe(true)
    expect(formal.every((request) => request.attribution?.validity === 'invalid')).toBe(true)
  })
})
