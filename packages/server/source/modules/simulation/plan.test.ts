import { findMatch, indexEntry } from '@modules/dataset-revision/matcher'
import {
  createSimulationPlan,
  createSimulationPlanRegistry,
  verifySimulationPlan,
} from '@modules/simulation'
import { canonicalJson, digestJson } from '@shared/canonical-json'
import { requestDigest } from '@shared/request-identity'
import { describe, expect, it } from 'vitest'

const BODY = {
  model: 'mimicai-synthetic',
  stream: true,
  messages: [{ role: 'user', content: 'ping' }],
}

const PROTOCOL = 'openai-chat-completions'

const TIMING = {
  latencyMilliseconds: 40,
  generationSpeed: 80,
  generationDurationMilliseconds: 100,
  totalDurationMilliseconds: 140,
  inputUnits: 12,
  outputUnits: 8,
} as const

function planInput(id = 'request-1', taskId: string | null = null) {
  return {
    id,
    taskId,
    requestProtocol: PROTOCOL,
    responseSource: 'generated' as const,
    expectedResponseProtocol: null,
    requestDatasetEntryId: 'dataset-entry-1',
    responseSampleId: null,
    timingPresetId: 'timing-preset-1',
    specificationDigest: digestJson({ name: 'test-experiment-specification' }),
    timing: TIMING,
    payload: {
      kind: 'generated',
      source: 'synthetic',
      events: [
        { elapsedMilliseconds: 40, frame: 'data: first\n\n' },
        { elapsedMilliseconds: 140, frame: 'data: [DONE]\n\n' },
      ],
    },
    seed: 'execution-1:request-1',
  }
}

function samplePlanInput(id = 'sample-request') {
  return {
    ...planInput(id),
    responseSource: 'sample' as const,
    expectedResponseProtocol: 'anthropic-messages',
    responseSampleId: 'sample-1',
  }
}

describe('canonical simulation payloads', () => {
  it('produces the same digest regardless of object key insertion order', () => {
    const left = { b: 2, a: { y: true, x: null } }
    const right = { a: { x: null, y: true }, b: 2 }

    expect(canonicalJson(left)).toBe(canonicalJson(right))
    expect(digestJson(left)).toBe(digestJson(right))
  })

  it('rejects values that cannot cross the internal JSON boundary safely', () => {
    expect(() => canonicalJson({ value: Number.NaN })).toThrow()
    expect(() => canonicalJson({ value: new Date() })).toThrow()
    expect(() => canonicalJson({ value: undefined })).not.toThrow()
    expect(canonicalJson({ value: undefined })).toBe('{}')
  })
})

describe('request semantic digest', () => {
  it('ignores top-level transport controls added by a gateway', () => {
    const withStreamOptions = {
      ...BODY,
      stream_options: { include_usage: true },
    }

    expect(requestDigest(withStreamOptions)).toBe(requestDigest(BODY))
    expect(requestDigest({ ...BODY, stream: false })).toBe(requestDigest(BODY))
  })

  it('keeps nested fields and semantic request content in the digest', () => {
    const nestedTransportLikeField = {
      ...BODY,
      messages: [{
        role: 'user',
        content: 'ping',
        stream_options: { include_usage: true },
      }],
    }

    expect(requestDigest(nestedTransportLikeField)).not.toBe(requestDigest(BODY))
    expect(requestDigest({
      ...BODY,
      messages: [{ role: 'user', content: 'pong' }],
    })).not.toBe(requestDigest(BODY))
  })

  it('uses the same semantic digest for dataset matching', () => {
    const indexed = indexEntry({
      id: 'entry-1',
      datasetRevisionId: 'revision-1',
      datasetName: 'dataset-1',
      protocol: 'openai-chat-completions',
      datasetVersion: '1',
      sequence: 0,
      sessionId: null,
      request: {
        method: 'POST',
        path: '/v1/chat/completions',
        body: BODY,
      },
      response: { status: 200, body: {} },
      usage: null,
      timing: null,
      tags: [],
    })

    const matched = findMatch(
      [indexed],
      {
        method: 'POST',
        path: '/v1/chat/completions',
        body: {
          ...BODY,
          stream: false,
          stream_options: { include_usage: true },
        },
      },
      { threshold: 1, onMiss: 'error' },
    )
    expect(matched).toMatchObject({
      entry: { id: 'entry-1' },
      score: 1,
      mode: 'content',
    })

    expect(findMatch(
      [indexed],
      {
        method: 'POST',
        path: '/v1/chat/completions',
        body: BODY,
      },
      { threshold: 1, onMiss: 'nearest', entryId: 'entry-1' },
    )).toMatchObject({
      entry: { id: 'entry-1' },
      mode: 'pinned-entry',
    })
    expect(findMatch(
      [indexed],
      {
        method: 'POST',
        path: '/v1/chat/completions',
        body: BODY,
      },
      { threshold: 1, onMiss: 'nearest', entryId: 'missing-entry' },
    )).toBeNull()
  })
})

