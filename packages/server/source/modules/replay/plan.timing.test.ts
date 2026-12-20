import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { performance } from 'node:perf_hooks'

import { scheduleEvents } from '@modules/replay/plan'
import { getProtocolAdapter, requireProtocolAdapter } from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { drainCompleteSseEvents, parseSseText } from '@shared/sse'
import { resolveTiming } from '@shared/timing'
import type { SseEvent, TimingResolution } from '@shared/types'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const TIMING: TimingResolution = {
  latencyMilliseconds: 50,
  generationSpeed: 100,
  latencyJitter: 0,
  generationSpeedJitter: 0,
  source: 'fixture',
  outputUnits: 6,
  generationDurationMilliseconds: 60,
  totalDurationMilliseconds: 110,
}

const PROTOCOLS = [
  {
    id: 'openai-chat-completions',
    path: '/v1/chat/completions',
    body: { model: 'timing-model', stream: true, messages: [{ role: 'user', content: 'ping' }] },
  },
  {
    id: 'openai-responses',
    path: '/v1/responses',
    body: { model: 'timing-model', stream: true, input: 'ping' },
  },
  {
    id: 'anthropic-messages',
    path: '/v1/messages',
    body: {
      model: 'timing-model',
      stream: true,
      max_tokens: 32,
      messages: [{ role: 'user', content: 'ping' }],
    },
  },
  {
    id: 'google-gemini',
    path: '/v1beta/models/timing-model:streamGenerateContent',
    body: { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
  },
] as const

interface TimedStream {
  readonly status: number
  readonly firstChunkMilliseconds: number | null
  readonly firstTokenMilliseconds: number | null
  readonly lastTokenMilliseconds: number | null
  readonly totalDurationMilliseconds: number
}

interface TimedStreamInput {
  readonly url: string
  readonly protocol: string
  readonly body: Record<string, unknown>
  readonly headers: Record<string, string>
}

function tokenEvents(protocol: string, events: readonly SseEvent[]): number {
  const adapter = getProtocolAdapter(protocol)
  if (adapter === null) return 0
  return events.filter((event) => adapter.sseEventWeight(event) > 0).length
}

async function timedStream(input: TimedStreamInput): Promise<TimedStream> {
  const started = performance.now()
  const url = new URL(input.url)
  const response = await fetch(url, {
    method: 'POST',
    headers: input.headers,
    body: JSON.stringify(input.body),
  })

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let remainder = ''
  let firstChunkMilliseconds: number | null = null
  let firstTokenMilliseconds: number | null = null
  let lastTokenMilliseconds: number | null = null

  for (;;) {
    const next = await reader.read()
    if (next.done) break
    const arrivedMilliseconds = Math.max(0, performance.now() - started)
    firstChunkMilliseconds ??= arrivedMilliseconds
    const drained = drainCompleteSseEvents(remainder + decoder.decode(next.value, { stream: true }))
    remainder = drained.remainder
    if (tokenEvents(input.protocol, drained.events) > 0) {
      firstTokenMilliseconds ??= arrivedMilliseconds
      lastTokenMilliseconds = arrivedMilliseconds
    }
  }

  const pending = remainder + decoder.decode()
  if (pending.trim() !== '' && tokenEvents(input.protocol, parseSseText(pending)) > 0) {
    const arrivedMilliseconds = Math.max(0, performance.now() - started)
    firstTokenMilliseconds ??= arrivedMilliseconds
    lastTokenMilliseconds = arrivedMilliseconds
  }

  return {
    status: response.status,
    firstChunkMilliseconds,
    firstTokenMilliseconds,
    lastTokenMilliseconds,
    totalDurationMilliseconds: Math.max(0, performance.now() - started),
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

describe('configured replay timing stability', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let baseUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    baseUrl = `http://127.0.0.1:${(testApp.app.server.address() as AddressInfo).port}`
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  async function plannedBody(protocol: string, path: string, body: Record<string, unknown>, latencyMilliseconds: number, generationSpeed: number, datasetName: string | null = null): Promise<{ body: Record<string, unknown>; headers: Record<string, string> }> {
    const planId = randomUUID()
    const taskId = 'task-timing-stability'
    const headers = {
      'content-type': 'application/json',
      accept: 'text/event-stream',
    }
    const prepared = await testApp.services.replay.prepare({
      planId,
      taskId,
      requestProtocol: protocol,
      specificationDigest: digestJson({ suite: 'timing-stability', planId }),
      seed: `timing:${planId}`,
      path,
      body,
      headers,
      responseSource: datasetName === null ? 'generated' : 'sample',
      responseSampleId: datasetName === null
        ? null
        : testApp.services.datasetRevision.listResponseSamples().find((sample) => (
            sample.datasetName === datasetName
          ))?.id ?? '',
      timing: {
        latencyMilliseconds,
        generationSpeed,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
    })
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) throw new Error(prepared.message)
    const controlled = requireProtocolAdapter(protocol).applyRequestControl({
      path,
      body,
      headers,
    }, { taskId, planId })
    return {
      body: controlled.body as Record<string, unknown>,
      headers: controlled.headers as Record<string, string>,
    }
  }

  it('schedules leading metadata and the first token together, then ends at the generation deadline', () => {
    const events = ['meta', 'token-a', 'token-b', 'token-c', 'done'].map((data) => ({ data }))
    const weights = new Map([
      ['meta', 0],
      ['token-a', 2],
      ['token-b', 2],
      ['token-c', 2],
      ['done', 0],
    ])
    const planned = scheduleEvents(events, TIMING, (event) => weights.get(event.data) ?? 0)

    expect(planned.map((event) => event.elapsedMilliseconds)).toEqual([50, 50, 80, 110, 110])
    expect(planned.at(-1)?.elapsedMilliseconds).toBe(TIMING.totalDurationMilliseconds)

    const singleToken = [
      { data: 'meta', weight: 0 },
      { data: 'full-token', weight: 3 },
      { data: 'done', weight: 0 },
    ]
    expect(scheduleEvents(
      singleToken.map(({ data }) => ({ data })),
      TIMING,
      (event) => singleToken.find((item) => item.data === event.data)?.weight ?? 0,
    ).map((event) => event.elapsedMilliseconds)).toEqual([50, 50, 110])
  })

  it('preserves fractional milliseconds in resolved timing and event schedules', () => {
    const resolved = resolveTiming({
      timingPreset: {
        name: 'fractional',
        latencyMilliseconds: 10.25,
        generationSpeed: 7,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
      defaults: TIMING,
      usage: {
        inputUnits: 3,
        outputUnits: 5,
        totalUnits: 8,
      },
      fallbackText: '',
      seed: 'fractional-timing',
    })
    expect(resolved.latencyMilliseconds).toBe(10.25)
    expect(resolved.generationDurationMilliseconds).toBeCloseTo(714.2857142857, 9)
    expect(resolved.totalDurationMilliseconds).toBeCloseTo(724.5357142857, 9)

    const planned = scheduleEvents(
      [
        { data: 'meta' },
        { data: 'token-a' },
        { data: 'token-b' },
        { data: 'token-c' },
        { data: 'done' },
      ],
      {
        ...TIMING,
        latencyMilliseconds: 10.25,
        generationDurationMilliseconds: 0.75,
        totalDurationMilliseconds: 11,
      },
      (event) => event.data.startsWith('token-') ? 1 : 0,
    )

    expect(planned.map((event) => event.elapsedMilliseconds)).toEqual([10.25, 10.25, 10.625, 11, 11])
  })

  it('drains complete SSE frames incrementally without losing a partial frame', () => {
    const drained = drainCompleteSseEvents('data: first\n\ndata: second\n')
    expect(drained.events).toEqual([{ data: 'first' }])
    expect(drained.remainder).toBe('data: second\n')
  })

  it('keeps first-content latency and generation speed stable across every streaming protocol', async () => {
    const expectedLatencyMilliseconds = 70
    const expectedGenerationSpeed = 80
    const expectedOutputTokens = 8

    for (const protocol of PROTOCOLS) {
      const samples: TimedStream[] = []
      for (let attempt = 0; attempt < 5; attempt += 1) {
        samples.push(await timedStream({
          url: baseUrl + protocol.path,
          protocol: protocol.id,
          ...await plannedBody(
            protocol.id,
            protocol.path,
            protocol.body,
            expectedLatencyMilliseconds,
            expectedGenerationSpeed,
          ),
        }))
      }

      for (const sample of samples) {
        expect(sample.status).toBe(200)
        expect(sample.firstTokenMilliseconds).not.toBeNull()
        expect(sample.lastTokenMilliseconds).not.toBeNull()
        if (sample.firstTokenMilliseconds === null || sample.lastTokenMilliseconds === null) continue

        expect(sample.firstTokenMilliseconds).toBeGreaterThanOrEqual(expectedLatencyMilliseconds - 5)
        expect(sample.firstTokenMilliseconds).toBeLessThan(expectedLatencyMilliseconds + 60)
        expect(sample.lastTokenMilliseconds).toBeGreaterThan(expectedLatencyMilliseconds + 75)
        expect(sample.totalDurationMilliseconds).toBeLessThan(expectedLatencyMilliseconds + 180)

        const measuredSpeed = expectedOutputTokens / ((sample.totalDurationMilliseconds - sample.firstTokenMilliseconds) / 1000)
        expect(measuredSpeed).toBeGreaterThan(65)
        expect(measuredSpeed).toBeLessThan(110)
      }

      const firstTokenTimes = samples
        .map((sample) => sample.firstTokenMilliseconds)
        .filter((value): value is number => value !== null)
      expect(median(firstTokenTimes)).toBeGreaterThanOrEqual(expectedLatencyMilliseconds - 5)
      expect(median(firstTokenTimes)).toBeLessThan(expectedLatencyMilliseconds + 25)
    }
  })

  it('holds configured timing under concurrent in-process requests', async () => {
    const expectedLatencyMilliseconds = 60
    const expectedGenerationSpeed = 100
    const expectedOutputTokens = 8
    const samples = await Promise.all(Array.from({ length: 16 }, async () => timedStream({
      url: baseUrl + PROTOCOLS[0].path,
      protocol: PROTOCOLS[0].id,
      ...await plannedBody(
        PROTOCOLS[0].id,
        PROTOCOLS[0].path,
        PROTOCOLS[0].body,
        expectedLatencyMilliseconds,
        expectedGenerationSpeed,
      ),
    })))

    const firstTokenTimes = samples
      .map((sample) => sample.firstTokenMilliseconds)
      .filter((value): value is number => value !== null)
    expect(firstTokenTimes).toHaveLength(samples.length)
    expect(median(firstTokenTimes)).toBeGreaterThanOrEqual(expectedLatencyMilliseconds - 5)
    expect(median(firstTokenTimes)).toBeLessThan(expectedLatencyMilliseconds + 70)
    expect(Math.max(...firstTokenTimes)).toBeLessThan(expectedLatencyMilliseconds + 130)

    const speeds = firstTokenTimes.map((firstTokenMilliseconds, index) => (
      expectedOutputTokens / ((samples[index]!.totalDurationMilliseconds - firstTokenMilliseconds) / 1000)
    ))
    expect(median(speeds)).toBeGreaterThan(80)
    expect(median(speeds)).toBeLessThan(130)
  })

  it('tracks configured latency and speed across protocol and value combinations', async () => {
    const expectedOutputTokens = 8
    const matrix = [
      { protocol: PROTOCOLS[0], latencyMilliseconds: 0, speed: 200 },
      { protocol: PROTOCOLS[1], latencyMilliseconds: 40, speed: 100 },
      { protocol: PROTOCOLS[2], latencyMilliseconds: 120, speed: 50 },
      { protocol: PROTOCOLS[3], latencyMilliseconds: 25, speed: 160 },
    ] as const

    for (const item of matrix) {
      const expectedGenerationDurationMilliseconds = (expectedOutputTokens / item.speed) * 1000
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const sample = await timedStream({
          url: baseUrl + item.protocol.path,
          protocol: item.protocol.id,
          ...await plannedBody(
            item.protocol.id,
            item.protocol.path,
            item.protocol.body,
            item.latencyMilliseconds,
            item.speed,
          ),
        })

        expect(sample.status).toBe(200)
        expect(sample.firstTokenMilliseconds).not.toBeNull()
        if (sample.firstTokenMilliseconds === null) continue

        expect(sample.firstTokenMilliseconds).toBeGreaterThanOrEqual(item.latencyMilliseconds - 5)
        expect(sample.firstTokenMilliseconds).toBeLessThan(item.latencyMilliseconds + 30)
        expect(sample.totalDurationMilliseconds).toBeGreaterThanOrEqual(item.latencyMilliseconds + expectedGenerationDurationMilliseconds - 8)
        expect(sample.totalDurationMilliseconds).toBeLessThan(item.latencyMilliseconds + expectedGenerationDurationMilliseconds + 60)

        const measuredSpeed = expectedOutputTokens / ((sample.totalDurationMilliseconds - sample.firstTokenMilliseconds) / 1000)
        expect(measuredSpeed).toBeGreaterThan(item.speed * 0.65)
        expect(measuredSpeed).toBeLessThan(item.speed * 1.35)
      }
    }
  })

  it('places a sparse dataset entry first content at the configured latency instead of shifting it by the generation phase', async () => {
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        datasetName: 'sparse-responses-timing',
        protocol: 'openai-responses',
        replace: true,
        entries: [{
          request: {
            method: 'POST',
            path: '/v1/responses',
            body: { model: 'timing-model', stream: true, input: 'ping' },
          },
          response: {
            status: 200,
            stream: [
              {
                event: 'response.created',
                data: JSON.stringify({
                  type: 'response.created',
                  response: { id: 'resp_sparse', status: 'in_progress', output: [] },
                }),
              },
              {
                event: 'response.output_text.delta',
                data: JSON.stringify({
                  type: 'response.output_text.delta',
                  delta: 'pong',
                }),
              },
              {
                event: 'response.completed',
                data: JSON.stringify({
                  type: 'response.completed',
                  response: {
                    id: 'resp_sparse',
                    status: 'completed',
                    output_text: 'pong',
                    output: [],
                    usage: { input_tokens: 2, output_tokens: 4, total_tokens: 6 },
                  },
                }),
              },
            ],
          },
          usage: { inputUnits: 2, outputUnits: 4, totalUnits: 6 },
        }],
      },
    })
    expect(imported.statusCode).toBe(200)

    const sample = await timedStream({
      url: `${baseUrl}/v1/responses`,
      protocol: 'openai-responses',
      ...await plannedBody(
        'openai-responses',
        '/v1/responses',
        { model: 'timing-model', stream: true, input: 'ping' },
        40,
        50,
        'sparse-responses-timing',
      ),
    })
    expect(sample.status).toBe(200)
    expect(sample.firstTokenMilliseconds).not.toBeNull()
    if (sample.firstTokenMilliseconds === null) return

    expect(sample.firstTokenMilliseconds).toBeGreaterThanOrEqual(35)
    expect(sample.firstTokenMilliseconds).toBeLessThan(65)
    expect(sample.totalDurationMilliseconds).toBeGreaterThanOrEqual(110)
    expect(sample.totalDurationMilliseconds).toBeLessThan(190)
    const measuredSpeed = 4 / ((sample.totalDurationMilliseconds - sample.firstTokenMilliseconds) / 1000)
    expect(measuredSpeed).toBeGreaterThan(38)
    expect(measuredSpeed).toBeLessThan(65)
  })

  it('rejects controlled non-streaming requests before response scheduling', async () => {
    const path = '/v1/chat/completions'
    const planned = await plannedBody(
      'openai-chat-completions',
      path,
      {
        model: 'timing-model',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      },
      50,
      100,
    )
    const response = await fetch(
      `${baseUrl}${path}?latency_milliseconds=999&generation_speed=1`,
      {
        method: 'POST',
        headers: planned.headers,
        body: JSON.stringify(planned.body),
      },
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: {
        code: 'UNSUPPORTED_RESPONSE_MODE',
      },
    })
  })
})
