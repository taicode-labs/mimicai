import { createHash } from 'node:crypto'

import { canonicalJson } from '@shared/canonical-json'

import type {
  CreateSimulationPlanInput,
  SimulationPlan,
  SimulationPlanTiming,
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

function assertTimestamp(value: string, label: string): number {
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds)) {
    throw new RangeError(`${label}必须是有效的 ISO 时间`)
  }
  return milliseconds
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
  assertNonEmptyString(input.requestProtocol, '请求协议')
  if (input.requestDatasetEntryId !== undefined && input.requestDatasetEntryId !== null) {
    assertNonEmptyString(input.requestDatasetEntryId, '请求数据条目 ID')
  }
  if (input.responseSource === 'sample') {
    assertNonEmptyString(input.expectedResponseProtocol ?? '', '响应样本协议')
    assertNonEmptyString(input.responseSampleId ?? '', '响应样本 ID')
  } else if (
    (input.expectedResponseProtocol ?? null) !== null
    || (input.responseSampleId ?? null) !== null
  ) {
    throw new RangeError('自动生成或空任务响应不能绑定响应样本')
  }
  if (input.timingPresetId !== undefined && input.timingPresetId !== null) {
    assertNonEmptyString(input.timingPresetId, '时延预设 ID')
  }
  assertSha256(input.specificationDigest, '运行规格摘要')
  validateTiming(input.timing)
  assertNonEmptyString(input.seed, '随机种子')
  const createdEpochMilliseconds = assertTimestamp(input.createdTime, '计划创建时间')
  const expireEpochMilliseconds = assertTimestamp(input.expireTime, '计划过期时间')
  if (expireEpochMilliseconds <= createdEpochMilliseconds) {
    throw new RangeError('计划过期时间必须晚于创建时间')
  }

  // canonicalJson 同时验证 payload 能安全穿过内部接口与持久化 JSON。
  canonicalJson(input.payload)
  const immutablePayload = deepFreeze(structuredClone(input.payload))
  const content = {
    id: input.id,
    taskId: taskId === '' ? null : taskId,
    requestProtocol: input.requestProtocol,
    responseSource: input.responseSource,
    expectedResponseProtocol: input.expectedResponseProtocol ?? null,
    requestDatasetEntryId: input.requestDatasetEntryId ?? null,
    responseSampleId: input.responseSampleId ?? null,
    timingPresetId: input.timingPresetId ?? null,
    specificationDigest: input.specificationDigest,
    timing: deepFreeze(structuredClone(input.timing)),
    payload: immutablePayload,
    seed: input.seed,
    createdTime: input.createdTime,
    expireTime: input.expireTime,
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
