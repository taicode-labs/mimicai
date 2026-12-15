import { createSystemMonotonicClock } from '@modules/measurement'

import { createSimulationPlan, verifySimulationPlan } from './plan'
import type {
  PrepareSimulationPlanInput,
  SimulationPlan,
  SimulationPlanClaimResult,
  SimulationPlanPrepareResult,
  SimulationPlanRegistryOptions,
  SimulationPlanState,
  SimulationPlanStatus,
  SimulationRequestBinding,
} from './types'

const DEFAULT_TTL_MS = 30_000
const DEFAULT_RETENTION_MS = 300_000

interface RegistryEntry<TPayload> {
  readonly plan: SimulationPlan<TPayload>
  state: SimulationPlanState
  claimedAtMs: number | null
  completedAtMs: number | null
  failureCode: string | null
}

export interface SimulationPlanRegistry {
  prepare<TPayload>(
    input: PrepareSimulationPlanInput<TPayload>,
  ): SimulationPlanPrepareResult<TPayload>
  get<TPayload = unknown>(id: string): SimulationPlan<TPayload> | null
  status(id: string): SimulationPlanStatus | null
  claim<TPayload = unknown>(
    id: string,
    binding: SimulationRequestBinding,
  ): SimulationPlanClaimResult<TPayload>
  complete(input: {
    readonly id: string
    readonly ok: boolean
    readonly completedAtMs?: number
    readonly failureCode?: string
  }): boolean
  invalidate(id: string, reason: string): boolean
  prune(nowMs?: number): number
}

function bindingMatches(
  expected: SimulationRequestBinding,
  actual: SimulationRequestBinding,
): boolean {
  return expected.protocol === actual.protocol
    && expected.method === actual.method
    && expected.path === actual.path
    && expected.streaming === actual.streaming
    && expected.requestDigest === actual.requestDigest
}

export function createSimulationPlanRegistry(
  options: SimulationPlanRegistryOptions = {},
): SimulationPlanRegistry {
  const systemClock = createSystemMonotonicClock()
  const nowMs = options.nowMs ?? (() => systemClock.now().epochMs)
  const defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS
  const retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS
  if (!Number.isFinite(defaultTtlMs) || defaultTtlMs <= 0) {
    throw new RangeError('默认计划有效期必须是正数毫秒')
  }
  if (!Number.isFinite(retentionMs) || retentionMs < 0) {
    throw new RangeError('计划保留时长不能为负数')
  }

  const entries = new Map<string, RegistryEntry<unknown>>()

  function prune(currentMs = nowMs()): number {
    let removed = 0
    for (const [id, entry] of entries) {
      if (currentMs > entry.plan.expiresAtMs + retentionMs) {
        entries.delete(id)
        removed += 1
      }
    }
    return removed
  }

  return {
    prepare<TPayload>(input: PrepareSimulationPlanInput<TPayload>) {
      prune()
      if (entries.has(input.id)) {
        return { ok: false, code: 'DUPLICATE_PLAN_ID' }
      }
      const createdAtMs = nowMs()
      const ttlMs = input.ttlMs ?? defaultTtlMs
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
        throw new RangeError('计划有效期必须是正数毫秒')
      }
      const plan = createSimulationPlan({
        ...input,
        createdAtMs,
        expiresAtMs: createdAtMs + ttlMs,
      })
      entries.set(input.id, {
        plan,
        state: 'prepared',
        claimedAtMs: null,
        completedAtMs: null,
        failureCode: null,
      })
      return { ok: true, plan }
    },

    get<TPayload = unknown>(id: string): SimulationPlan<TPayload> | null {
      prune()
      return (entries.get(id)?.plan ?? null) as SimulationPlan<TPayload> | null
    },

    status(id: string): SimulationPlanStatus | null {
      prune()
      const entry = entries.get(id)
      if (entry === undefined) return null
      return {
        state: entry.state,
        claimedAtMs: entry.claimedAtMs,
        completedAtMs: entry.completedAtMs,
        failureCode: entry.failureCode,
      }
    },

    claim<TPayload = unknown>(
      id: string,
      binding: SimulationRequestBinding,
    ): SimulationPlanClaimResult<TPayload> {
      const entry = entries.get(id)
      if (entry === undefined) return { ok: false, code: 'PLAN_NOT_FOUND' }
      if (!verifySimulationPlan(entry.plan)) {
        entry.state = 'invalidated'
        entry.failureCode = 'PLAN_INTEGRITY_INVALID'
        return { ok: false, code: 'PLAN_INTEGRITY_INVALID' }
      }
      if (entry.state === 'invalidated') {
        return { ok: false, code: 'PLAN_INVALIDATED' }
      }
      const currentMs = nowMs()
      if (currentMs > entry.plan.expiresAtMs) {
        entry.state = 'expired'
        return { ok: false, code: 'PLAN_EXPIRED' }
      }
      if (!bindingMatches(entry.plan.binding, binding)) {
        return { ok: false, code: 'PLAN_BINDING_MISMATCH' }
      }
      if (entry.state !== 'prepared') {
        return { ok: false, code: 'PLAN_ALREADY_USED' }
      }
      entry.state = 'claimed'
      entry.claimedAtMs = currentMs
      return {
        ok: true,
        plan: entry.plan as SimulationPlan<TPayload>,
        claimedAtMs: currentMs,
      }
    },

    complete(input): boolean {
      const entry = entries.get(input.id)
      if (entry === undefined || entry.state !== 'claimed') return false
      entry.state = input.ok ? 'executed' : 'failed'
      entry.completedAtMs = input.completedAtMs ?? nowMs()
      entry.failureCode = input.ok ? null : input.failureCode ?? 'PLAN_EXECUTION_FAILED'
      return true
    },

    invalidate(id: string, reason: string): boolean {
      const entry = entries.get(id)
      if (entry === undefined) return false
      if (entry.state !== 'prepared' && entry.state !== 'claimed') return false
      entry.state = 'invalidated'
      entry.failureCode = reason
      return true
    },

    prune,
  }
}
