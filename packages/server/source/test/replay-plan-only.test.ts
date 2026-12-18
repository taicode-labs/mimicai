import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { createReplayService } from '@modules/replay/service'
import { applyProtocolPlanReference } from '@root/protocols'
import type { Database } from '@root/stores/database'
import { describe, expect, it } from 'vitest'

const BODY = {
  model: 'direct-client-model',
  stream: true,
  messages: [{ role: 'user', content: 'default gateway health check' }],
}

const HEADERS = {
  'content-type': 'application/json',
  accept: 'text/event-stream',
}

function replayService() {
  const db = {
    monitor: {
      async findUnique() {
        return {
          experimentSpecification: {
            digest: 'a'.repeat(64),
            gatewayEndpointId: 'unknown-endpoint',
            datasetRevisionId: null,
            datasetRevision: null,
            requestConfiguration: {
              model: 'mimicai-default',
              prompt: 'unknown gateway fallback',
              streaming: true,
            },
            executionConfiguration: {
              concurrency: 1,
              turbo: false,
              requestsPerStage: 1,
              timeoutMilliseconds: 120_000,
              connectionMode: 'shared-agent',
            },
            measurementConfiguration: {
              timingPresetId: 'preset-fast',
              timingPresetName: 'fast',
              expectedLatencyMilliseconds: 300,
              expectedLatencyJitter: 0,
              expectedGenerationSpeed: 80,
              expectedGenerationSpeedJitter: 0,
              startupComparisonGroupCount: 0,
            },
          },
        }
      },
    },
  } as unknown as Database
  const datasets = {
    match() {
      throw new Error('default synthetic replay must not consult datasets')
    },
  } as unknown as DatasetRevisionService
  return createReplayService({ onMiss: 'error', matchThreshold: 0.8 }, datasets, db)
}

describe('plan-only replay data plane', () => {
  it('serves an unplanned request from the built-in unknown gateway monitor', async () => {
    const service = replayService()
    const result = await service.begin({
      method: 'POST',
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    })

    expect(result.succeeded).toBe(true)
    if (!result.succeeded) return
    expect(result).toMatchObject({
      protocol: 'openai-chat-completions',
      source: 'synthetic',
      streaming: true,
      calibrated: true,
    })
    const stream = result.plan.events.map((event) => event.frame).join('')
    expect(stream).toContain('mimicai ')
    expect(stream).toContain('synthetic ')
    expect(stream).toContain('output')
    expect(result.plan.events.at(-1)?.elapsedMilliseconds).toBe(400)
    expect(service.planStatus(result.simulationPlanId)).toMatchObject({
      state: 'claimed',
      failureCode: null,
    })
  })

  it('serves unplanned requests for every registered protocol', async () => {
    const cases = [
      {
        protocol: 'openai-chat-completions',
        path: '/v1/chat/completions',
        body: BODY,
        headers: HEADERS,
      },
      {
        protocol: 'openai-responses',
        path: '/v1/responses',
        body: {
          model: 'direct-client-model',
          stream: true,
          input: 'default gateway health check',
        },
        headers: HEADERS,
      },
      {
        protocol: 'anthropic-messages',
        path: '/v1/messages',
        body: {
          model: 'direct-client-model',
          stream: true,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'default gateway health check' }],
        },
        headers: HEADERS,
      },
      {
        protocol: 'google-gemini',
        path: '/v1beta/models/direct-client-model:streamGenerateContent',
        body: {
          contents: [{ role: 'user', parts: [{ text: 'default gateway health check' }] }],
        },
        headers: HEADERS,
      },
    ] as const

    for (const item of cases) {
      const service = replayService()
      const result = await service.begin({
        method: 'POST',
        path: item.path,
        body: item.body,
        headers: item.headers,
      })

      expect(result).toMatchObject({
        succeeded: true,
        protocol: item.protocol,
        source: 'synthetic',
        streaming: true,
        calibrated: true,
      })
    }
  })

  it('ignores legacy request-body markers when no plan reference is present', async () => {
    const service = replayService()
    const result = await service.begin({
      method: 'POST',
      path: '/v1/chat/completions',
      body: {
        ...BODY,
        metadata: {
          mimicai_task_id: 'forged-task',
          mimicai_request_kind: 'empty-task',
        },
      },
      headers: HEADERS,
    })

    expect(result.succeeded).toBe(true)
    if (!result.succeeded) return
    expect(result.source).toBe('synthetic')
    const stream = result.plan.events.map((event) => event.frame).join('')
    expect(stream).toContain('mimicai ')
    expect(stream).toContain('synthetic ')
    expect(stream).toContain('output')
  })

  it('rejects a forged plan reference instead of falling back to the default monitor', async () => {
    const service = replayService()
    const request = applyProtocolPlanReference('openai-chat-completions', {
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      planId: 'forged-plan-id',
    })
    const result = await service.begin({
      method: 'POST',
      path: request.path,
      body: request.body,
      headers: request.headers,
    })

    expect(result).toMatchObject({
      succeeded: false,
      status: 404,
      code: 'PLAN_NOT_FOUND',
    })
  })
})
