import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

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

  it('returns an empty MimicAI base URL when the environment does not configure one', async () => {
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/config/get',
      payload: {},
    })

    expect(response.statusCode).toBe(200)
    expect(response.json<PublicConfigResponse>().data).toEqual({
      mimicaiBaseUrl: '',
    })
  })
})
