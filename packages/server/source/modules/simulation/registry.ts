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

const DEFAULT_TIME_TO_LIVE_MILLISECONDS = 30_000
const DEFAULT_RETENTION_MILLISECONDS = 300_000

interface RegistryEntry<TPayload> {
  readonly plan: SimulationPlan<TPayload>
  state: SimulationPlanState
  claimedTimeMilliseconds: number | null
  completedTimeMilliseconds: number | null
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
    taskId?: string | null,
  ): SimulationPlanClaimResult<TPayload>
  complete(input: {
    readonly id: string
    readonly succeeded: boolean
    readonly completedTimeMilliseconds?: number
    readonly failureCode?: string
  }): boolean
  invalidate(id: string, reason: string): boolean
  prune(nowMilliseconds?: number): number
}

function bindingMatches(expected: SimulationRequestBinding, actual: SimulationRequestBinding): boolean {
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
  const nowMilliseconds = options.nowMilliseconds
    ?? (() => systemClock.now().epochMilliseconds)
  const defaultTimeToLiveMilliseconds = options.defaultTimeToLiveMilliseconds
    ?? DEFAULT_TIME_TO_LIVE_MILLISECONDS
  const retentionMilliseconds = options.retentionMilliseconds
    ?? DEFAULT_RETENTION_MILLISECONDS
  if (!Number.isFinite(defaultTimeToLiveMilliseconds) || defaultTimeToLiveMilliseconds <= 0) {
    throw new RangeError('默认计划有效期必须是正数毫秒')
  }
  if (!Number.isFinite(retentionMilliseconds) || retentionMilliseconds < 0) {
    throw new RangeError('计划保留时长不能为负数')
  }

  const entries = new Map<string, RegistryEntry<unknown>>()

  function prune(currentMilliseconds = nowMilliseconds()): number {
    let removed = 0
    for (const [id, entry] of entries) {
      if (
        currentMilliseconds
        > entry.plan.expiresTimeMilliseconds + retentionMilliseconds
      ) {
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
        return { succeeded: false, code: 'DUPLICATE_PLAN_ID' }
      }
      const createdTimeMilliseconds = nowMilliseconds()
      const timeToLiveMilliseconds = input.timeToLiveMilliseconds
        ?? defaultTimeToLiveMilliseconds
      if (!Number.isFinite(timeToLiveMilliseconds) || timeToLiveMilliseconds <= 0) {
        throw new RangeError('计划有效期必须是正数毫秒')
      }
      const plan = createSimulationPlan({
        ...input,
        createdTimeMilliseconds,
        expiresTimeMilliseconds: createdTimeMilliseconds + timeToLiveMilliseconds,
      })
      entries.set(input.id, {
        plan,
        state: 'prepared',
        claimedTimeMilliseconds: null,
        completedTimeMilliseconds: null,
        failureCode: null,
      })
      return { succeeded: true, plan }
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
        claimedTimeMilliseconds: entry.claimedTimeMilliseconds,
        completedTimeMilliseconds: entry.completedTimeMilliseconds,
        failureCode: entry.failureCode,
      }
    },

    claim<TPayload = unknown>(id: string, binding: SimulationRequestBinding, taskId?: string | null): SimulationPlanClaimResult<TPayload> {
      const entry = entries.get(id)
      if (entry === undefined) return { succeeded: false, code: 'PLAN_NOT_FOUND' }
      if (!verifySimulationPlan(entry.plan)) {
        entry.state = 'invalidated'
        entry.failureCode = 'PLAN_INTEGRITY_INVALID'
        return { succeeded: false, code: 'PLAN_INTEGRITY_INVALID' }
      }
      if (entry.state === 'invalidated') {
        return { succeeded: false, code: 'PLAN_INVALIDATED' }
      }
      const currentMilliseconds = nowMilliseconds()
      if (currentMilliseconds > entry.plan.expiresTimeMilliseconds) {
        entry.state = 'expired'
        return { succeeded: false, code: 'PLAN_EXPIRED' }
      }
      if (entry.plan.taskId !== (taskId?.trim() || null)) {
        return { succeeded: false, code: 'PLAN_TASK_MISMATCH' }
      }
      if (!bindingMatches(entry.plan.binding, binding)) {
        return { succeeded: false, code: 'PLAN_BINDING_MISMATCH' }
      }
      if (entry.state !== 'prepared') {
        return { succeeded: false, code: 'PLAN_ALREADY_USED' }
      }
      entry.state = 'claimed'
      entry.claimedTimeMilliseconds = currentMilliseconds
      return {
        succeeded: true,
        plan: entry.plan as SimulationPlan<TPayload>,
        claimedTimeMilliseconds: currentMilliseconds,
      }
    },

    complete(input): boolean {
      const entry = entries.get(input.id)
      if (entry === undefined || entry.state !== 'claimed') return false
      entry.state = input.succeeded ? 'executed' : 'failed'
      entry.completedTimeMilliseconds = input.completedTimeMilliseconds
        ?? nowMilliseconds()
      entry.failureCode = input.succeeded
        ? null
        : input.failureCode ?? 'PLAN_EXECUTION_FAILED'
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
