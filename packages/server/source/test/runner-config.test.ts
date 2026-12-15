import { parseRunConfig } from '@modules/runner/config'
import { describe, expect, it } from 'vitest'

const validConfig = {
  version: 1,
  gatewayId: 'gateway-1',
  gatewayName: '测试网关',
  gatewayEndpointId: 'gateway-endpoint-1',
  gatewayBaseUrl: 'http://gateway.test',
  protocol: 'openai-chat',
  model: 'mimicai-demo',
  path: '/v1/chat/completions',
  prompt: null,
  cassetteId: null,
  cassetteName: null,
  timingProfileId: null,
  timingProfileName: null,
  streaming: true,
  concurrency: 2,
  turbo: false,
  requestsPerStage: 10,
  warmupRequests: 0,
  timeoutMs: 120_000,
  expectedLatencyMs: 40,
  expectedLatencyJitter: 0,
  expectedGenerationSpeed: 12.5,
  expectedGenerationSpeedJitter: 0,
  baselineRequests: 0,
} as const

describe('parseRunConfig', () => {
  it('ignores the removed protocolConfig field in historical snapshots', () => {
    const parsed = parseRunConfig({
      ...validConfig,
      protocolConfig: {},
    })

    expect(parsed).toEqual(validConfig)
  })

  it('continues to reject unknown configuration fields', () => {
    expect(() => parseRunConfig({
      ...validConfig,
      unexpected: true,
    })).toThrow('测试运行配置快照不符合当前 schema')
  })
})
