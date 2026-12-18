import type { AddressInfo } from 'node:net'

import { digestJson } from '@helpers/canonical-json'
import { requestDigest } from '@helpers/request-identity'
import { verifySimulationPlan } from '@modules/simulation'
import { applyProtocolRequestControl } from '@root/protocols'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

const DATASET_NAME = 'planned-replay-test'
const REQUEST_PATH = '/v1/chat/completions'
const TASK_ID = 'monitor:12345678-1234-1234-1234-123456789abc'
const REQUEST_BODY = {
  model: 'mimicai-planned-test',
  stream: true,
  messages: [{ role: 'user', content: 'plan this response' }],
}

const DATASET = {
  datasetName: DATASET_NAME,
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
  dataset_name: DATASET_NAME,
  latency_milliseconds: '999',
  generation_speed: '1',
} as const

const TIMING = {
  latencyMilliseconds: 35,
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
      url: '/dataset/revision/import',
      payload: { ...DATASET, replace: true },
    })
    expect(imported.statusCode).toBe(200)
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  function prepare(planId: string, timeToLiveMilliseconds?: number) {
    return testApp.services.replay.prepare({
      planId,
      taskId: TASK_ID,
      protocol: 'openai-chat-completions',
      specificationDigest: digestJson({ task: 'planned-replay', planId }),
      seed: `seed:${planId}`,
      method: 'POST',
      path: REQUEST_PATH,
      body: REQUEST_BODY,
      requestDigest: requestDigest(REQUEST_BODY),
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      query: QUERY,
      source: 'datasetRevision',
      datasetName: DATASET_NAME,
      datasetRevisionId: null,
      timing: TIMING,
      ...(timeToLiveMilliseconds === undefined ? {} : { timeToLiveMilliseconds }),
    })
  }

  async function sendPlanned(planId: string, body: unknown = REQUEST_BODY, query: Record<string, string> = {}) {
    const controlled = applyProtocolRequestControl('openai-chat-completions', {
      path: REQUEST_PATH,
      body,
      headers: {},
    }, {
      taskId: TASK_ID,
      planId,
      requestKind: 'formal',
    })
    const search = new URLSearchParams({ dataset_name: DATASET_NAME, ...query })
    return await fetch(`${baseUrl}${REQUEST_PATH}?${search.toString()}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(controlled.body),
    })
  }

  it('executes the immutable plan once without recomputing timing from the request', async () => {
    const prepared = await prepare('plan-once')
    expect(prepared).toMatchObject({
      succeeded: true,
      planId: 'plan-once',
      protocol: 'openai-chat-completions',
      source: 'datasetRevision',
      streaming: true,
      timing: {
        latencyMilliseconds: 35,
        generationSpeed: 80,
        generationDurationMilliseconds: 50,
        totalDurationMilliseconds: 85,
        inputUnits: 3,
        outputUnits: 4,
      },
    })
    if (!prepared.succeeded) return
    expect(prepared.plan).toMatchObject({
      id: 'plan-once',
      seed: 'seed:plan-once',
      binding: {
        protocol: 'openai-chat-completions',
        method: 'POST',
        path: REQUEST_PATH,
        streaming: true,
        taskId: TASK_ID,
      },
      payload: {
        protocol: 'openai-chat-completions',
        source: 'datasetRevision',
        streaming: true,
      },
    })
    expect(prepared.plan.payload.events.map((event) => event.frame).join('')).toContain('planned pong')
    expect(verifySimulationPlan(prepared.plan)).toBe(true)
    expect(Object.isFrozen(prepared.plan.payload)).toBe(true)
    expect(testApp.services.replay.planStatus('plan-once')?.state).toBe('prepared')

    const response = await sendPlanned('plan-once', REQUEST_BODY, {
      latency_milliseconds: '999',
      generation_speed: '1',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-planned')).toBeNull()
    expect(response.headers.get('x-mimicai-plan-id')).toBeNull()
    expect(response.headers.get('x-mimicai-latency-milliseconds')).toBeNull()
    expect(response.headers.get('x-mimicai-generation-speed')).toBeNull()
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
    expect(prepared.succeeded).toBe(true)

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

  it('accepts transport-only fields added by a gateway without changing the plan', async () => {
    const prepared = await prepare('plan-transport-fields')
    expect(prepared.succeeded).toBe(true)

    const response = await sendPlanned('plan-transport-fields', {
      ...REQUEST_BODY,
      stream_options: { include_usage: true },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-planned')).toBeNull()
    expect(response.headers.get('x-mimicai-plan-id')).toBeNull()
    expect(await response.text()).toContain('planned pong')
    expect(testApp.services.replay.planStatus('plan-transport-fields')).toMatchObject({
      state: 'executed',
      failureCode: null,
    })
  })

  it('returns an explicit error for an expired plan', async () => {
    const prepared = await prepare('plan-expired', 5)
    expect(prepared.succeeded).toBe(true)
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
      `${baseUrl}${REQUEST_PATH}?dataset_name=${DATASET_NAME}&latency_milliseconds=1&generation_speed=1000`,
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
    expect(response.headers.get('x-mimicai-planned')).toBeNull()
    expect(response.headers.get('x-mimicai-plan-id')).toBeNull()
    await response.text()
  })
})
