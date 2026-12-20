import { randomUUID } from 'node:crypto'

import { applyMimicaiRequestControl } from '@root/protocols'
import { createTestApp } from '@root/server.test-support'
import { digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const TASK_ID = 'task-probe'

describe('planned protocol baseline probe', () => {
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

  async function plannedEmptyTask(protocol: string, path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ body: Record<string, unknown>; headers: Record<string, string> }> {
    const planId = randomUUID()
    const prepared = await testApp.services.replay.prepare({
      planId,
      taskId: TASK_ID,
      protocol,
      specificationDigest: digestJson({ kind: 'emptyTask', protocol, path }),
      seed: `probe:${planId}`,
      method: 'POST',
      path,
      body,
      requestDigest: requestDigest(body),
      headers,
      source: 'emptyTask',
      datasetName: null,
      datasetRevisionId: null,
      timing: {
        latencyMilliseconds: 10,
        generationSpeed: 100,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
    })
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) throw new Error(prepared.message)
    const controlled = applyMimicaiRequestControl({
      path,
      body,
      headers,
    }, { taskId: TASK_ID, planId })
    return {
      body: controlled.body as Record<string, unknown>,
      headers: controlled.headers as Record<string, string>,
    }
  }

  it('serves a minimal Chat Completions JSON response through an emptyTask plan', async () => {
    const path = '/v1/chat/completions'
    const planned = await plannedEmptyTask('openai-chat-completions', path, {
      model: 'baseline-model',
      stream: false,
      messages: [{ role: 'user', content: 'ping' }],
    })
    const response = await testApp.app.inject({
      method: 'POST',
      url: path,
      headers: planned.headers,
      payload: planned.body,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['x-mimicai-empty-task']).toBeUndefined()
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.json()).toMatchObject({
      object: 'chat.completion',
      model: 'baseline-model',
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  })

  it('serves minimal SSE for OpenAI Responses and Anthropic Messages through plans', async () => {
    const responsesPath = '/v1/responses'
    const responsesPlanned = await plannedEmptyTask(
      'openai-responses',
      responsesPath,
      { model: 'baseline-model', stream: true, input: 'ping' },
      { accept: 'text/event-stream' },
    )
    const responses = await testApp.app.inject({
      method: 'POST',
      url: responsesPath,
      headers: responsesPlanned.headers,
      payload: responsesPlanned.body,
    })
    expect(responses.statusCode).toBe(200)
    expect(responses.headers['content-type']).toContain('text/event-stream')
    expect(responses.body).toContain('response.completed')

    const anthropicPath = '/v1/messages'
    const anthropicPlanned = await plannedEmptyTask(
      'anthropic-messages',
      anthropicPath,
      {
        model: 'baseline-model',
        stream: true,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }],
      },
      { accept: 'text/event-stream' },
    )
    const anthropic = await testApp.app.inject({
      method: 'POST',
      url: anthropicPath,
      headers: anthropicPlanned.headers,
      payload: anthropicPlanned.body,
    })
    expect(anthropic.statusCode).toBe(200)
    expect(anthropic.headers['content-type']).toContain('text/event-stream')
    expect(anthropic.body).toContain('message_start')
    expect(anthropic.body).toContain('message_stop')
  })

  it('serves planned minimal Gemini JSON and removes the old standalone nop route', async () => {
    const geminiPath = '/v1beta/models/gemini-baseline:generateContent'
    const geminiPlanned = await plannedEmptyTask(
      'google-gemini',
      geminiPath,
      { contents: [{ role: 'user', parts: [{ text: 'ping' }] }] },
      { accept: 'application/json' },
    )
    const gemini = await testApp.app.inject({
      method: 'POST',
      url: geminiPath,
      headers: geminiPlanned.headers,
      payload: geminiPlanned.body,
    })
    expect(gemini.statusCode).toBe(200)
    expect(gemini.json()).toMatchObject({
      modelVersion: 'gemini-baseline',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { totalTokenCount: 2 },
    })

    const removed = await testApp.app.inject({ method: 'GET', url: '/nop' })
    expect(removed.statusCode).toBe(404)
  })

  it('does not let an unplanned empty-task marker override the protocol default response', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: {
        model: 'baseline-model',
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
        metadata: {
          mimicai_request_kind: 'empty-task',
        },
      },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      choices: [{
        message: {
          content: 'mimicai synthetic output',
        },
      }],
    })
  })
})
