import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { createReplayService } from '@modules/replay/service'
import { applyMimicaiRequestControl } from '@root/protocols'
import { requestDigest } from '@shared/request-identity'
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
  const datasets = {
    match() {
      throw new Error('protocol default response must not consult datasets')
    },
  } as unknown as DatasetRevisionService
  return createReplayService({ onMiss: 'error', matchThreshold: 0.8 }, datasets)
}

function prepareSyntheticPlan(service: ReturnType<typeof replayService>, planId: string, taskId = 'task-owner') {
  return service.prepare({
    planId,
    taskId,
    protocol: 'openai-chat-completions',
    specificationDigest: 'a'.repeat(64),
    seed: `seed:${planId}`,
    method: 'POST',
    path: '/v1/chat/completions',
    body: BODY,
    requestDigest: requestDigest(BODY),
    headers: HEADERS,
    source: 'synthetic',
    datasetName: null,
    datasetRevisionId: null,
    timing: {
      latencyMilliseconds: 1,
      generationSpeed: 100,
      latencyJitter: 0,
      generationSpeedJitter: 0,
    },
  })
}

describe('protocol default responses', () => {
  it('serves an unplanned request without consulting task or monitor configuration', async () => {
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
    expect(result.plan.events.at(-1)?.elapsedMilliseconds).toBeLessThanOrEqual(1)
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

  it('accepts parameter-free requests for every registered protocol', async () => {
    const cases = [
      {
        protocol: 'openai-chat-completions',
        path: '/v1/chat/completions',
      },
      {
        protocol: 'openai-responses',
        path: '/v1/responses',
      },
      {
        protocol: 'anthropic-messages',
        path: '/v1/messages',
      },
      {
        protocol: 'google-gemini',
        path: '/v1beta/models/default-model:generateContent',
      },
    ] as const

    for (const item of cases) {
      const service = replayService()
      const result = await service.begin({
        method: 'POST',
        path: item.path,
        body: {},
        headers: { 'content-type': 'application/json' },
      })

      expect(result).toMatchObject({
        succeeded: true,
        protocol: item.protocol,
        source: 'synthetic',
        streaming: false,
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
          'mimicai-task-id': 'forged-task',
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

  it('rejects a forged plan reference instead of falling back to a protocol default response', async () => {
    const service = replayService()
    const request = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      taskId: 'task-forged',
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

  it('rejects a request that carries only one of the two locating headers', async () => {
    const service = replayService()
    const result = await service.begin({
      method: 'POST',
      path: '/v1/chat/completions',
      body: BODY,
      headers: {
        ...HEADERS,
          'mimicai-task-id': 'task-only',
      },
    })

    expect(result).toMatchObject({
      succeeded: false,
      status: 400,
      code: 'INVALID_REQUEST_CONTROL',
    })
  })

  it('binds a plan to its task header and rejects a different task ID', async () => {
    const service = replayService()
    const planId = 'plan-task-bound'
    const prepared = await service.prepare({
      planId,
      taskId: 'task-owner',
      protocol: 'openai-chat-completions',
      specificationDigest: 'a'.repeat(64),
      seed: 'task-binding-seed',
      method: 'POST',
      path: '/v1/chat/completions',
      body: BODY,
      requestDigest: requestDigest(BODY),
      headers: HEADERS,
      source: 'synthetic',
      datasetName: null,
      datasetRevisionId: null,
      timing: {
        latencyMilliseconds: 1,
        generationSpeed: 100,
        latencyJitter: 0,
        generationSpeedJitter: 0,
      },
    })
    expect(prepared.succeeded).toBe(true)

    const mismatched = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      taskId: 'task-other',
      planId,
    })
    const rejected = await service.begin({
      method: 'POST',
      path: mismatched.path,
      body: mismatched.body,
      headers: mismatched.headers,
    })
    expect(rejected).toMatchObject({
      succeeded: false,
      status: 409,
      code: 'PLAN_TASK_MISMATCH',
    })
    expect(service.planStatus(planId)?.state).toBe('prepared')

    const matched = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      taskId: 'task-owner',
      planId,
    })
    const accepted = await service.begin({
      method: 'POST',
      path: matched.path,
      body: matched.body,
      headers: matched.headers,
    })
    expect(accepted).toMatchObject({
      succeeded: true,
      protocol: 'openai-chat-completions',
      simulationPlanId: planId,
    })
  })

  it('rejects a different protocol without consuming the plan', async () => {
    const service = replayService()
    const planId = 'plan-protocol-bound'
    expect((await prepareSyntheticPlan(service, planId)).succeeded).toBe(true)

    const mismatched = applyMimicaiRequestControl({
      path: '/v1/responses',
      body: {
        model: 'gateway-mapped-model',
        stream: true,
        input: 'different protocol',
      },
      headers: HEADERS,
    }, {
      taskId: 'task-owner',
      planId,
    })
    expect(await service.begin({
      method: 'POST',
      path: mismatched.path,
      body: mismatched.body,
      headers: mismatched.headers,
    })).toMatchObject({
      succeeded: false,
      status: 409,
      code: 'PLAN_PROTOCOL_MISMATCH',
    })
    expect(service.planStatus(planId)?.state).toBe('prepared')

    const matched = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      taskId: 'task-owner',
      planId,
    })
    expect(await service.begin({
      method: 'POST',
      path: matched.path,
      body: matched.body,
      headers: matched.headers,
    })).toMatchObject({
      succeeded: true,
      protocol: 'openai-chat-completions',
    })
  })

  it('rejects a non-streaming request without consuming the streaming plan', async () => {
    const service = replayService()
    const planId = 'plan-stream-only'
    expect((await prepareSyntheticPlan(service, planId)).succeeded).toBe(true)

    const nonStreaming = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: {
        ...BODY,
        stream: false,
      },
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
    }, {
      taskId: 'task-owner',
      planId,
    })
    expect(await service.begin({
      method: 'POST',
      path: nonStreaming.path,
      body: nonStreaming.body,
      headers: nonStreaming.headers,
    })).toMatchObject({
      succeeded: false,
      status: 400,
      code: 'UNSUPPORTED_RESPONSE_MODE',
      streaming: false,
    })
    expect(service.planStatus(planId)?.state).toBe('prepared')

    const streaming = applyMimicaiRequestControl({
      path: '/v1/chat/completions',
      body: BODY,
      headers: HEADERS,
    }, {
      taskId: 'task-owner',
      planId,
    })
    expect(await service.begin({
      method: 'POST',
      path: streaming.path,
      body: streaming.body,
      headers: streaming.headers,
    })).toMatchObject({
      succeeded: true,
      streaming: true,
    })
  })
})