describe('immutable simulation plan', () => {
  it('freezes the complete plan and includes a verifiable integrity digest', () => {
    const input = planInput()
    const plan = createSimulationPlan({
      ...input,
      createdTime: '1970-01-01T00:00:01.000Z',
      expireTime: '1970-01-01T00:00:31.000Z',
    })

    input.payload.events[0]!.frame = 'tampered'
    expect(plan.payload.events[0]?.frame).toBe('data: first\n\n')
    expect(Object.isFrozen(plan)).toBe(true)
    expect(Object.isFrozen(plan.timing)).toBe(true)
    expect(Object.isFrozen(plan.payload)).toBe(true)
    expect(plan).toMatchObject({
      requestProtocol: PROTOCOL,
      responseSource: 'generated',
      expectedResponseProtocol: null,
      requestDatasetEntryId: 'dataset-entry-1',
      timingPresetId: 'timing-preset-1',
    })
    expect(verifySimulationPlan(plan)).toBe(true)
    expect(verifySimulationPlan({
      ...plan,
      timing: { ...plan.timing, latencyMilliseconds: 41 },
    })).toBe(false)
  })
})

describe('simulation plan registry', () => {
  function registryWithClock(initialNowMilliseconds = 10_000) {
    let nowMilliseconds = initialNowMilliseconds
    const registry = createSimulationPlanRegistry({
      nowMilliseconds: () => nowMilliseconds,
      defaultTimeToLiveMilliseconds: 5_000,
      retentionMilliseconds: 60_000,
    })
    return {
      registry,
      advance(ms: number) {
        nowMilliseconds += ms
      },
    }
  }

  it('claims a prepared plan once and records execution completion', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.get(prepared.plan.id)).toEqual(prepared.plan)
    expect(registry.status(prepared.plan.id)?.state).toBe('prepared')

    const claimed = registry.claim(prepared.plan.id, {
      taskId: null,
      observedProtocol: PROTOCOL,
    })
    expect(claimed.succeeded).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'claimed',
      observedProtocol: PROTOCOL,
      claimedTime: '1970-01-01T00:00:10.000Z',
      completedTime: null,
      failureCode: null,
    })
    expect(registry.claim(prepared.plan.id, {
      taskId: null,
      observedProtocol: PROTOCOL,
    })).toEqual({
      succeeded: false,
      code: 'PLAN_ALREADY_USED',
    })
    expect(registry.complete({
      id: prepared.plan.id,
      succeeded: true,
      completedTime: '1970-01-01T00:00:10.140Z',
    })).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'executed',
      observedProtocol: PROTOCOL,
      claimedTime: '1970-01-01T00:00:10.000Z',
      completedTime: '1970-01-01T00:00:10.140Z',
      failureCode: null,
    })
  })

  it('associates a plan with its task ID without consuming it on mismatch', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput('task-bound-request', 'task-owner'))
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.claim(prepared.plan.id, {
      taskId: 'task-other',
      observedProtocol: PROTOCOL,
    })).toEqual({
      succeeded: false,
      code: 'PLAN_TASK_MISMATCH',
    })
    expect(registry.status(prepared.plan.id)?.state).toBe('prepared')
    expect(registry.claim(prepared.plan.id, {
      taskId: 'task-owner',
      observedProtocol: PROTOCOL,
    }).succeeded).toBe(true)
  })

  it('allows generated plans to use a different protocol observed upstream', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput('generated-request'))
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.claim(prepared.plan.id, {
      taskId: null,
      observedProtocol: 'anthropic-messages',
    }).succeeded).toBe(true)
    expect(registry.status(prepared.plan.id)?.observedProtocol).toBe('anthropic-messages')
  })

  it('rejects a response sample protocol mismatch without consuming the plan', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(samplePlanInput())
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.claim(prepared.plan.id, {
      taskId: null,
      observedProtocol: PROTOCOL,
    })).toEqual({
      succeeded: false,
      code: 'RESPONSE_PROTOCOL_MISMATCH',
    })
    expect(registry.status(prepared.plan.id)).toMatchObject({
      state: 'prepared',
      failureCode: 'RESPONSE_PROTOCOL_MISMATCH',
    })
    expect(registry.claim(prepared.plan.id, {
      taskId: null,
      observedProtocol: 'anthropic-messages',
    }).succeeded).toBe(true)
  })

  it('expires plans before execution and invalidates claimed plans on demand', () => {
    const { registry, advance } = registryWithClock()
    const expired = registry.prepare(planInput('expired-request'))
    const invalidated = registry.prepare(planInput('invalidated-request'))
    expect(expired.succeeded).toBe(true)
    expect(invalidated.succeeded).toBe(true)
    if (!expired.succeeded || !invalidated.succeeded) return

    expect(registry.claim(invalidated.plan.id, {
      taskId: null,
      observedProtocol: PROTOCOL,
    }).succeeded).toBe(true)
    expect(registry.invalidate(invalidated.plan.id, 'TARGET_ABORTED')).toBe(true)
    expect(registry.status(invalidated.plan.id)).toMatchObject({
      state: 'invalidated',
      failureCode: 'TARGET_ABORTED',
    })
    expect(registry.complete({ id: invalidated.plan.id, succeeded: true })).toBe(false)

    advance(5_001)
    expect(registry.claim(expired.plan.id, {
      taskId: null,
      observedProtocol: PROTOCOL,
    })).toEqual({
      succeeded: false,
      code: 'PLAN_EXPIRED',
    })
    expect(registry.status(expired.plan.id)?.state).toBe('expired')
  })

  it('keeps plan IDs unique and prunes only after the retention window', () => {
    const { registry, advance } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.prepare(planInput())).toEqual({
      succeeded: false,
      code: 'DUPLICATE_PLAN_ID',
    })
    advance(60_001)
    expect(registry.prune()).toBe(0)
    advance(5_000)
    expect(registry.prune()).toBe(1)
    expect(registry.get(prepared.plan.id)).toBeNull()
  })
})
