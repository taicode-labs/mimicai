import { createTestApp } from '@root/server.test-support'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createRuntimeConfig, DEFAULT_OFFICIAL_DATASET_URL } from './runtime'

interface PublicConfigResponse {
  readonly data: {
    readonly mimicaiBaseUrl: string
  }
}

describe('public runtime config', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('returns the MimicAI base URL configured at runtime', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/config/get',
      payload: {},
    })

    expect(response.statusCode).toBe(200)
    expect(response.json<PublicConfigResponse>().data).toEqual({
      mimicaiBaseUrl: testApp.configs.runtime.publicBaseUrl,
    })
  })

  it('defaults the MimicAI base URL to empty when the environment does not configure one', () => {
    expect(createRuntimeConfig({})).toEqual({
      officialDatasetUrl: DEFAULT_OFFICIAL_DATASET_URL,
      publicBaseUrl: '',
    })
  })
})
