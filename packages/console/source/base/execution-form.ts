import type { DatasetProtocol, GatewayView } from '@root/services/mimicai'

export function validateInteger(
  value: string,
  label: string,
  min: number,
  max: number,
): true | string {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return `${label}必须是 ${min} 到 ${max} 之间的整数`
  }
  return true
}

export function parseProtocolConfig(value: string): Record<string, unknown> {
  const text = value.trim()
  if (text === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new Error('协议参数必须是合法的 JSON 对象')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('协议参数必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

export function validateProtocolConfig(value: string): true | string {
  try {
    parseProtocolConfig(value)
    return true
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause)
  }
}

export function protocolDefaultPath(
  protocol: DatasetProtocol | undefined,
  model: string,
  streaming: boolean,
): string {
  const base = protocol?.requestPaths[0] ?? '/v1/chat/completions'
  if (protocol?.id !== 'google-gemini') return base
  const normalizedModel = model.trim() || 'mimicai-demo'
  const action = streaming ? ':streamGenerateContent' : ':generateContent'
  return `${base.replace(/\/+$/, '')}/${encodeURIComponent(normalizedModel)}${action}`
}

export function gatewayDefaultProtocol(
  gateway: GatewayView | undefined,
  fallback: string,
): string {
  if (gateway === undefined) return fallback
  return gateway.endpoints.find((endpoint) => endpoint.protocol === 'openai-chat')?.protocol
    ?? gateway.endpoints[0]?.protocol
    ?? fallback
}

export function cassetteRequestPath(
  requestPath: string,
  protocol: string,
  streaming: boolean,
): string {
  if (protocol !== 'google-gemini') return requestPath
  return requestPath.replace(
    /:(?:streamGenerateContent|generateContent)(?:\?.*)?$/,
    streaming ? ':streamGenerateContent' : ':generateContent',
  )
}

export function composeRequestUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '')
  const normalizedPath = path.trim()
  if (normalizedBase === '' && normalizedPath === '') return '未配置请求地址'
  if (normalizedPath === '') return normalizedBase
  return `${normalizedBase}${normalizedPath}`
}
