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

const BINDING = {
  protocol: 'openai-chat-completions',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: requestDigest(BODY),
} as const

const TIMING = {
  latencyMilliseconds: 40,
  generationSpeed: 80,
  generationDurationMilliseconds: 100,
  totalDurationMilliseconds: 140,
  inputUnits: 12,
  outputUnits: 8,
} as const

function planInput(id = 'request-1') {
  return {
    id,
    specificationDigest: digestJson({ name: 'test-experiment-specification' }),
    binding: BINDING,
    timing: TIMING,
    payload: {
      source: 'synthetic',
      events: [
        { elapsedMilliseconds: 40, frame: 'data: first\n\n' },
        { elapsedMilliseconds: 140, frame: 'data: [DONE]\n\n' },
      ],
    },
    seed: 'execution-1:request-1',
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
      createdTimeMilliseconds: 1_000,
      expiresTimeMilliseconds: 31_000,
    })

    input.payload.events[0]!.frame = 'tampered'
    expect(plan.payload.events[0]?.frame).toBe('data: first\n\n')
    expect(Object.isFrozen(plan)).toBe(true)
    expect(Object.isFrozen(plan.binding)).toBe(true)
    expect(Object.isFrozen(plan.timing)).toBe(true)
    expect(Object.isFrozen(plan.payload)).toBe(true)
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

    const claimed = registry.claim(prepared.plan.id, BINDING)
    expect(claimed.succeeded).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'claimed',
      claimedTimeMilliseconds: 10_000,
      completedTimeMilliseconds: null,
      failureCode: null,
    })
    expect(registry.claim(prepared.plan.id, BINDING)).toEqual({
      succeeded: false,
      code: 'PLAN_ALREADY_USED',
    })
    expect(registry.complete({
      id: prepared.plan.id,
      succeeded: true,
      completedTimeMilliseconds: 10_140,
    })).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'executed',
      claimedTimeMilliseconds: 10_000,
      completedTimeMilliseconds: 10_140,
      failureCode: null,
    })
  })

  it('rejects mismatched bindings without consuming the plan', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.claim(prepared.plan.id, {
      ...BINDING,
      path: '/v1/responses',
    })).toEqual({
      succeeded: false,
      code: 'PLAN_BINDING_MISMATCH',
    })
    expect(registry.status(prepared.plan.id)?.state).toBe('prepared')
    expect(registry.claim(prepared.plan.id, BINDING).succeeded).toBe(true)
  })

  it('accepts a gateway-normalized request body for the same protocol binding', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.succeeded).toBe(true)
    if (!prepared.succeeded) return

    expect(registry.claim(prepared.plan.id, {
      ...BINDING,
      requestDigest: requestDigest({ ...BODY, model: 'gateway-mapped-model' }),
    }).succeeded).toBe(true)
  })

  it('expires plans before execution and invalidates claimed plans on demand', () => {
    const { registry, advance } = registryWithClock()
    const expired = registry.prepare(planInput('expired-request'))
    const invalidated = registry.prepare(planInput('invalidated-request'))
    expect(expired.succeeded).toBe(true)
    expect(invalidated.succeeded).toBe(true)
    if (!expired.succeeded || !invalidated.succeeded) return

    expect(registry.claim(invalidated.plan.id, BINDING).succeeded).toBe(true)
    expect(registry.invalidate(invalidated.plan.id, 'TARGET_ABORTED')).toBe(true)
    expect(registry.status(invalidated.plan.id)).toMatchObject({
      state: 'invalidated',
      failureCode: 'TARGET_ABORTED',
    })
    expect(registry.complete({ id: invalidated.plan.id, succeeded: true })).toBe(false)

    advance(5_001)
    expect(registry.claim(expired.plan.id, BINDING)).toEqual({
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
