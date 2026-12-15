import type { AddressInfo } from 'node:net'

import { digestJson, verifySimulationPlan } from '@modules/simulation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const CASSETTE_NAME = 'planned-replay-test'
const REQUEST_PATH = '/v1/chat/completions'
const REQUEST_BODY = {
  model: 'mimicai-planned-test',
  stream: true,
  messages: [{ role: 'user', content: 'plan this response' }],
}

const CASSETTE = {
  name: CASSETTE_NAME,
  entries: [{
    sequence: 0,
    request: {
      method: 'POST',
      path: REQUEST_PATH,
      body: REQUEST_BODY,
    },
    response: {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      stream: [
        {
          data: JSON.stringify({
            id: 'chatcmpl-planned',
            object: 'chat.completion.chunk',
            model: 'mimicai-planned-test',
            choices: [{
              index: 0,
              delta: { role: 'assistant', content: 'planned pong' },
              finish_reason: null,
            }],
          }),
        },
        {
          data: JSON.stringify({
            id: 'chatcmpl-planned',
            object: 'chat.completion.chunk',
            model: 'mimicai-planned-test',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }),
        },
        { data: '[DONE]' },
      ],
    },
    usage: { inputUnits: 3, outputUnits: 4, totalUnits: 7 },
  }],
}

const QUERY = {
  cassette: CASSETTE_NAME,
  latency_ms: '999',
  generation_speed: '1',
} as const

const TIMING = {
  latencyMs: 35,
  generationSpeed: 80,
  latencyJitter: 0,
  generationSpeedJitter: 0,
} as const

describe('planned replay data plane', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let baseUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    baseUrl = `http://127.0.0.1:${(testApp.app.server.address() as AddressInfo).port}`
  })

  beforeEach(async () => {
    await testApp.reset()
    const imported = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: { ...CASSETTE, replace: true },
    })
    expect(imported.statusCode).toBe(200)
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  function prepare(planId: string, ttlMs?: number) {
    return testApp.services.replay.prepare({
      planId,
      specDigest: digestJson({ task: 'planned-replay', planId }),
      seed: `seed:${planId}`,
      method: 'POST',
      path: REQUEST_PATH,
      body: REQUEST_BODY,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      query: QUERY,
      timing: TIMING,
      ...(ttlMs === undefined ? {} : { ttlMs }),
    })
  }

  async function sendPlanned(planId: string, body: unknown = REQUEST_BODY, extraHeaders: Record<string, string> = {}) {
    return await fetch(`${baseUrl}${REQUEST_PATH}?cassette=${CASSETTE_NAME}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'x-mimicai-plan-id': planId,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    })
  }

  it('executes the immutable plan once without recomputing timing from request headers', async () => {
    const prepared = await prepare('plan-once')
    expect(prepared).toMatchObject({
      ok: true,
      planId: 'plan-once',
      protocol: 'openai-chat',
      source: 'cassette',
      streaming: true,
      timing: {
        latencyMs: 35,
        generationSpeed: 80,
        generationDurationMs: 50,
        totalDurationMs: 85,
        inputUnits: 3,
        outputUnits: 4,
      },
    })
    if (!prepared.ok) return
    expect(prepared.plan).toMatchObject({
      id: 'plan-once',
      seed: 'seed:plan-once',
      binding: {
        protocol: 'openai-chat',
        method: 'POST',
        path: REQUEST_PATH,
        streaming: true,
      },
      payload: {
        protocol: 'openai-chat',
        source: 'cassette',
        streaming: true,
      },
    })
    expect(prepared.plan.payload.events.map((event) => event.frame).join('')).toContain('planned pong')
    expect(verifySimulationPlan(prepared.plan)).toBe(true)
    expect(Object.isFrozen(prepared.plan.payload)).toBe(true)
    expect(testApp.services.replay.planStatus('plan-once')?.state).toBe('prepared')

    const response = await sendPlanned('plan-once', REQUEST_BODY, {
      'x-mimicai-latency-ms': '999',
      'x-mimicai-generation-speed': '1',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-planned')).toBe('1')
    expect(response.headers.get('x-mimicai-plan-id')).toBe('plan-once')
    expect(response.headers.get('x-mimicai-latency-ms')).toBe('35')
    expect(response.headers.get('x-mimicai-generation-speed')).toBe('80.000')
    expect(await response.text()).toContain('planned pong')
    expect(testApp.services.replay.planStatus('plan-once')).toMatchObject({
      state: 'executed',
      failureCode: null,
    })

    const duplicate = await sendPlanned('plan-once')
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({
      error: { code: 'PLAN_ALREADY_USED' },
    })
  })

  it('rejects a changed request without consuming a valid plan', async () => {
    const prepared = await prepare('plan-binding')
    expect(prepared.ok).toBe(true)

    const mismatched = await sendPlanned('plan-binding', {
      ...REQUEST_BODY,
      messages: [{ role: 'user', content: 'different request' }],
    })
    expect(mismatched.status).toBe(409)
    expect(await mismatched.json()).toMatchObject({
      error: { code: 'PLAN_BINDING_MISMATCH' },
    })
    expect(testApp.services.replay.planStatus('plan-binding')?.state).toBe('prepared')

    const accepted = await sendPlanned('plan-binding')
    expect(accepted.status).toBe(200)
    await accepted.text()
    expect(testApp.services.replay.planStatus('plan-binding')?.state).toBe('executed')
  })

  it('returns an explicit error for an expired plan', async () => {
    const prepared = await prepare('plan-expired', 5)
    expect(prepared.ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))

    const response = await sendPlanned('plan-expired')
    expect(response.status).toBe(410)
    expect(await response.json()).toMatchObject({
      error: { code: 'PLAN_EXPIRED' },
    })
    expect(testApp.services.replay.planStatus('plan-expired')?.state).toBe('expired')
  })

  it('marks direct playback as uncalibrated when no plan is attached', async () => {
    const response = await fetch(
      `${baseUrl}${REQUEST_PATH}?cassette=${CASSETTE_NAME}&latency_ms=1&generation_speed=1000`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
        },
        body: JSON.stringify(REQUEST_BODY),
      },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-planned')).toBe('0')
    expect(response.headers.get('x-mimicai-plan-id')).toBeNull()
    await response.text()
  })
})
