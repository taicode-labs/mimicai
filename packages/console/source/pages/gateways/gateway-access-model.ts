import type {
  CreateGatewayInput,
  DatasetProtocol,
  GatewayView,
  UpdateGatewayInput,
} from '@root/services/mimicai'

export const DEFAULT_GATEWAY_MODEL = 'mimicai-demo'

export type GatewaySetupTemplateId = 'compose' | 'host' | 'remote'
export type GatewaySetupTemplateIcon = 'boxes' | 'laptop' | 'globe'

export interface GatewaySetupTemplate {
  readonly id: GatewaySetupTemplateId
  readonly title: string
  readonly description: string
  readonly icon: GatewaySetupTemplateIcon
  readonly recommended: boolean
  readonly mimicaiBaseUrl: string
  readonly gatewayBaseUrl: string
}

export const GATEWAY_SETUP_TEMPLATES: readonly GatewaySetupTemplate[] = [
  {
    id: 'compose',
    title: '同一 Compose 网络',
    description: '目标网关和 MimicAI 在同一个 Compose 项目里，直接用服务名互访。',
    icon: 'boxes',
    recommended: true,
    mimicaiBaseUrl: 'http://mimicai:8080',
    gatewayBaseUrl: 'http://gateway:8080',
  },
  {
    id: 'host',
    title: '本机 / 其他容器',
    description: '目标网关运行在宿主机或其他容器网络，通过宿主机地址访问 MimicAI。',
    icon: 'laptop',
    recommended: false,
    mimicaiBaseUrl: 'http://host.docker.internal:8451',
    gatewayBaseUrl: 'http://127.0.0.1:8080',
  },
  {
    id: 'remote',
    title: '远程或独立部署',
    description: '两端跨网络部署，分别填写对方实际可访问到的地址。',
    icon: 'globe',
    recommended: false,
    mimicaiBaseUrl: 'https://mimicai.example.com',
    gatewayBaseUrl: 'https://gateway.example.com',
  },
] as const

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
  readonly templateId: GatewaySetupTemplateId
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

export function gatewayTemplateById(id: GatewaySetupTemplateId): GatewaySetupTemplate {
  return GATEWAY_SETUP_TEMPLATES.find((template) => template.id === id)
    ?? GATEWAY_SETUP_TEMPLATES[0]!
}

export function inferGatewayTemplateId(mimicaiBaseUrl: string | null): GatewaySetupTemplateId {
  const normalized = normalizeBaseUrl(mimicaiBaseUrl ?? '')
  const matched = GATEWAY_SETUP_TEMPLATES.find((template) => (
    normalizeBaseUrl(template.mimicaiBaseUrl) === normalized
  ))
  if (matched !== undefined) return matched.id
  if (isHttpUrl(normalized)) {
    const host = new URL(normalized).hostname.toLocaleLowerCase()
    if (
      host === '127.0.0.1'
      || host === 'localhost'
      || host === '::1'
      || host === '[::1]'
      || host === 'host.docker.internal'
    ) {
      return 'host'
    }
  }
  return 'remote'
}

function preferredProtocol(protocols: readonly DatasetProtocol[]): DatasetProtocol | undefined {
  return protocols.find((protocol) => protocol.id === 'openai-chat-completions')
    ?? protocols[0]
}

export function createNewGatewayDraft(protocols: readonly DatasetProtocol[]): GatewayDraft {
  const template = gatewayTemplateById('compose')
  const selected = preferredProtocol(protocols)
  return {
    name: '',
    description: '',
    mimicaiBaseUrl: template.mimicaiBaseUrl,
    defaultModel: DEFAULT_GATEWAY_MODEL,
    apiKey: '',
    clearApiKey: false,
    protocolIds: selected === undefined ? [] : [selected.id],
    gatewayUrls: Object.fromEntries(
      protocols.map((protocol) => [protocol.id, template.gatewayBaseUrl]),
    ),
    acknowledged: false,
    templateId: template.id,
  }
}

export function createGatewayDraft(gateway: GatewayView, protocols: readonly DatasetProtocol[]): GatewayDraft {
  const templateId = inferGatewayTemplateId(gateway.mimicaiBaseUrl)
  const template = gatewayTemplateById(templateId)
  const endpointUrls = new Map(
    gateway.endpoints.map((endpoint) => [endpoint.protocol, endpoint.baseUrl]),
  )
  return {
    name: gateway.name,
    description: gateway.description ?? '',
    mimicaiBaseUrl: gateway.mimicaiBaseUrl ?? template.mimicaiBaseUrl,
    defaultModel: gateway.defaultModel ?? DEFAULT_GATEWAY_MODEL,
    apiKey: '',
    clearApiKey: false,
    protocolIds: gateway.endpoints.map((endpoint) => endpoint.protocol),
    gatewayUrls: Object.fromEntries(
      protocols.map((protocol) => [
        protocol.id,
        endpointUrls.get(protocol.id) ?? template.gatewayBaseUrl,
      ]),
    ),
    acknowledged: true,
    templateId,
  }
}

export function applyGatewayTemplate(draft: GatewayDraft, templateId: GatewaySetupTemplateId, protocols: readonly DatasetProtocol[]): GatewayDraft {
  const template = gatewayTemplateById(templateId)
  const knownGatewayUrls = new Set(
    GATEWAY_SETUP_TEMPLATES.map((item) => normalizeBaseUrl(item.gatewayBaseUrl)),
  )
  const gatewayUrls: Record<string, string> = { ...draft.gatewayUrls }
  for (const protocol of protocols) {
    const current = gatewayUrls[protocol.id]
    if (current === undefined || current.trim() === '' || knownGatewayUrls.has(normalizeBaseUrl(current))) {
      gatewayUrls[protocol.id] = template.gatewayBaseUrl
    }
  }
  return {
    ...draft,
    templateId,
    mimicaiBaseUrl: template.mimicaiBaseUrl,
    gatewayUrls,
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

export function configureTemplateGatewayUrl(draft: GatewayDraft, protocolId: string, templateId: GatewaySetupTemplateId = draft.templateId): string {
  const current = draft.gatewayUrls[protocolId]
  if (current !== undefined && current.trim() !== '') return current
  return gatewayTemplateById(templateId).gatewayBaseUrl
}
