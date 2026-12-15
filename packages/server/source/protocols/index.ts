import { anthropicMessagesAdapter } from './definitions/anthropic-messages'
import { googleGeminiAdapter } from './definitions/google-gemini'
import { openaiChatAdapter } from './definitions/openai-chat'
import { openaiResponsesAdapter } from './definitions/openai-responses'
import {
  BASELINE_HEADER,
  isBaselineProbe,
  isSyntheticRequest,
  jsonResponse,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_PROFILE_HEADER,
  MIMICAI_SYNTHETIC_HEADER,
  normalizePathname,
  requestIsStreaming,
  sseResponse,
} from './shared'
import type {
  BaselineInput,
  BaselineRequest,
  BaselineRequestInput,
  BaselineResponse,
  ProtocolAdapter,
  ProtocolDescriptor,
  ProtocolHeaderInput,
  ProtocolView,
  SyntheticResponse,
  SyntheticResponseInput,
  TaskRequest,
  TaskRequestInput,
} from './types'
import { ProtocolDescriptorSchema } from './types'

export {
  BASELINE_HEADER,
  type BaselineInput,
  type BaselineRequest,
  type BaselineRequestInput,
  type BaselineResponse,
  isBaselineProbe,
  isSyntheticRequest,
  MIMICAI_GENERATION_SPEED_HEADER,
  MIMICAI_LATENCY_HEADER,
  MIMICAI_PROFILE_HEADER,
  MIMICAI_SYNTHETIC_HEADER,
  type ProtocolAdapter,
  type ProtocolDescriptor,
  type ProtocolHeaderInput,
  type ProtocolView,
  type SyntheticResponse,
  type SyntheticResponseInput,
  type TaskRequest,
  type TaskRequestInput,
}
export { ProtocolDescriptorSchema, ProtocolIdSchema } from './types'

/**
 * 新增协议时，在 definitions/ 中导出一个 ProtocolAdapter 并登记到这里即可。
 * 数据面、任务执行和基础探测会统一从这份注册表读取能力。
 */
const BUILTIN_ADAPTERS: readonly ProtocolAdapter[] = [
  openaiChatAdapter,
  openaiResponsesAdapter,
  anthropicMessagesAdapter,
  googleGeminiAdapter,
]

export const DEFAULT_PROTOCOL_ID = openaiChatAdapter.descriptor.id

function descriptorOf(adapter: ProtocolAdapter): ProtocolView {
  return ProtocolDescriptorSchema.parse(adapter.descriptor)
}

export function listBuiltinProtocols(): ProtocolView[] {
  return BUILTIN_ADAPTERS.map((adapter) => descriptorOf(adapter))
}

export function getProtocolAdapter(id: string): ProtocolAdapter | null {
  return BUILTIN_ADAPTERS.find((adapter) => adapter.descriptor.id === id) ?? null
}

export function getBuiltinProtocol(id: string): ProtocolView | null {
  const adapter = getProtocolAdapter(id)
  return adapter === null ? null : descriptorOf(adapter)
}

export function inferProtocolFromPath(path: string): ProtocolView | null {
  const adapter = inferProtocolAdapterFromPath(path)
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

export function inferProtocolFromPaths(paths: readonly string[]): ProtocolView | null {
  for (const path of paths) {
    const protocol = inferProtocolFromPath(path)
    if (protocol !== null) return protocol
  }
  return null
}

export function normalizeProtocolPath(path: string, protocolId: string | null, streaming: boolean): string {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  return adapter === null ? path : adapter.normalizePath(path, streaming)
}

function fallbackBaselineRequest(input: BaselineRequestInput): BaselineRequest {
  return {
    path: input.path,
    body: {
      model: input.model,
      stream: input.streaming,
      messages: [{ role: 'user', content: 'ping' }],
    },
  }
}

export function buildBaselineRequest(
  protocolId: string | null,
  input: BaselineRequestInput,
): BaselineRequest {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  return adapter === null ? fallbackBaselineRequest(input) : adapter.buildBaselineRequest(input)
}

export function buildBaselineResponse(
  protocolId: string | null,
  input: BaselineInput,
): BaselineResponse {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  if (adapter !== null) return adapter.buildBaselineResponse(input)
  if (requestIsStreaming(input)) {
    return sseResponse([{ data: JSON.stringify({ ok: true }) }, { data: '[DONE]' }])
  }
  return jsonResponse({ ok: true })
}

export function buildSyntheticResponse(
  protocolId: string | null,
  input: SyntheticResponseInput,
): SyntheticResponse | null {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  return adapter === null ? null : adapter.buildSyntheticResponse(input)
}

export function buildTaskRequest(
  protocolId: string | null,
  input: TaskRequestInput,
): TaskRequest {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  if (adapter !== null) return adapter.buildTaskRequest(input)
  if (input.sourceBody !== null) {
    return {
      path: input.path,
      body: {
        ...input.sourceBody,
        ...input.protocolConfig,
        model: input.model,
        stream: input.streaming,
      },
    }
  }
  return fallbackBaselineRequest(input)
}

export function buildProtocolHeaders(
  protocolId: string | null,
  input: ProtocolHeaderInput,
): Record<string, string> {
  const adapter = protocolId === null ? null : getProtocolAdapter(protocolId)
  return adapter === null ? {} : adapter.buildRequestHeaders(input)
}
