import type {
  CreateGatewayInput,
  DatasetProtocol,
  GatewayView,
  UpdateGatewayInput,
} from '@root/services/mimicai'

export const DEFAULT_GATEWAY_MODEL = 'mimicai-demo'
export const DEFAULT_GATEWAY_BASE_URL = 'https://gateway.example.com'

export interface GatewayDraft {
  readonly name: string
  readonly description: string
  readonly mimicaiBaseUrl: string
  readonly defaultModel: string
  readonly apiKey: string
  readonly clearApiKey: boolean
  readonly protocolIds: readonly string[]
  readonly gatewayUrls: Readonly<Record<string, string>>
  readonly acknowledged: boolean
}

export type FieldCheckStatus = 'idle' | 'testing' | 'passed' | 'warning' | 'failed'

export interface FieldCheck {
  readonly status: FieldCheckStatus
  readonly message: string
  readonly revision?: number
}

export type VerificationStatus = 'idle' | 'testing' | 'passed' | 'failed' | 'stale'
export type VerificationCheckStatus = 'pending' | 'active' | 'passed' | 'failed'

export interface VerificationCheck {
  readonly key: string
  readonly title: string
  readonly description: string
  readonly status: VerificationCheckStatus
  readonly detail?: string
}

export interface GatewayVerificationState {
  readonly status: VerificationStatus
  readonly checks: readonly VerificationCheck[]
}

export const EMPTY_GATEWAY_VERIFICATION: GatewayVerificationState = {
  status: 'idle',
  checks: [],
}

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function hasProtocolPath(value: string): boolean {
  if (!isHttpUrl(value)) return false
  const url = new URL(value)
  return url.pathname.includes('/v1/')
    || url.pathname.includes('/v1beta/')
    || url.pathname.endsWith('/v1')
    || url.pathname.endsWith('/v1beta')
}

export function endpointPathOf(protocol: DatasetProtocol, model: string): string {
  return protocol.endpointPathTemplate.replaceAll(
    '{model}',
    encodeURIComponent(model.trim() || DEFAULT_GATEWAY_MODEL),
  )
}

export function fullEndpointPreview(baseUrl: string, protocol: DatasetProtocol, model: string): string {
  return `${normalizeBaseUrl(baseUrl)}${endpointPathOf(protocol, model)}`
}

export function resolveDefaultMimicaiBaseUrl(configured: string | null): string {
  const normalized = normalizeBaseUrl(configured ?? '')
  if (normalized !== '') return normalized
  if (typeof window !== 'undefined' && window.location.origin !== '') {
    return normalizeBaseUrl(window.location.origin)
  }
  return ''
}

function preferredProtocol(protocols: readonly DatasetProtocol[]): DatasetProtocol | undefined {
  return protocols.find((protocol) => protocol.id === 'openai-chat-completions')
    ?? protocols[0]
}

export function createNewGatewayDraft(protocols: readonly DatasetProtocol[], mimicaiBaseUrl: string): GatewayDraft {
  const selected = preferredProtocol(protocols)
  return {
    name: '',
    description: '',
    mimicaiBaseUrl,
    defaultModel: DEFAULT_GATEWAY_MODEL,
    apiKey: '',
    clearApiKey: false,
    protocolIds: selected === undefined ? [] : [selected.id],
    gatewayUrls: Object.fromEntries(
      protocols.map((protocol) => [protocol.id, DEFAULT_GATEWAY_BASE_URL]),
    ),
    acknowledged: false,
  }
}

export function createGatewayDraft(gateway: GatewayView, protocols: readonly DatasetProtocol[], mimicaiBaseUrl: string): GatewayDraft {
  const endpointUrls = new Map(
    gateway.endpoints.map((endpoint) => [endpoint.protocol, endpoint.baseUrl]),
  )
  return {
    name: gateway.name,
    description: gateway.description ?? '',
    mimicaiBaseUrl: gateway.mimicaiBaseUrl ?? mimicaiBaseUrl,
    defaultModel: gateway.defaultModel ?? DEFAULT_GATEWAY_MODEL,
    apiKey: '',
    clearApiKey: false,
    protocolIds: gateway.endpoints.map((endpoint) => endpoint.protocol),
    gatewayUrls: Object.fromEntries(
      protocols.map((protocol) => [
        protocol.id,
        endpointUrls.get(protocol.id) ?? DEFAULT_GATEWAY_BASE_URL,
      ]),
    ),
    acknowledged: true,
  }
}

export interface GatewaySubmitPayload {
  readonly create: CreateGatewayInput
  readonly update: UpdateGatewayInput
}

export function buildGatewaySubmitPayload(draft: GatewayDraft, gateway: GatewayView | null, protocols: readonly DatasetProtocol[]): GatewaySubmitPayload {
  const selectedProtocols = protocols.filter((protocol) => draft.protocolIds.includes(protocol.id))
  const endpoints = selectedProtocols.map((protocol) => ({
    protocol: protocol.id,
    baseUrl: normalizeBaseUrl(draft.gatewayUrls[protocol.id] ?? ''),
  }))
  const apiKey = draft.apiKey.trim()
  const create: CreateGatewayInput = {
    name: draft.name.trim(),
    ...(draft.description.trim() === '' ? {} : { description: draft.description.trim() }),
    ...(apiKey === '' ? {} : { apiKey }),
    mimicaiBaseUrl: normalizeBaseUrl(draft.mimicaiBaseUrl),
    defaultModel: draft.defaultModel.trim(),
    endpoints,
  }
  const update: UpdateGatewayInput = {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    mimicaiBaseUrl: normalizeBaseUrl(draft.mimicaiBaseUrl),
    defaultModel: draft.defaultModel.trim(),
    endpoints,
    ...(draft.clearApiKey
      ? { apiKey: null }
      : apiKey === '' || gateway === null
        ? {}
        : { apiKey }),
  }
  return { create, update }
}
