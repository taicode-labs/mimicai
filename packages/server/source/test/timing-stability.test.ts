import type { AddressInfo } from 'node:net'
import { performance } from 'node:perf_hooks'

import { drainCompleteSseEvents, parseSseText } from '@helpers/sse'
import { resolveTiming } from '@helpers/timing'
import type { SseEvent, TimingResolution } from '@helpers/types'
import { scheduleEvents } from '@modules/replay/plan'
import { getProtocolAdapter } from '@root/protocols'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const TIMING: TimingResolution = {
  latencyMs: 50,
  generationSpeed: 100,
  latencyJitter: 0,
  generationSpeedJitter: 0,
  source: 'test',
  outputUnits: 6,
  generationMs: 60,
  totalMs: 110,
}

const PROTOCOLS = [
  {
    id: 'openai-chat',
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
  readonly firstChunkMs: number | null
  readonly firstTokenMs: number | null
  readonly lastTokenMs: number | null
  readonly totalMs: number
  readonly headers: Headers
}

interface TimedStreamInput {
  readonly url: string
  readonly protocol: string
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
}

function tokenEvents(protocol: string, events: readonly SseEvent[]): number {
  const adapter = getProtocolAdapter(protocol)
  if (adapter === null) return 0
  return events.filter((event) => adapter.sseEventWeight(event) > 0).length
}

async function timedStream(input: TimedStreamInput): Promise<TimedStream> {
  const started = performance.now()
  const response = await fetch(input.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      ...input.headers,
    },
    body: JSON.stringify(input.body),
  })

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let remainder = ''
  let firstChunkMs: number | null = null
  let firstTokenMs: number | null = null
  let lastTokenMs: number | null = null

  for (;;) {
    const next = await reader.read()
    if (next.done) break
    const arrivedMs = Math.max(0, performance.now() - started)
    firstChunkMs ??= arrivedMs
    const drained = drainCompleteSseEvents(remainder + decoder.decode(next.value, { stream: true }))
    remainder = drained.remainder
    if (tokenEvents(input.protocol, drained.events) > 0) {
      firstTokenMs ??= arrivedMs
      lastTokenMs = arrivedMs
    }
  }

  const pending = remainder + decoder.decode()
  if (pending.trim() !== '' && tokenEvents(input.protocol, parseSseText(pending)) > 0) {
    const arrivedMs = Math.max(0, performance.now() - started)
    firstTokenMs ??= arrivedMs
    lastTokenMs = arrivedMs
  }

  return {
    status: response.status,
    firstChunkMs,
    firstTokenMs,
    lastTokenMs,
    totalMs: Math.max(0, performance.now() - started),
    headers: response.headers,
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

    expect(planned.map((event) => event.atMs)).toEqual([50, 50, 80, 110, 110])
    expect(planned.at(-1)?.atMs).toBe(TIMING.totalMs)

    const singleToken = [
      { data: 'meta', weight: 0 },
      { data: 'full-token', weight: 3 },
      { data: 'done', weight: 0 },
    ]
    expect(scheduleEvents(
      singleToken.map(({ data }) => ({ data })),
      TIMING,
      (event) => singleToken.find((item) => item.data === event.data)?.weight ?? 0,
    ).map((event) => event.atMs)).toEqual([50, 50, 110])
  })

  it('preserves fractional milliseconds in resolved timing and event schedules', () => {
    const resolved = resolveTiming({
      profile: {
        name: 'fractional',
        latencyMs: 10.25,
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
    expect(resolved.latencyMs).toBe(10.25)
    expect(resolved.generationMs).toBeCloseTo(714.2857142857, 9)
    expect(resolved.totalMs).toBeCloseTo(724.5357142857, 9)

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
        latencyMs: 10.25,
        generationMs: 0.75,
        totalMs: 11,
      },
      (event) => event.data.startsWith('token-') ? 1 : 0,
    )

    expect(planned.map((event) => event.atMs)).toEqual([10.25, 10.25, 10.625, 11, 11])
  })

  it('drains complete SSE frames incrementally without losing a partial frame', () => {
    const drained = drainCompleteSseEvents('data: first\n\ndata: second\n')
    expect(drained.events).toEqual([{ data: 'first' }])
    expect(drained.remainder).toBe('data: second\n')
  })

  it('keeps TTFT and generation speed stable across every streaming protocol', async () => {
    const expectedLatencyMs = 70
    const expectedGenerationSpeed = 80
    const expectedOutputTokens = 8

    for (const protocol of PROTOCOLS) {
      const samples: TimedStream[] = []
      for (let attempt = 0; attempt < 5; attempt += 1) {
        samples.push(await timedStream({
          url: baseUrl + protocol.path,
          protocol: protocol.id,
          headers: {
            'x-mimicai-synthetic': '1',
            'x-mimicai-latency-ms': String(expectedLatencyMs),
            'x-mimicai-generation-speed': String(expectedGenerationSpeed),
            'x-mimicai-latency-jitter': '0',
            'x-mimicai-generation-speed-jitter': '0',
          },
          body: protocol.body,
        }))
      }

      for (const sample of samples) {
        expect(sample.status).toBe(200)
        expect(sample.headers.get('x-mimicai-latency-ms')).toBe(String(expectedLatencyMs))
        expect(sample.headers.get('x-mimicai-generation-speed')).toBe('80.000')
        expect(sample.headers.get('x-mimicai-output-units')).toBe(String(expectedOutputTokens))
        expect(sample.firstTokenMs).not.toBeNull()
        expect(sample.lastTokenMs).not.toBeNull()
        if (sample.firstTokenMs === null || sample.lastTokenMs === null) continue

        expect(sample.firstTokenMs).toBeGreaterThanOrEqual(expectedLatencyMs - 5)
        expect(sample.firstTokenMs).toBeLessThan(expectedLatencyMs + 60)
        expect(sample.lastTokenMs).toBeGreaterThan(expectedLatencyMs + 75)
        expect(sample.totalMs).toBeLessThan(expectedLatencyMs + 180)

        const measuredSpeed = expectedOutputTokens / ((sample.totalMs - sample.firstTokenMs) / 1000)
        expect(measuredSpeed).toBeGreaterThan(65)
        expect(measuredSpeed).toBeLessThan(110)
      }

      const firstTokenTimes = samples
        .map((sample) => sample.firstTokenMs)
        .filter((value): value is number => value !== null)
      expect(median(firstTokenTimes)).toBeGreaterThanOrEqual(expectedLatencyMs - 5)
      expect(median(firstTokenTimes)).toBeLessThan(expectedLatencyMs + 25)
    }
  })

  it('holds configured timing under concurrent in-process requests', async () => {
    const expectedLatencyMs = 60
    const expectedGenerationSpeed = 100
    const expectedOutputTokens = 8
    const samples = await Promise.all(Array.from({ length: 16 }, () => timedStream({
      url: baseUrl + PROTOCOLS[0].path,
      protocol: PROTOCOLS[0].id,
      headers: {
        'x-mimicai-synthetic': '1',
        'x-mimicai-latency-ms': String(expectedLatencyMs),
        'x-mimicai-generation-speed': String(expectedGenerationSpeed),
        'x-mimicai-latency-jitter': '0',
        'x-mimicai-generation-speed-jitter': '0',
      },
      body: PROTOCOLS[0].body,
    })))

    const firstTokenTimes = samples
      .map((sample) => sample.firstTokenMs)
      .filter((value): value is number => value !== null)
    expect(firstTokenTimes).toHaveLength(samples.length)
    expect(median(firstTokenTimes)).toBeGreaterThanOrEqual(expectedLatencyMs - 5)
    expect(median(firstTokenTimes)).toBeLessThan(expectedLatencyMs + 70)
    expect(Math.max(...firstTokenTimes)).toBeLessThan(expectedLatencyMs + 130)

    const speeds = firstTokenTimes.map((firstTokenMs, index) => (
      expectedOutputTokens / ((samples[index]!.totalMs - firstTokenMs) / 1000)
    ))
    expect(median(speeds)).toBeGreaterThan(80)
    expect(median(speeds)).toBeLessThan(130)
  })

  it('tracks configured latency and speed across protocol and value combinations', async () => {
    const expectedOutputTokens = 8
    const matrix = [
      { protocol: PROTOCOLS[0], latencyMs: 0, speed: 200 },
      { protocol: PROTOCOLS[1], latencyMs: 40, speed: 100 },
      { protocol: PROTOCOLS[2], latencyMs: 120, speed: 50 },
      { protocol: PROTOCOLS[3], latencyMs: 25, speed: 160 },
    ] as const

    for (const item of matrix) {
      const expectedGenerationMs = (expectedOutputTokens / item.speed) * 1000
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const sample = await timedStream({
          url: baseUrl + item.protocol.path,
          protocol: item.protocol.id,
          headers: {
            'x-mimicai-synthetic': '1',
            'x-mimicai-latency-ms': String(item.latencyMs),
            'x-mimicai-generation-speed': String(item.speed),
            'x-mimicai-latency-jitter': '0',
            'x-mimicai-generation-speed-jitter': '0',
          },
          body: item.protocol.body,
        })

        expect(sample.status).toBe(200)
        expect(sample.headers.get('x-mimicai-latency-ms')).toBe(String(item.latencyMs))
        expect(sample.headers.get('x-mimicai-generation-speed')).toBe(`${item.speed}.000`)
        expect(sample.firstTokenMs).not.toBeNull()
        if (sample.firstTokenMs === null) continue

        expect(sample.firstTokenMs).toBeGreaterThanOrEqual(item.latencyMs - 5)
        expect(sample.firstTokenMs).toBeLessThan(item.latencyMs + 30)
        expect(sample.totalMs).toBeGreaterThanOrEqual(item.latencyMs + expectedGenerationMs - 8)
        expect(sample.totalMs).toBeLessThan(item.latencyMs + expectedGenerationMs + 60)

        const measuredSpeed = expectedOutputTokens / ((sample.totalMs - sample.firstTokenMs) / 1000)
        expect(measuredSpeed).toBeGreaterThan(item.speed * 0.65)
        expect(measuredSpeed).toBeLessThan(item.speed * 1.35)
      }
    }
  })

  it('places a sparse cassette first token at TTFT instead of shifting it by the generation phase', async () => {
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: {
        name: 'sparse-responses-timing',
        protocol: 'openai-responses',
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
      url: `${baseUrl}/v1/responses?cassette=sparse-responses-timing&latency_ms=40&generation_speed=50`,
      protocol: 'openai-responses',
      headers: {},
      body: { model: 'timing-model', stream: true, input: 'ping' },
    })
    expect(sample.status).toBe(200)
    expect(sample.firstTokenMs).not.toBeNull()
    if (sample.firstTokenMs === null) return

    expect(sample.firstTokenMs).toBeGreaterThanOrEqual(35)
    expect(sample.firstTokenMs).toBeLessThan(65)
    expect(sample.totalMs).toBeGreaterThanOrEqual(110)
    expect(sample.totalMs).toBeLessThan(190)
    const measuredSpeed = 4 / ((sample.totalMs - sample.firstTokenMs) / 1000)
    expect(measuredSpeed).toBeGreaterThan(38)
    expect(measuredSpeed).toBeLessThan(65)
  })

  it('keeps the non-streaming duration at TTFT plus generation time', async () => {
    const started = performance.now()
    const response = await fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-mimicai-synthetic': '1',
        'x-mimicai-latency-ms': '50',
        'x-mimicai-generation-speed': '100',
        'x-mimicai-latency-jitter': '0',
        'x-mimicai-generation-speed-jitter': '0',
      },
      body: JSON.stringify({
        model: 'timing-model',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    })
    expect(response.status).toBe(200)
    await response.json()
    const elapsed = performance.now() - started

    expect(elapsed).toBeGreaterThanOrEqual(125)
    expect(elapsed).toBeLessThan(210)
  })
})
