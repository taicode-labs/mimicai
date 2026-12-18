import { UserError } from '@errors'

import { anthropicMessagesAdapter } from './definitions/anthropic-messages'
import { googleGeminiAdapter } from './definitions/google-gemini'
import { openaiChatCompletionsAdapter } from './definitions/openai-chat-completions'
import { openaiResponsesAdapter } from './definitions/openai-responses'
import { normalizePathname } from './shared'
import type {
  EmptyTaskInput,
  EmptyTaskRequest,
  EmptyTaskRequestInput,
  EmptyTaskResponse,
  ProtocolAdapter,
  ProtocolHeaderInput,
  ProtocolPathInput,
  ProtocolPlanCorrelatedRequest,
  ProtocolPlanCorrelationInput,
  ProtocolRequestInput,
  ProtocolResponseInput,
  ProtocolView,
  SyntheticResponse,
  SyntheticResponseInput,
  TaskRequest,
  TaskRequestInput,
} from './types'
import { ProtocolDescriptorSchema } from './types'

export {
  EMPTY_TASK_HEADER,
  isEmptyTaskProbe,
  isSyntheticRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_GENERATION_SPEED_JITTER_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_LATENCY_JITTER_HEADER,
  MIMICAI_PLAN_HEADER,
  MIMICAI_SYNTHETIC_HEADER,
  MIMICAI_TIMING_PRESET_HEADER,
  SYNTHETIC_OUTPUT_TEXT,
} from './shared'
export type {
  EmptyTaskInput,
  EmptyTaskRequest,
  EmptyTaskRequestInput,
  EmptyTaskResponse,
  ProtocolAdapter,
  ProtocolDescriptor,
  ProtocolHeaderInput,
  ProtocolPathInput,
  ProtocolPlanCorrelatedRequest,
  ProtocolPlanCorrelation,
  ProtocolPlanCorrelationInput,
  ProtocolRequestInput,
  ProtocolResponseInput,
  ProtocolSseResponseInput,
  ProtocolView,
  SyntheticResponse,
  SyntheticResponseInput,
  TaskRequest,
  TaskRequestInput,
} from './types'
export {
  GENERIC_PROTOCOL_ICON_KEY,
  ProtocolDescriptorSchema,
  ProtocolIdSchema,
} from './types'

/**
 * 新增协议时，在 definitions/ 中实现一个 ProtocolAdapter 并登记到这里。
 * 除此之外不需要新增配置表、协议参数列或跨模块供应商分支。
 */
const BUILTIN_ADAPTERS: readonly ProtocolAdapter[] = [
  openaiChatCompletionsAdapter,
  openaiResponsesAdapter,
  anthropicMessagesAdapter,
  googleGeminiAdapter,
]

function descriptorOf(adapter: ProtocolAdapter): ProtocolView {
  return ProtocolDescriptorSchema.parse(adapter.descriptor)
}

export function listBuiltinProtocols(): ProtocolView[] {
  return BUILTIN_ADAPTERS.map((adapter) => descriptorOf(adapter))
}

export function getProtocolAdapter(id: string): ProtocolAdapter | null {
  return BUILTIN_ADAPTERS.find((adapter) => adapter.descriptor.id === id) ?? null
}

export function requireProtocolAdapter(id: string): ProtocolAdapter {
  const adapter = getProtocolAdapter(id)
  if (adapter === null) {
    throw new UserError(
      'UNSUPPORTED_PROTOCOL',
      { protocol: id },
      `协议「${id}」尚未在代码中注册 ProtocolAdapter`,
    )
  }
  return adapter
}

export function getBuiltinProtocol(id: string): ProtocolView | null {
  const adapter = getProtocolAdapter(id)
  return adapter === null ? null : descriptorOf(adapter)
}

export function inferProtocolAdapterFromPath(path: string): ProtocolAdapter | null {
  const normalized = normalizePathname(path)
  for (const adapter of BUILTIN_ADAPTERS) {
    for (const candidate of adapter.descriptor.requestPaths) {
      const expected = normalizePathname(candidate)
      if (normalized === expected || normalized.startsWith(`${expected}/`)) return adapter
    }
  }
  return null
}

export function inferProtocolFromPath(path: string): ProtocolView | null {
  const adapter = inferProtocolAdapterFromPath(path)
  return adapter === null ? null : descriptorOf(adapter)
}

export function inferProtocolFromPaths(paths: readonly string[]): ProtocolView | null {
  for (const path of paths) {
    const protocol = inferProtocolFromPath(path)
    if (protocol !== null) return protocol
  }
  return null
}

export function resolveProtocolPath(protocolId: string, input: ProtocolPathInput): string {
  return requireProtocolAdapter(protocolId).resolvePath(input)
}

export function inspectProtocolRequest(protocolId: string, input: ProtocolRequestInput) {
  return requireProtocolAdapter(protocolId).inspectRequest(input)
}

export function parseProtocolResponse(protocolId: string, input: ProtocolResponseInput) {
  return requireProtocolAdapter(protocolId).parseResponse(input)
}

export function buildEmptyTaskRequest(protocolId: string, input: EmptyTaskRequestInput): EmptyTaskRequest {
  return requireProtocolAdapter(protocolId).buildEmptyTaskRequest(input)
}

export function buildEmptyTaskResponse(protocolId: string, input: EmptyTaskInput): EmptyTaskResponse {
  return requireProtocolAdapter(protocolId).buildEmptyTaskResponse(input)
}

export function buildSyntheticResponse(protocolId: string, input: SyntheticResponseInput): SyntheticResponse {
  return requireProtocolAdapter(protocolId).buildSyntheticResponse(input)
}

export function buildTaskRequest(protocolId: string, input: TaskRequestInput): TaskRequest {
  return requireProtocolAdapter(protocolId).buildTaskRequest(input)
}

export function buildProtocolHeaders(protocolId: string, input: ProtocolHeaderInput): Record<string, string> {
  return requireProtocolAdapter(protocolId).buildRequestHeaders(input)
}

export function correlateProtocolPlanRequest(protocolId: string, input: ProtocolPlanCorrelationInput, planId: string): ProtocolPlanCorrelatedRequest {
  const normalizedPlanId = planId.trim()
  if (normalizedPlanId === '') {
    throw new RangeError('模拟计划 ID 不能为空')
  }
  return requireProtocolAdapter(protocolId).planCorrelation.apply(input, normalizedPlanId)
}

export function extractProtocolPlanId(protocolId: string, input: ProtocolRequestInput): string | null {
  const planId = requireProtocolAdapter(protocolId).planCorrelation.extract(input)
  if (planId === null) return null
  const normalized = planId.trim()
  return normalized === '' ? null : normalized
}
