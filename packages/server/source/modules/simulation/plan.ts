import { createHash } from 'node:crypto'

import { canonicalJson } from '@helpers/canonical-json'

import type {
  CreateSimulationPlanInput,
  SimulationPlan,
  SimulationPlanTiming,
  SimulationRequestBinding,
} from './types'

const SHA256_HEX = /^[a-f0-9]{64}$/

function assertNonEmptyString(value: string, label: string): void {
  if (value.trim() === '' || value.length > 500) {
    throw new RangeError(`${label}不能为空且长度不能超过 500`)
  }
}

function assertSha256(value: string, label: string): void {
  if (!SHA256_HEX.test(value)) {
    throw new RangeError(`${label}必须是 64 位小写 SHA-256 十六进制摘要`)
  }
}

function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}必须是有限数字`)
  }
}

function validateBinding(binding: SimulationRequestBinding): void {
  assertNonEmptyString(binding.protocol, '协议')
  assertNonEmptyString(binding.method, '请求方法')
  assertNonEmptyString(binding.path, '请求路径')
  assertSha256(binding.requestDigest, '请求摘要')
}

function validateTiming(timing: SimulationPlanTiming): void {
  assertFiniteNumber(timing.latencyMilliseconds, '模拟延迟')
  assertFiniteNumber(timing.generationSpeed, '模拟生成速度')
  assertFiniteNumber(timing.generationDurationMilliseconds, '模拟生成时长')
  assertFiniteNumber(timing.totalDurationMilliseconds, '模拟总时长')
  assertFiniteNumber(timing.outputUnits, '输出单位')
  if (
    timing.latencyMilliseconds < 0
    || timing.generationSpeed <= 0
    || timing.generationDurationMilliseconds < 0
    || timing.totalDurationMilliseconds < 0
    || timing.outputUnits < 0
  ) {
    throw new RangeError('模拟计划时间与输出单位必须是非负数，生成速度必须大于零')
  }
  if (timing.inputUnits !== null) {
    assertFiniteNumber(timing.inputUnits, '输入单位')
    if (timing.inputUnits < 0) {
      throw new RangeError('模拟计划输入单位不能为负数')
    }
  }
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) {
    deepFreeze(child, seen)
  }
  return Object.freeze(value)
}

function planIntegrityContent(
  input: Omit<SimulationPlan, 'integrity'>,
): Omit<SimulationPlan, 'integrity'> {
  return input
}

function computeIntegrity(
  input: Omit<SimulationPlan, 'integrity'>,
): string {
  return createHash('sha256')
    .update(canonicalJson(planIntegrityContent(input)))
    .digest('hex')
}

export function createSimulationPlan<TPayload>(
  input: CreateSimulationPlanInput<TPayload>,
): SimulationPlan<TPayload> {
  assertNonEmptyString(input.id, '计划 ID')
  const taskId = input.taskId?.trim() ?? ''
  if (taskId.length > 500) {
    throw new RangeError('任务 ID 长度不能超过 500')
  }
  assertSha256(input.specificationDigest, '运行规格摘要')
  validateBinding(input.binding)
  validateTiming(input.timing)
  assertNonEmptyString(input.seed, '随机种子')
  assertFiniteNumber(input.createdTimeMilliseconds, '计划创建时间')
  assertFiniteNumber(input.expiresTimeMilliseconds, '计划过期时间')
  if (input.expiresTimeMilliseconds <= input.createdTimeMilliseconds) {
    throw new RangeError('计划过期时间必须晚于创建时间')
  }

  // canonicalJson 同时验证 payload 能安全穿过内部接口与持久化 JSON。
  canonicalJson(input.payload)
  const immutablePayload = deepFreeze(structuredClone(input.payload))
  const content = {
    schemaVersion: 1 as const,
    id: input.id,
    taskId: taskId === '' ? null : taskId,
    specificationDigest: input.specificationDigest,
    binding: deepFreeze(structuredClone(input.binding)),
    timing: deepFreeze(structuredClone(input.timing)),
    payload: immutablePayload,
    seed: input.seed,
    createdTimeMilliseconds: input.createdTimeMilliseconds,
    expiresTimeMilliseconds: input.expiresTimeMilliseconds,
  }
  const integrity = computeIntegrity(content)
  return deepFreeze({ ...content, integrity })
}

export function verifySimulationPlan<TPayload>(
  plan: SimulationPlan<TPayload>,
): boolean {
  try {
    const {
      integrity,
      ...content
    } = plan
    return computeIntegrity(content) === integrity
  } catch {
    return false
  }
}
