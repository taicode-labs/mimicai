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
      gatewayLatencyAvgMs: number | null
      gatewayLatencyP50Ms: number | null
      latencyP50Ms: number | null
      inputUnits: number
      outputUnits: number
      totalUnits: number
      generationSpeedAvg: number | null
      throughputSpeedAvg: number | null
    }
    requests: Array<{
      phase: string
      sequence: number
      ok: boolean
      latencyMs: number | null
      gatewayLatencyMs: number | null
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
    const run = await testApp.stores.database.testRun.create({
      data: {
        taskName: '实时报告验收',
        trigger: 'manual',
        status: 'Running',
        startedTime: startedAt,
        config: {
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
        },
      },
    })
    await Promise.all([
      testApp.stores.database.testRunBaselineRequest.createMany({
        data: [
          {
            runId: run.id,
            sequence: 0,
            offsetMs: 0,
            startedTime: new Date(startedAt.getTime()),
            finishedTime: new Date(startedAt.getTime() + 20),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 20,
            totalMs: 20,
          },
          {
            runId: run.id,
            sequence: 1,
            offsetMs: 30,
            startedTime: new Date(startedAt.getTime() + 30),
            finishedTime: new Date(startedAt.getTime() + 60),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 30,
            totalMs: 30,
          },
        ],
      }),
      testApp.stores.database.testRunWarmupRequest.createMany({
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
          baselineLatencyMs: 25,
          gatewayLatencyMs: 85,
          totalMs: 400,
        }],
      }),
      testApp.stores.database.testRunTestRequest.createMany({
        data: [
          {
            runId: run.id,
            sequence: 0,
            offsetMs: 0,
            startedTime: new Date(startedAt.getTime() + 600),
            finishedTime: new Date(startedAt.getTime() + 1_000),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 140,
            expectedLatencyMs: 40,
            expectedGenerationSpeed: 12.5,
            baselineLatencyMs: 25,
            gatewayLatencyMs: 75,
            totalMs: 400,
            inputUnits: 4,
            outputUnits: 8,
            generationSpeed: 30.77,
            throughputSpeed: 20,
            details: {
              note: 'first, "quoted"\nnext line',
            },
          },
          {
            runId: run.id,
            sequence: 1,
            offsetMs: 100,
            startedTime: new Date(startedAt.getTime() + 700),
            finishedTime: new Date(startedAt.getTime() + 900),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: false,
            statusCode: 502,
            latencyMs: null,
            expectedLatencyMs: 40,
            expectedGenerationSpeed: 12.5,
            baselineLatencyMs: 25,
            gatewayLatencyMs: null,
            totalMs: 200,
            outputUnits: null,
            generationSpeed: null,
            throughputSpeed: null,
            errorCode: 'HTTP_502',
          },
          {
            runId: run.id,
            sequence: 2,
            offsetMs: 200,
            startedTime: new Date(startedAt.getTime() + 800),
            finishedTime: new Date(startedAt.getTime() + 1_400),
            path: '/v1/chat/completions',
            protocol: 'openai-chat',
            model: 'mimicai-demo',
            streaming: true,
            ok: true,
            statusCode: 200,
            latencyMs: 240,
            expectedLatencyMs: 40,
            expectedGenerationSpeed: 12.5,
            baselineLatencyMs: 25,
            gatewayLatencyMs: 175,
            totalMs: 600,
            inputUnits: 10,
            outputUnits: 16,
            generationSpeed: 40,
            throughputSpeed: 26.67,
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
    expect(report.requestCount).toBe(6)
    expect(report.baselineRequestCount).toBe(2)
    expect(report.warmupRequestCount).toBe(1)
    expect(report.formalRequestCount).toBe(3)
    expect(report.requests.map((request) => request.phase)).toEqual([
      'baseline',
      'baseline',
      'warmup',
      'test',
      'test',
      'test',
    ])
    expect(report.summary).toMatchObject({
      total: 3,
      success: 2,
      failed: 1,
      baselineP50Ms: 20,
      latencyP50Ms: 140,
      gatewayLatencyAvgMs: 125,
      gatewayLatencyP50Ms: 75,
      inputUnits: 14,
      outputUnits: 24,
      totalUnits: 38,
      generationSpeedAvg: 35.385,
      throughputSpeedAvg: 23.335,
    })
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
    expect(markdownData.content).toContain('### 网关损耗')
    expect(markdownData.content).toContain('网关额外延迟 平均 / P50 / P95')
    expect(markdownData.content).toContain('生成速度折损 平均 / P50')
    expect(markdownData.content).toContain('### 请求执行')
    expect(markdownData.content).toContain('## 计算口径')
    expect(markdownData.content).toContain(
      'gatewayLatencyMs = max(0, latencyMs - simulatedLatencyMs - baselineP50Ms)',
    )
    expect(markdownData.content).toContain(
      'generationSpeedLoss = max(0, 1 - generationSpeed / expectedGenerationSpeed)',
    )
    expect(markdownData.content).toContain(
      'nonStreaming: simulatedLatencyMs = expectedLatencyMs + outputUnits / expectedGenerationSpeed * 1000',
    )
    expect(markdownData.content).toContain(
      'throughputSpeed = (inputUnits + outputUnits) / ((totalMs - latencyMs) / 1000)',
    )
    expect(markdownData.content).toContain('基础探测 | 2')
    expect(markdownData.content).toContain('预热请求 | 1')
    expect(markdownData.content).toContain('正式请求 | 3')
    expect(markdownData.content).toContain('### 首包延迟 (TTFT)')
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
    expect(rows).toHaveLength(7)
    expect(rows[0]).toEqual(expect.arrayContaining([
      'phase',
      'latencyMs',
      'gatewayLatencyMs',
      'inputUnits',
      'generationSpeed',
      'throughputSpeed',
      'usageUnit',
    ]))
    expect(rows.slice(1).map((row) => row[0])).toEqual([
      'baseline',
      'baseline',
      'warmup',
      'test',
      'test',
      'test',
    ])
    const usageUnitIndex = rows[0]?.indexOf('usageUnit') ?? -1
    expect(rows[1]?.[usageUnitIndex]).toBe('token')
    const detailsIndex = rows[0]?.indexOf('details') ?? -1
    expect(rows[4]?.[detailsIndex]).toContain('\\"quoted\\"')
    expect(rows[4]?.[detailsIndex]).toContain('\\nnext line')
  })
})
