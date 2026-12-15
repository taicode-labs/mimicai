import { ensureExperimentSpec } from '@modules/experiment/persistence'
import { digestJson } from '@modules/simulation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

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
      baselineP50Ms: number | null
      latencyP50Ms: number | null
      totalDurationP50Ms: number | null
      inputUnits: number
      outputUnits: number
      totalUnits: number
      generationSpeedAvg: number | null
      throughputSpeedAvg: number | null
      attribution: {
        units: Array<{
          key: string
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
              estimateMs: number
              lowerMs: number | null
              upperMs: number | null
              baselineMeanMs: number | null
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
      ok: boolean
      latencyMs: number | null
      totalDurationMs: number
      attribution: {
        gatewayLatencyMs: number | null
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
      latencyMs: 100,
      generationSpeed: 100,
      generationDurationMs: 1000,
      totalDurationMs: 1100,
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
    const startedAt = new Date('2026-12-14T08:00:00.000Z')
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
    const spec = await ensureExperimentSpec(database, {
      gatewayEndpointId: 'gateway-report-openai-chat',
      model: 'mimicai-demo',
      prompt: null,
      datasetRevisionId: null,
      timingPresetId: null,
      timingPresetName: null,
      streaming: true,
      concurrency: 2,
      turbo: false,
      requestsPerStage: 10,
      warmupRequests: 0,
      timeoutMs: 120_000,
      expectedLatencyMs: 40,
      expectedLatencyJitter: 0,
      expectedGenerationSpeed: 12.5,
      expectedGenerationSpeedJitter: 0,
      baselineRequests: 0,
      connectionMode: 'shared-agent',
    })
    const environment = {
      version: 1,
      gatewayId: 'gateway-report',
      gatewayName: '报告测试网关',
      gatewayEndpointId: 'gateway-report-openai-chat',
      gatewayBaseUrl: 'http://gateway.test',
      protocol: 'openai-chat',
      model: 'mimicai-demo',
      path: '/v1/chat/completions',
      prompt: null,
      cassetteId: null,
      cassetteName: null,
      timingProfileId: null,
      timingProfileName: null,
      streaming: true,
      concurrency: 2,
      turbo: false,
      requestsPerStage: 10,
      warmupRequests: 0,
      timeoutMs: 120_000,
      expectedLatencyMs: 40,
      expectedLatencyJitter: 0,
      expectedGenerationSpeed: 12.5,
      expectedGenerationSpeedJitter: 0,
      baselineRequests: 0,
    } as const
    const run = await database.experimentRun.create({
      data: {
        taskName: '实时报告验收',
        experimentSpecId: spec.id,
        environment,
        environmentFingerprint: digestJson(environment),
        trigger: 'manual',
        status: 'Running',
        startedTime: startedAt,
      },
    })
    await Promise.all([
      database.testRunBaselineRequest.createMany({
        data: [10, 12, 11].map((totalMs, sequence) => ({
          runId: run.id,
          sequence,
          offsetMs: sequence * 30,
          startedTime: new Date(startedAt.getTime() + sequence * 30),
          finishedTime: new Date(startedAt.getTime() + sequence * 30 + totalMs),
          path: '/v1/chat/completions',
          protocol: 'openai-chat',
          model: 'mimicai-demo',
          streaming: true,
          ok: true,
          statusCode: 200,
          latencyMs: totalMs,
          totalMs,
          details: {
            observationContext: {
              ...observationContext,
              batchId: 'baseline-batch',
              requestDigest: `sha256-baseline-${sequence}`,
            },
          },
        })),
      }),
      database.testRunWarmupRequest.createMany({
        data: [{
          runId: run.id,
          sequence: 0,
          offsetMs: 0,
          startedTime: new Date(startedAt.getTime() + 100),
          finishedTime: new Date(startedAt.getTime() + 500),
          path: '/v1/chat/completions',
          protocol: 'openai-chat',
          model: 'mimicai-demo',
          streaming: true,
          ok: true,
          statusCode: 200,
          latencyMs: 150,
          totalMs: 400,
          details: {
            observationContext: {
              ...observationContext,
              phase: 'warmup',
              stage: 'warmup',
              concurrency: 1,
              batchId: 'warmup-batch',
              requestDigest: 'sha256-warmup',
            },
          },
        }],
      }),
      database.testRunTestRequest.createMany({
        data: [
          {
            runId: run.id,
            sequence: 0,
            offsetMs: 0,
            startedTime: new Date(startedAt.getTime() + 600),
            finishedTime: new Date(startedAt.getTime() + 1_650),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 95,
            totalMs: 1_050,
            inputUnits: 10,
            outputUnits: 90,
            generationSpeed: 120,
            throughputSpeed: 110,
            details: {
              note: 'first, "quoted"\nnext line',
              observationContext: {
                ...observationContext,
                batchId: 'formal-batch',
                requestDigest: 'sha256-formal-0',
              },
              plan,
            },
          },
          {
            runId: run.id,
            sequence: 1,
            offsetMs: 100,
            startedTime: new Date(startedAt.getTime() + 700),
            finishedTime: new Date(startedAt.getTime() + 1_725),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 90,
            totalMs: 1_025,
            inputUnits: 10,
            outputUnits: 90,
            generationSpeed: 110,
            throughputSpeed: 120,
            details: {
              observationContext: {
                ...observationContext,
                batchId: 'formal-batch',
                requestDigest: 'sha256-formal-1',
              },
              plan,
            },
          },
          {
            runId: run.id,
            sequence: 2,
            offsetMs: 200,
            startedTime: new Date(startedAt.getTime() + 800),
            finishedTime: new Date(startedAt.getTime() + 1_800),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 85,
            totalMs: 1_000,
            inputUnits: 10,
            outputUnits: 90,
            generationSpeed: 115,
            throughputSpeed: 130,
            details: {
              observationContext: {
                ...observationContext,
                batchId: 'formal-batch',
                requestDigest: 'sha256-formal-2',
              },
              plan,
            },
          },
          {
            runId: run.id,
            sequence: 3,
            offsetMs: 300,
            startedTime: new Date(startedAt.getTime() + 900),
            finishedTime: new Date(startedAt.getTime() + 1_100),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: false,
            statusCode: 502,
            latencyMs: null,
            totalMs: 200,
            outputUnits: null,
            generationSpeed: null,
            throughputSpeed: null,
            errorCode: 'HTTP_502',
            details: {
              observationContext: {
                ...observationContext,
                batchId: 'formal-batch',
                requestDigest: 'sha256-formal-3',
              },
              plan,
            },
          },
        ],
      }),
    ])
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
      'test',
      'test',
      'test',
      'test',
    ])
    expect(report.summary).toMatchObject({
      total: 4,
      success: 3,
      failed: 1,
      baselineP50Ms: 11,
      latencyP50Ms: 90,
      totalDurationP50Ms: 1_025,
      inputUnits: 30,
      outputUnits: 270,
      totalUnits: 300,
      generationSpeedAvg: 115,
      throughputSpeedAvg: 120,
    })
    expect(report.summary.attribution.units).toHaveLength(1)
    expect(report.summary.attribution.units[0]?.result).toMatchObject({
      validity: 'valid',
      counts: {
        formalTotal: 4,
        formalSuccessful: 3,
        formalUsable: 3,
        baselineUsable: 3,
      },
      gatewayLatency: {
        estimateMs: -21,
        baselineMeanMs: 11,
        sampleSize: 3,
        baselineSampleSize: 3,
      },
    })
    expect(report.summary.attribution.units[0]?.result.speedLoss.generation?.estimate)
      .toBeCloseTo(-0.15, 6)
    expect(report.summary.attribution.units[0]?.result.speedLoss.throughput?.estimate)
      .toBeCloseTo(-0.2, 6)
    const formal = report.requests.filter((request) => request.phase === 'test')
    expect(formal.map((request) => request.attribution?.gatewayLatencyMs)).toEqual([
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
    expect(markdownData.content).toContain('-21.00 ms')
    expect(markdownData.content).toContain('95% CI')
    expect(markdownData.content).toContain('-15.00%')
    expect(markdownData.content).toContain('-20.00%')
    expect(markdownData.content).toContain('### 请求执行')
    expect(markdownData.content).toContain('## 计算口径')
    expect(markdownData.content).toContain(
      'gatewayLatencyMs = observedLatencyMs - plannedLatencyMs - baselineMeanMs',
    )
    expect(markdownData.content).toContain(
      'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    )
    expect(markdownData.content).toContain(
      'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    )
    expect(markdownData.content).toContain(
      'baselineMeanMs = mean(matching baseline totalDurationMs in the same experiment unit)',
    )
    expect(markdownData.content).not.toContain('max(0')
    expect(markdownData.content).toContain('基础探测 | 3')
    expect(markdownData.content).toContain('预热请求 | 1')
    expect(markdownData.content).toContain('正式请求 | 4')
    expect(markdownData.content).toContain('### 首内容延迟')
    expect(markdownData.content).not.toContain('TTFT')
    expect(markdownData.content).toContain('Token/s')
    expect(markdownData.content).toContain('输入 Token |')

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
      'latencyMs',
      'totalDurationMs',
      'attributionUnitKey',
      'plannedLatencyMs',
      'comparisonBaselineMeanMs',
      'gatewayLatencyMs',
      'generationSpeedLoss',
      'throughputSpeedLoss',
      'planAssociationValid',
      'attributionValidity',
      'attributionValidityReasons',
      'methodologyVersion',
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
      'test',
      'test',
      'test',
      'test',
    ])
    const usageUnitIndex = rows[0]?.indexOf('usageUnit') ?? -1
    expect(rows[1]?.[usageUnitIndex]).toBe('token')
    const gatewayLatencyIndex = rows[0]?.indexOf('gatewayLatencyMs') ?? -1
    expect(rows[5]?.[gatewayLatencyIndex]).toBe('-16')
    expect(rows[6]?.[gatewayLatencyIndex]).toBe('-21')
    expect(rows[7]?.[gatewayLatencyIndex]).toBe('-26')
    expect(rows[8]?.[gatewayLatencyIndex]).toBe('')
    const plannedLatencyIndex = rows[0]?.indexOf('plannedLatencyMs') ?? -1
    expect(rows[5]?.[plannedLatencyIndex]).toBe('100')
    const baselineMeanIndex = rows[0]?.indexOf('comparisonBaselineMeanMs') ?? -1
    expect(rows[5]?.[baselineMeanIndex]).toBe('11')
    const detailsIndex = rows[0]?.indexOf('details') ?? -1
    expect(rows[5]?.[detailsIndex]).toContain('\\"quoted\\"')
    expect(rows[5]?.[detailsIndex]).toContain('\\nnext line')
  })

  it('marks insufficient samples and missing plans as invalid in the report contract', async () => {
    const runId = await seedReport()
    await Promise.all([
      testApp.stores.database.testRunBaselineRequest.deleteMany({
        where: { runId, sequence: { in: [1, 2] } },
      }),
      testApp.stores.database.testRunTestRequest.deleteMany({
        where: { runId, sequence: { in: [1, 2] } },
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
    const formal = report.requests.filter((request) => request.phase === 'test')
    expect(formal.every((request) => request.attribution?.gatewayLatencyMs === null)).toBe(true)
    expect(formal.every((request) => request.attribution?.validity === 'invalid')).toBe(true)
  })
})
