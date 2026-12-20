import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'

import { requireProtocolAdapter } from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const DATASET = {
  datasetName: 'replay-test',
  entries: [{
    sequence: 0,
    request: {
      method: 'POST',
      path: '/v1/chat/completions',
      body: { model: 'mimicai-test', stream: true, messages: [{ role: 'user', content: 'ping' }] },
    },
    response: {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      stream: [
        { data: JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', model: 'mimicai-test', choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }] }) },
        { data: JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', model: 'mimicai-test', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) },
        { data: '[DONE]' },
      ],
    },
    usage: { inputUnits: 2, outputUnits: 4, totalUnits: 6 },
  }],
}

const TASK_ID = 'task-dataset-replay'

interface PlannedRequestInput {
  readonly protocol: string
  readonly path: string
  readonly body: Record<string, unknown>
  readonly streaming: boolean
  readonly datasetName: string
  readonly datasetRevisionId?: string | null
  readonly latencyMilliseconds: number
  readonly generationSpeed: number
}

describe('dataset revision import and planned replay', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let baseUrl = ''

  beforeAll(async () => {
    testApp = await createTestApp()
    await testApp.app.listen({ port: 0, host: '127.0.0.1' })
    const address = testApp.app.server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${address.port}`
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

  async function plannedRequest(input: PlannedRequestInput) {
    const planId = randomUUID()
    const headers = {
      'content-type': 'application/json',
      ...(input.streaming ? { accept: 'text/event-stream' } : {}),
    }
    const prepared = await testApp.services.replay.prepare({
      planId,
      taskId: TASK_ID,
      requestProtocol: input.protocol,
      specificationDigest: digestJson({ case: 'dataset-replay', planId }),
      seed: `seed:${planId}`,
      path: input.path,
      body: input.body,
      headers,
      responseSource: 'sample',
      responseSampleId: testApp.services.datasetRevision.listResponseSamples().find((sample) => (
        sample.datasetName === input.datasetName
        && (
          input.datasetRevisionId === undefined
          || input.datasetRevisionId === null
          || sample.datasetRevisionId === input.datasetRevisionId
        )
      ))?.id ?? '',
      timing: {
        latencyMilliseconds: input.latencyMilliseconds,
        generationSpeed: input.generationSpeed,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
    })
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) throw new Error(prepared.message)
    const controlled = requireProtocolAdapter(input.protocol).applyRequestControl({
      path: input.path,
      body: input.body,
      headers,
    }, { taskId: TASK_ID, planId })
    return {
      path: controlled.path,
      body: controlled.body,
      headers: controlled.headers,
    }
  }

  it('streams the recorded dataset revision with plan-frozen timing and ignores query overrides', async () => {
    const request = await plannedRequest({
      protocol: 'openai-chat-completions',
      path: '/v1/chat/completions',
      body: DATASET.entries[0]!.request.body,
      streaming: true,
      datasetName: 'replay-test',
      latencyMilliseconds: 40,
      generationSpeed: 50,
    })
    const started = Date.now()
    const response = await fetch(
      `${baseUrl}${request.path}?dataset_name=other&latency_milliseconds=1&generation_speed=999`,
      {
        method: 'POST',
        headers: request.headers,
        body: JSON.stringify(request.body),
      },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-latency-milliseconds')).toBeNull()
    expect(response.headers.get('x-mimicai-generation-speed')).toBeNull()
    expect(response.headers.get('x-mimicai-protocol')).toBeNull()
    expect(response.headers.get('x-mimicai-dataset')).toBeNull()
    expect(response.headers.get('x-mimicai-dataset-version')).toBeNull()
    expect(response.headers.get('x-mimicai-request-id')).toBeNull()
    expect(await response.text()).toContain('pong')
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)
  })

  it('serves protocol default responses without honoring query controls', async () => {
    const response = await fetch(
      `${baseUrl}/v1/chat/completions?dataset_name=replay-test&protocol=anthropic-messages&latency_milliseconds=1`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(DATASET.entries[0]!.request.body),
      },
    )
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('mimicai ')
    expect(text).toContain('synthetic ')
    expect(text).toContain('output')
    expect(text).not.toContain('pong')
  })

  it('routes legacy control markers through the protocol default response instead of treating them as an execution mode', async () => {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...DATASET.entries[0]!.request.body,
        metadata: {
          'mimicai-task-id': 'forged-task',
          mimicai_request_kind: 'synthetic',
        },
      }),
    })
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('mimicai ')
    expect(text).toContain('synthetic ')
    expect(text).toContain('output')
  })

  it('retires the legacy replay observation endpoint', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/replay/summary/get',
      payload: { hours: 1 },
    })
    expect(response.statusCode).toBe(404)
  })

  it('serves Google Gemini streaming data on the v1beta route through a plan', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install/google-gemini-demo',
      payload: { replace: true },
    })
    expect(installed.statusCode).toBe(200)

    const body = {
      contents: [{
        role: 'user',
        parts: [{ text: 'Explain a gateway replay baseline in one sentence.' }],
      }],
      generationConfig: { maxOutputTokens: 128 },
    }
    const request = await plannedRequest({
      protocol: 'google-gemini',
      path: '/v1beta/models/gemini-mimicai-demo:streamGenerateContent',
      body,
      streaming: true,
      datasetName: 'google-gemini-demo',
      latencyMilliseconds: 20,
      generationSpeed: 100,
    })
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-mimicai-protocol')).toBeNull()
    const text = await response.text()
    expect(text).toContain('candidates')
    expect(text).toContain('usageMetadata')
  })

  it('matches a planned Gemini streaming request against a generateContent entry', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install/google-gemini-tiny',
      payload: { replace: true },
    })
    expect(installed.statusCode).toBe(200)

    const body = {
      contents: [{
        role: 'user',
        parts: [{ text: 'Summarize the gateway replay requirements for tiny in one short paragraph.' }],
      }],
      generationConfig: { maxOutputTokens: 16 },
    }
    const request = await plannedRequest({
      protocol: 'google-gemini',
      path: '/v1beta/models/gemini-mimicai-demo:streamGenerateContent',
      body,
      streaming: true,
      datasetName: 'google-gemini-tiny',
      latencyMilliseconds: 1,
      generationSpeed: 1000,
    })
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
    })
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('candidates')
    expect(text).toContain('usageMetadata')
  })

  it('matches a Gemini plan when the task model differs from the recorded model', async () => {
    const installed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install/google-gemini-demo',
      payload: { replace: true },
    })
    expect(installed.statusCode).toBe(200)

    const body = {
      contents: [{
        role: 'user',
        parts: [{ text: 'Explain a gateway replay baseline in one sentence.' }],
      }],
      generationConfig: { maxOutputTokens: 128 },
    }
    const request = await plannedRequest({
      protocol: 'google-gemini',
      path: '/v1beta/models/internal%2Flatency-probe:streamGenerateContent',
      body,
      streaming: true,
      datasetName: 'google-gemini-demo',
      latencyMilliseconds: 1,
      generationSpeed: 1000,
    })
    const response = await fetch(`${baseUrl}${request.path}`, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
    })
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('candidates')
    expect(text).toContain('usageMetadata')
  })

  it('pins the exact planned revision while an unpinned plan resolves the latest revision', async () => {
    const listed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/list',
      payload: {},
    })
    const firstRevisionId = listed.json<{
      data: { list: Array<{ id: string; datasetName: string }> }
    }>().data.list.find((item) => item.datasetName === 'replay-test')?.id
    expect(firstRevisionId).toBeTypeOf('string')

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        ...DATASET,
        version: '2.0.0',
        replace: true,
        entries: [{
          ...DATASET.entries[0],
          response: {
            ...DATASET.entries[0]!.response,
            stream: [
              ...DATASET.entries[0]!.response.stream.slice(0, -2),
              {
                data: JSON.stringify({
                  id: 'chatcmpl-test',
                  object: 'chat.completion.chunk',
                  model: 'mimicai-test',
                  choices: [{
                    index: 0,
                    delta: { role: 'assistant', content: 'newer-pong' },
                    finish_reason: null,
                  }],
                }),
              },
              ...DATASET.entries[0]!.response.stream.slice(-2),
            ],
          },
        }],
      },
    })
    expect(second.statusCode).toBe(200)

    const latestRequest = await plannedRequest({
      protocol: 'openai-chat-completions',
      path: '/v1/chat/completions',
      body: DATASET.entries[0]!.request.body,
      streaming: true,
      datasetName: 'replay-test',
      latencyMilliseconds: 1,
      generationSpeed: 1000,
    })
    const latestResponse = await fetch(`${baseUrl}${latestRequest.path}`, {
      method: 'POST',
      headers: latestRequest.headers,
      body: JSON.stringify(latestRequest.body),
    })
    expect(await latestResponse.text()).toContain('newer-pong')

    const pinnedRequest = await plannedRequest({
      protocol: 'openai-chat-completions',
      path: '/v1/chat/completions',
      body: DATASET.entries[0]!.request.body,
      streaming: true,
      datasetName: 'replay-test',
      datasetRevisionId: String(firstRevisionId),
      latencyMilliseconds: 1,
      generationSpeed: 1000,
    })
    const pinnedResponse = await fetch(`${baseUrl}${pinnedRequest.path}`, {
      method: 'POST',
      headers: pinnedRequest.headers,
      body: JSON.stringify(pinnedRequest.body),
    })
    expect(pinnedResponse.status).toBe(200)
    const pinnedText = await pinnedResponse.text()
    expect(pinnedText).toContain('pong')
    expect(pinnedText).not.toContain('newer-pong')
  })
})
