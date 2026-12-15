import type { GatewayView } from '@root/services/mimicai'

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

export function defaultGatewayEndpoint(
  gateways: readonly GatewayView[],
): { gateway: GatewayView; endpoint: GatewayView['endpoints'][number] } | null {
  const candidates = gateways.filter((gateway) => gateway.endpoints.length > 0)
  const gateway = candidates.find((item) => (
    item.endpoints.some((endpoint) => endpoint.protocol === 'openai-chat')
  )) ?? candidates[0]
  if (gateway === undefined) return null
  const endpoint = gateway.endpoints.find((item) => item.protocol === 'openai-chat')
    ?? gateway.endpoints[0]
  if (endpoint === undefined) return null
  return { gateway, endpoint }
}
