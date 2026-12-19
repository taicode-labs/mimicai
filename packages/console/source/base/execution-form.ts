import type { GatewayView, TimingPreset } from '@root/services/mimicai'

type GatewayEndpoint = GatewayView['endpoints'][number]

const DEFAULT_PROTOCOL_ORDER = [
  'openai-chat-completions',
  'openai-responses',
  'anthropic-messages',
  'google-gemini',
] as const

export function validateInteger(value: string, label: string, min: number, max: number): true | string {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return `${label}必须是 ${min} 到 ${max} 之间的整数`
  }
  return true
}

export function preferredGatewayEndpoint(gateway: GatewayView, preferredProtocols: readonly (string | null | undefined)[]): GatewayEndpoint | null {
  for (const protocol of preferredProtocols) {
    if (protocol === null || protocol === undefined || protocol === '') continue
    const endpoint = gateway.endpoints.find((item) => item.protocol === protocol)
    if (endpoint !== undefined) return endpoint
  }
  return gateway.endpoints[0] ?? null
}

export function defaultGatewayEndpoint(
  gateways: readonly GatewayView[],
): { gateway: GatewayView; endpoint: GatewayView['endpoints'][number] } | null {
  const gateway = gateways.find((item) => item.endpoints.length > 0)
  if (gateway === undefined) return null
  const endpoint = preferredGatewayEndpoint(gateway, DEFAULT_PROTOCOL_ORDER)
  if (endpoint === null) return null
  return { gateway, endpoint }
}

export function gatewayDefaultModel(gateway: GatewayView | undefined): string | null {
  const model = gateway?.defaultModel?.trim() ?? ''
  return model === '' ? null : model
}

export function defaultTimingPreset(
  timingPresets: readonly TimingPreset[],
): TimingPreset | undefined {
  return timingPresets.find((preset) => preset.id === 'balanced')
    ?? timingPresets.find((preset) => preset.latencyMilliseconds === 150)
    ?? timingPresets[0]
}
