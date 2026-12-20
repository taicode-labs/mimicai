import { RunEnvironmentSchema } from '@modules/runner/schema'
import { describe, expect, it } from 'vitest'

const validEnvironment = {
  gatewayId: 'gateway-1',
  gatewayName: '测试网关',
  gatewayEndpointId: 'gateway-endpoint-1',
  gatewayBaseUrl: 'http://gateway.test',
  mimicaiBaseUrl: 'http://mimicai.test',
  requestProtocol: 'openai-chat-completions',
  requestDatasetRevisionId: null,
  requestDatasetName: null,
  responseSource: 'generated',
  responseSampleId: null,
} as const

describe('RunEnvironmentSchema', () => {
  it('accepts the execution environment snapshot', () => {
    expect(RunEnvironmentSchema.parse(validEnvironment)).toEqual(validEnvironment)
  })

  it('rejects fields that belong to the experiment specification', () => {
    expect(() => RunEnvironmentSchema.parse({
      ...validEnvironment,
      model: 'mimicai-demo',
    })).toThrow()
  })

  it('rejects unknown environment fields', () => {
    expect(() => RunEnvironmentSchema.parse({
      ...validEnvironment,
      unexpected: true,
    })).toThrow()
  })
})
