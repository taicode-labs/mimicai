import type { AddressInfo } from 'node:net'

import { verifySimulationPlan } from '@modules/simulation'
import { applyMimicaiRequestControl } from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const DATASET_NAME = 'planned-replay-test'
const TASK_ID = 'task-planned-replay'
const REQUEST_PATH = '/v1/chat/completions'
const REQUEST_BODY = {
  model: 'mimicai-planned-test',
  stream: true,
  messages: [{ role: 'user', content: 'plan this response' }],
}
const NON_STREAM_REQUEST_BODY = {
  ...REQUEST_BODY,
  stream: false,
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

const TIMING = {
  latencyMilliseconds: 35,
  generationSpeed: 80,
  latencyJitter: 0,
  generationSpeedJitter: 0,
} as const

interface PrepareRequestInput {
  readonly body: unknown
  readonly path?: string
  readonly headers: Record<string, string>
  readonly timeToLiveMilliseconds?: number
}

interface SendPlannedInput {
  readonly body?: unknown
  readonly path?: string
  readonly headers?: Record<string, string>
  readonly query?: Record<string, string>
}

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

  function prepareRequest(planId: string, input: PrepareRequestInput) {
    return testApp.services.replay.prepare({
      planId,
      taskId: TASK_ID,
      protocol: 'openai-chat-completions',
      specificationDigest: digestJson({ task: 'planned-replay', planId }),
      seed: `seed:${planId}`,
      method: 'POST',
      path: input.path ?? REQUEST_PATH,
      body: input.body,
      requestDigest: requestDigest(input.body),
      headers: input.headers,
      source: 'datasetRevision',
      datasetName: DATASET_NAME,
      datasetRevisionId: null,
      timingPresetId: 'timing-planned',
      timing: TIMING,
      ...(input.timeToLiveMilliseconds === undefined
        ? {}
        : { timeToLiveMilliseconds: input.timeToLiveMilliseconds }),
    })
  }

  function prepare(planId: string, timeToLiveMilliseconds?: number) {
    return prepareRequest(planId, {
      body: REQUEST_BODY,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      ...(timeToLiveMilliseconds === undefined ? {} : { timeToLiveMilliseconds }),
    })
  }

  async function sendPlanned(planId: string, input: SendPlannedInput = {}) {
    const path = input.path ?? REQUEST_PATH
    const body = input.body ?? REQUEST_BODY
    const controlled = applyMimicaiRequestControl({
      path,
      body,
      headers: input.headers ?? {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
    }, {
      taskId: TASK_ID,
      planId,
    })
    const search = new URLSearchParams({ dataset_name: DATASET_NAME, ...input.query })
    return await fetch(`${baseUrl}${path}?${search.toString()}`, {
      method: 'POST',
      headers: controlled.headers,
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
      protocol: 'openai-chat-completions',
      datasetEntryId: expect.any(String),
      timingPresetId: 'timing-planned',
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

    const response = await sendPlanned('plan-once', {
      query: {
        latency_milliseconds: '999',
        generation_speed: '1',
      },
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

  it('claims a valid plan after a gateway rewrites the request body', async () => {
    const prepared = await prepare('plan-binding')
    expect(prepared.succeeded).toBe(true)

    const mismatched = await sendPlanned('plan-binding', {
      body: {
        ...REQUEST_BODY,
        model: 'gateway-mapped-model',
        messages: [{ role: 'user', content: 'different request' }],
      },
    })
    expect(mismatched.status).toBe(200)
    expect(await mismatched.text()).toContain('planned pong')
    expect(testApp.services.replay.planStatus('plan-binding')?.state).toBe('executed')
  })

  it('accepts transport-only fields added by a gateway without changing the plan', async () => {
    const prepared = await prepare('plan-transport-fields')
    expect(prepared.succeeded).toBe(true)

    const response = await sendPlanned('plan-transport-fields', {
      body: {
        ...REQUEST_BODY,
        stream_options: { include_usage: true },
      },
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

  it('rejects a non-streaming request without consuming the streaming plan', async () => {
    const prepared = await prepare('plan-stream-only')
    expect(prepared.succeeded).toBe(true)

    const response = await sendPlanned('plan-stream-only', {
      body: NON_STREAM_REQUEST_BODY,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { code: 'UNSUPPORTED_RESPONSE_MODE' },
    })
    expect(testApp.services.replay.planStatus('plan-stream-only')).toMatchObject({
      state: 'prepared',
      failureCode: null,
    })

    const retried = await sendPlanned('plan-stream-only')
    expect(retried.status).toBe(200)
    expect(retried.headers.get('content-type')).toContain('text/event-stream')
    expect(await retried.text()).toContain('planned pong')
  })

  it('rejects a different protocol without consuming the plan', async () => {
    const prepared = await prepare('plan-protocol')
    expect(prepared.succeeded).toBe(true)

    const response = await sendPlanned('plan-protocol', {
      path: '/v1/responses',
      body: {
        model: 'gateway-mapped-model',
        stream: true,
        input: 'gateway replaced the original request',
      },
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: { code: 'PLAN_PROTOCOL_MISMATCH' },
    })
    expect(testApp.services.replay.planStatus('plan-protocol')).toMatchObject({
      state: 'prepared',
      failureCode: null,
    })

    const retried = await sendPlanned('plan-protocol')
    expect(retried.status).toBe(200)
    expect(await retried.text()).toContain('planned pong')
    expect(testApp.services.replay.planStatus('plan-protocol')).toMatchObject({
      state: 'executed',
    })
  })

  it('ignores path-only changes while retaining the planned response', async () => {
    const prepared = await prepare('plan-normalized-path')
    expect(prepared.succeeded).toBe(true)

    const response = await sendPlanned('plan-normalized-path', {
      path: '/v1/chat/completions/gateway-normalized',
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('planned pong')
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

  it('ignores legacy query controls and serves the protocol default response', async () => {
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
    const text = await response.text()
    expect(text).toContain('mimicai ')
    expect(text).toContain('synthetic ')
    expect(text).toContain('output')
    expect(text).not.toContain('planned pong')
  })
})
