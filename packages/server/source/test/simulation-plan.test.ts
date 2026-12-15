import {
  canonicalJson,
  createSimulationPlan,
  createSimulationPlanRegistry,
  digestJson,
  verifySimulationPlan,
} from '@modules/simulation'
import { describe, expect, it } from 'vitest'

const BODY = {
  model: 'mimicai-synthetic',
  stream: true,
  messages: [{ role: 'user', content: 'ping' }],
}

const BINDING = {
  protocol: 'openai-chat',
  method: 'POST',
  path: '/v1/chat/completions',
  streaming: true,
  requestDigest: digestJson(BODY),
} as const

const TIMING = {
  latencyMs: 40,
  generationSpeed: 80,
  generationDurationMs: 100,
  totalDurationMs: 140,
  inputUnits: 12,
  outputUnits: 8,
} as const

function planInput(id = 'request-1') {
  return {
    id,
    specDigest: digestJson({ name: 'test-spec' }),
    binding: BINDING,
    timing: TIMING,
    payload: {
      source: 'synthetic',
      events: [
        { atMs: 40, frame: 'data: first\n\n' },
        { atMs: 140, frame: 'data: [DONE]\n\n' },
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

describe('immutable simulation plan', () => {
  it('freezes the complete plan and includes a verifiable integrity digest', () => {
    const input = planInput()
    const plan = createSimulationPlan({
      ...input,
      createdAtMs: 1_000,
      expiresAtMs: 31_000,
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
      timing: { ...plan.timing, latencyMs: 41 },
    })).toBe(false)
  })
})

describe('simulation plan registry', () => {
  function registryWithClock(initialNowMs = 10_000) {
    let nowMs = initialNowMs
    const registry = createSimulationPlanRegistry({
      nowMs: () => nowMs,
      defaultTtlMs: 5_000,
      retentionMs: 60_000,
    })
    return {
      registry,
      advance(ms: number) {
        nowMs += ms
      },
    }
  }

  it('claims a prepared plan once and records execution completion', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return

    expect(registry.get(prepared.plan.id)).toEqual(prepared.plan)
    expect(registry.status(prepared.plan.id)?.state).toBe('prepared')

    const claimed = registry.claim(prepared.plan.id, BINDING)
    expect(claimed.ok).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'claimed',
      claimedAtMs: 10_000,
      completedAtMs: null,
      failureCode: null,
    })
    expect(registry.claim(prepared.plan.id, BINDING)).toEqual({
      ok: false,
      code: 'PLAN_ALREADY_USED',
    })
    expect(registry.complete({
      id: prepared.plan.id,
      ok: true,
      completedAtMs: 10_140,
    })).toBe(true)
    expect(registry.status(prepared.plan.id)).toEqual({
      state: 'executed',
      claimedAtMs: 10_000,
      completedAtMs: 10_140,
      failureCode: null,
    })
  })

  it('rejects mismatched bindings without consuming the plan', () => {
    const { registry } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return

    expect(registry.claim(prepared.plan.id, {
      ...BINDING,
      path: '/v1/responses',
    })).toEqual({
      ok: false,
      code: 'PLAN_BINDING_MISMATCH',
    })
    expect(registry.status(prepared.plan.id)?.state).toBe('prepared')
    expect(registry.claim(prepared.plan.id, BINDING).ok).toBe(true)
  })

  it('expires plans before execution and invalidates claimed plans on demand', () => {
    const { registry, advance } = registryWithClock()
    const expired = registry.prepare(planInput('expired-request'))
    const invalidated = registry.prepare(planInput('invalidated-request'))
    expect(expired.ok).toBe(true)
    expect(invalidated.ok).toBe(true)
    if (!expired.ok || !invalidated.ok) return

    expect(registry.claim(invalidated.plan.id, BINDING).ok).toBe(true)
    expect(registry.invalidate(invalidated.plan.id, 'TARGET_ABORTED')).toBe(true)
    expect(registry.status(invalidated.plan.id)).toMatchObject({
      state: 'invalidated',
      failureCode: 'TARGET_ABORTED',
    })
    expect(registry.complete({ id: invalidated.plan.id, ok: true })).toBe(false)

    advance(5_001)
    expect(registry.claim(expired.plan.id, BINDING)).toEqual({
      ok: false,
      code: 'PLAN_EXPIRED',
    })
    expect(registry.status(expired.plan.id)?.state).toBe('expired')
  })

  it('keeps plan IDs unique and prunes only after the retention window', () => {
    const { registry, advance } = registryWithClock()
    const prepared = registry.prepare(planInput())
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return

    expect(registry.prepare(planInput())).toEqual({
      ok: false,
      code: 'DUPLICATE_PLAN_ID',
    })
    advance(60_001)
    expect(registry.prune()).toBe(0)
    advance(5_000)
    expect(registry.prune()).toBe(1)
    expect(registry.get(prepared.plan.id)).toBeNull()
  })
})
