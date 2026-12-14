import { anthropicMessagesAdapter } from './definitions/anthropic-messages'
import { googleGeminiAdapter } from './definitions/google-gemini'
import { openaiChatAdapter } from './definitions/openai-chat'
import { openaiResponsesAdapter } from './definitions/openai-responses'
import {
  BASELINE_HEADER,
  isBaselineProbe,
  jsonResponse,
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
  type ProtocolAdapter,
  type ProtocolDescriptor,
  type ProtocolHeaderInput,
  type ProtocolView,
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

export function resolveProtocol(
  id: string,
  fallback?: {
    readonly title?: string | null
    readonly description?: string | null
    readonly requestPaths?: readonly string[]
  },
): ProtocolView {
  const builtin = getBuiltinProtocol(id)
  if (builtin !== null) {
    return {
      ...builtin,
      title: fallback?.title?.trim() || builtin.title,
      description: fallback?.description?.trim() || builtin.description,
      requestPaths: fallback?.requestPaths !== undefined && fallback.requestPaths.length > 0
        ? [...fallback.requestPaths]
        : builtin.requestPaths,
    }
  }
  return ProtocolDescriptorSchema.parse({
    id,
    title: fallback?.title?.trim() || id,
    description: fallback?.description?.trim() || '',
    requestPaths: fallback?.requestPaths ?? [],
  })
}

/**
 * 合并内置协议与仓库声明的协议。协议元数据可按需覆盖展示信息，
 * 新协议不需要修改数据集或控制台业务代码。
 */
export function mergeProtocols(
  declarations: readonly Partial<ProtocolView>[] = [],
): ProtocolView[] {
  const byId = new Map<string, ProtocolView>()
  for (const protocol of listBuiltinProtocols()) byId.set(protocol.id, protocol)
  for (const declaration of declarations) {
    if (declaration.id === undefined) continue
    byId.set(declaration.id, resolveProtocol(declaration.id, declaration))
  }
  return [...byId.values()]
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

export function inferProtocolFromFile(file: string): ProtocolView | null {
  const normalized = file.toLowerCase()
  if (normalized.includes('anthropic') || normalized.includes('messages')) return getBuiltinProtocol('anthropic-messages')
  if (normalized.includes('responses')) return getBuiltinProtocol('openai-responses')
  if (normalized.includes('gemini')) return getBuiltinProtocol('google-gemini')
  if (normalized.includes('openai') || normalized.includes('chat')) return getBuiltinProtocol('openai-chat')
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
